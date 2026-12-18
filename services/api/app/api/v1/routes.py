from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.models.capabilities import ProviderModelCapability, build_model_registry

router = APIRouter(prefix="/api/v1", tags=["v1"])


class ModeAvailability(BaseModel):
    mode: str
    available: bool
    active_providers: list[str]
    reason: str


class ModelsResponse(BaseModel):
    demo_mode: bool
    paid_providers_enabled: bool
    configured_external_providers: int
    free_providers_available: int
    total_adapters: int
    llm_text_provider: str
    mode_availability: list[ModeAvailability]
    models: list[ProviderModelCapability]


class StitchSegment(BaseModel):
    scene_index: int
    duration_sec: int
    transition: str
    continuity_note: str


class StitchPlanResponse(BaseModel):
    model_id: str
    requested_duration_sec: int
    max_native_duration_sec: int
    requires_stitching: bool
    segments: list[StitchSegment]


@router.get("/models", response_model=ModelsResponse)
def list_models(
    include_unconfigured: bool = Query(
        default=False,
        description="When false, returns only models that are currently active and available.",
    ),
    include_audio: bool = Query(
        default=False,
        description="Include TTS audio models in addition to visual creative models.",
    ),
    include_subtitles: bool = Query(
        default=False,
        description="Include Whisper STT models in addition to visual creative models.",
    ),
    settings: Settings = Depends(get_settings),
) -> ModelsResponse:
    full_catalog = build_model_registry(settings)
    catalog = [
        m
        for m in full_catalog
        if (include_audio or m.category != "audio")
        and (include_subtitles or m.category != "subtitle")
    ]
    external_configured = sum(1 for m in catalog if m.category != "3d-native" and m.configured)
    free_available = sum(
        1 for m in catalog if not m.paid_provider and m.category != "3d-native" and m.configured
    )
    filtered = catalog if include_unconfigured else [m for m in catalog if m.configured]

    llm_provider = (
        "groq_free"
        if settings.groq_api_key.strip()
        else "google_gemini_free"
        if settings.google_ai_api_key.strip()
        else "openai_paid"
        if (settings.enable_paid_providers and settings.openai_api_key.strip())
        else "none (structured local fallback)"
    )

    tracked_modes = [
        "text-to-image",
        "image-to-image",
        "text-to-video",
        "image-to-video",
        "first-last-frame",
        "3d-character-animation",
    ]
    mode_avail: list[ModeAvailability] = []
    for mode in tracked_modes:
        active = [m.name for m in catalog if m.configured and mode in m.supported_modes]
        if active:
            reason = f"Active via {', '.join(active)}."
        else:
            reason = (
                "Unavailable: paid video providers are disabled by default (ENABLE_PAID_PROVIDERS=false)."
                if "video" in mode or mode == "first-last-frame"
                else "Unavailable: configure CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (free daily quota) or LOCAL_AI_BASE_URL."
            )
        mode_avail.append(
            ModeAvailability(
                mode=mode,
                available=len(active) > 0,
                active_providers=active,
                reason=reason,
            )
        )

    return ModelsResponse(
        demo_mode=external_configured == 0,
        paid_providers_enabled=settings.enable_paid_providers,
        configured_external_providers=external_configured,
        free_providers_available=free_available,
        total_adapters=len(catalog),
        llm_text_provider=llm_provider,
        mode_availability=mode_avail,
        models=filtered,
    )


@router.get("/generation/stitch-plan", response_model=StitchPlanResponse)
def compute_stitch_plan(
    model_id: str,
    requested_duration_sec: int = Query(..., ge=1, le=300),
    settings: Settings = Depends(get_settings),
) -> StitchPlanResponse:
    catalog = {m.id: m for m in build_model_registry(settings)}
    model = catalog.get(model_id)
    max_native = model.max_native_duration_sec if model and model.max_native_duration_sec > 0 else 5

    if requested_duration_sec <= max_native:
        return StitchPlanResponse(
            model_id=model_id,
            requested_duration_sec=requested_duration_sec,
            max_native_duration_sec=max_native,
            requires_stitching=False,
            segments=[
                StitchSegment(
                    scene_index=1,
                    duration_sec=requested_duration_sec,
                    transition="none",
                    continuity_note="Single native generation pass.",
                )
            ],
        )

    segments: list[StitchSegment] = []
    remaining = requested_duration_sec
    idx = 1
    while remaining > 0:
        chunk = min(max_native, remaining)
        segments.append(
            StitchSegment(
                scene_index=idx,
                duration_sec=chunk,
                transition="cross-dissolve-frame-bridge" if idx > 1 else "none",
                continuity_note=(
                    "Initial establishing clip."
                    if idx == 1
                    else f"Seeded from last frame of Scene {idx - 1} for shot continuity."
                ),
            )
        )
        remaining -= chunk
        idx += 1

    return StitchPlanResponse(
        model_id=model_id,
        requested_duration_sec=requested_duration_sec,
        max_native_duration_sec=max_native,
        requires_stitching=True,
        segments=segments,
    )
