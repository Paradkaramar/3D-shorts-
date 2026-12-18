from __future__ import annotations

import importlib.util
from typing import Literal
from pydantic import BaseModel, Field

from app.core.config import Settings

ImageMode = Literal[
    "text-to-image",
    "image-to-image",
    "image-editing",
    "image-upscaling",
    "background-removal",
    "reference-image-generation",
]

VideoMode = Literal[
    "text-to-video",
    "image-to-video",
    "video-to-video",
    "reference-to-video",
    "first-last-frame",
    "video-extension",
    "3d-character-animation",
]

AudioMode = Literal["text-to-speech"]
SubtitleMode = Literal["speech-to-text"]

AspectRatio = Literal["9:16", "16:9", "1:1", "4:3", "3:4", "4:5", "21:9"]
ImageResolution = Literal["1K", "2K", "4K"]
VideoResolution = Literal["480p", "720p", "1080p", "4K"]
ThinkingLevel = Literal["low", "medium", "high"]
PricingTier = Literal["free", "free-daily-quota", "self-hosted", "paid", "builtin"]


class ProviderModelCapability(BaseModel):
    """Contract describing a registered AI model adapter and its live availability."""

    id: str
    name: str
    provider: str
    category: Literal["image", "video", "audio", "subtitle", "3d-native"]
    pricing_tier: PricingTier = "paid"
    paid_provider: bool = True
    disabled_by_policy: bool = False
    supported_modes: list[str]
    aspect_ratios: list[AspectRatio]
    image_resolutions: list[ImageResolution] = Field(default_factory=list)
    video_resolutions: list[VideoResolution] = Field(default_factory=list)
    native_durations_sec: list[int] = Field(default_factory=list)
    max_native_duration_sec: int = 0
    supports_scene_stitching: bool = False
    supported_fps: list[int] = Field(default_factory=list)
    supports_negative_prompt: bool = True
    supports_seed: bool = True
    supports_audio: bool = False
    supports_first_last_frame: bool = False
    supports_reference_images: bool = False
    max_reference_images: int = 0
    supports_character_lock: bool = False
    consistency_guarantee: Literal["deterministic-3d", "best-effort-model-dependent"] = (
        "best-effort-model-dependent"
    )
    thinking_levels: list[ThinkingLevel] = Field(default_factory=lambda: ["low", "medium", "high"])
    max_quantity: int = 4
    estimated_credits_per_unit: int
    estimated_seconds_per_unit: int
    docs_url: str
    required_env_var: str | None = None
    configured: bool = False
    availability_status: Literal["available", "unconfigured", "disabled"] = "unconfigured"
    configuration_hint: str = ""
    provider_connected: bool = False
    provider_status: str = "unconfigured"
    pricing_summary: str | None = None
    price_per_sec_usd: dict[str, float] = Field(default_factory=dict)
    wallet_balance_usd: float | None = None
    can_generate: bool = False
    credits_url: str | None = None
    supports_prompt_thinking: bool = True


def _is_set(value: str) -> bool:
    return bool(value and value.strip())


def _paid_model_status(
    has_key: bool,
    enable_paid: bool,
    env_var: str,
    model_name: str,
) -> tuple[bool, bool, Literal["available", "unconfigured", "disabled"], str]:
    if not enable_paid:
        return (
            False,
            True,
            "disabled",
            f"{model_name} is a paid provider and is disabled by default. Set ENABLE_PAID_PROVIDERS=true and {env_var} in services/api/.env to opt in.",
        )
    if not has_key:
        return (
            False,
            False,
            "unconfigured",
            f"Set {env_var} in services/api/.env to enable {model_name}.",
        )
    return True, False, "available", f"{model_name} enabled via configured backend credentials."


def build_model_registry(settings: Settings) -> list[ProviderModelCapability]:
    """Build the provider-independent model catalog, prioritizing free tiers and disabling paid by default."""

    has_pollinations = settings.pollinations_enabled
    has_cloudflare = _is_set(settings.cloudflare_account_id) and _is_set(settings.cloudflare_api_token)
    has_groq = _is_set(settings.groq_api_key)
    has_local_whisper = (
        importlib.util.find_spec("faster_whisper") is not None
        or importlib.util.find_spec("whisper") is not None
    )
    has_local = _is_set(settings.local_ai_base_url)

    paid_enabled = settings.enable_paid_providers
    has_google = _is_set(settings.google_ai_api_key)
    has_openai = _is_set(settings.openai_api_key)
    has_runway = _is_set(settings.runway_api_key)
    has_kling = _is_set(settings.kling_api_key)
    has_luma = _is_set(settings.luma_api_key)
    has_pika = _is_set(settings.pika_api_key)
    has_stability = _is_set(settings.stability_api_key)
    has_flux = _is_set(settings.bfl_flux_api_key)

    g_img_cfg, g_img_dis, g_img_st, g_img_hint = _paid_model_status(
        has_google, paid_enabled, "GOOGLE_AI_API_KEY", "Google Imagen"
    )
    g_veo_cfg, g_veo_dis, g_veo_st, g_veo_hint = _paid_model_status(
        has_google, paid_enabled, "GOOGLE_AI_API_KEY", "Google Veo"
    )
    oa_img_cfg, oa_img_dis, oa_img_st, oa_img_hint = _paid_model_status(
        has_openai, paid_enabled, "OPENAI_API_KEY", "OpenAI Image"
    )
    oa_vid_cfg, oa_vid_dis, oa_vid_st, oa_vid_hint = _paid_model_status(
        has_openai, paid_enabled, "OPENAI_API_KEY", "OpenAI Video (Sora)"
    )
    rw_cfg, rw_dis, rw_st, rw_hint = _paid_model_status(
        has_runway, paid_enabled, "RUNWAY_API_KEY", "Runway Gen-4"
    )
    kl_cfg, kl_dis, kl_st, kl_hint = _paid_model_status(
        has_kling, paid_enabled, "KLING_API_KEY", "Kling AI"
    )
    lu_cfg, lu_dis, lu_st, lu_hint = _paid_model_status(
        has_luma, paid_enabled, "LUMA_API_KEY", "Luma Dream Machine"
    )
    pk_cfg, pk_dis, pk_st, pk_hint = _paid_model_status(
        has_pika, paid_enabled, "PIKA_API_KEY", "Pika"
    )
    fl_cfg, fl_dis, fl_st, fl_hint = _paid_model_status(
        has_flux, paid_enabled, "BFL_FLUX_API_KEY", "FLUX Pro"
    )
    sd_cfg, sd_dis, sd_st, sd_hint = _paid_model_status(
        has_stability, paid_enabled, "STABILITY_API_KEY", "Stability AI"
    )

    catalog = [
        # ---- FREE / SELF-HOSTED / BUILT-IN PROVIDERS ----
        ProviderModelCapability(
            id="pollinations-flux",
            name="Pollinations Classic (FLUX)",
            provider="Pollinations",
            category="image",
            pricing_tier="free",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["text-to-image"],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"],
            image_resolutions=["1K", "2K"],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_reference_images=False,
            supports_character_lock=True,
            max_quantity=4,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=6,
            docs_url="https://github.com/pollinations/pollinations/blob/master/APIDOCS.md",
            required_env_var=None,
            configured=has_pollinations,
            availability_status="available" if has_pollinations else "disabled",
            configuration_hint=(
                "Free Pollinations image generation active (optional POLLINATIONS_API_KEY for higher rate limits)."
                if has_pollinations
                else "Set POLLINATIONS_ENABLED=true in services/api/.env."
            ),
        ),
        ProviderModelCapability(
            id="cloudflare-flux-schnell",
            name="Cloudflare Workers AI (FLUX.1 Schnell)",
            provider="Cloudflare Workers AI",
            category="image",
            pricing_tier="free-daily-quota",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["text-to-image"],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4"],
            image_resolutions=["1K"],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_reference_images=False,
            supports_character_lock=True,
            max_quantity=1,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=5,
            docs_url="https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/",
            required_env_var="CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN",
            configured=has_cloudflare,
            availability_status="available" if has_cloudflare else "unconfigured",
            configuration_hint=(
                "Cloudflare Workers AI free daily Neurons quota active."
                if has_cloudflare
                else "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in services/api/.env for free daily Workers AI generation."
            ),
        ),
        ProviderModelCapability(
            id="cloudflare-flux-2-klein",
            name="Cloudflare Workers AI (FLUX.2 Klein 4B)",
            provider="Cloudflare Workers AI",
            category="image",
            pricing_tier="free-daily-quota",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=[
                "text-to-image",
                "image-to-image",
                "image-editing",
                "reference-image-generation",
            ],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4"],
            image_resolutions=["1K"],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_reference_images=True,
            max_reference_images=1,
            supports_character_lock=True,
            max_quantity=2,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=7,
            docs_url="https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/",
            required_env_var="CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN",
            configured=has_cloudflare,
            availability_status="available" if has_cloudflare else "unconfigured",
            configuration_hint=(
                "Cloudflare Workers AI FLUX.2 Klein 4B (Text-to-Image & Image-to-Image) active."
                if has_cloudflare
                else "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in services/api/.env to enable free Image-to-Image."
            ),
        ),
        ProviderModelCapability(
            id="local-piper-tts",
            name="Piper Neural TTS (Local CPU)",
            provider="Local Piper (MIT)",
            category="audio",
            pricing_tier="free",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["text-to-speech"],
            aspect_ratios=[],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_audio=True,
            supports_character_lock=True,
            max_quantity=1,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=2,
            docs_url="https://github.com/rhasspy/piper",
            required_env_var=None,
            configured=True,
            availability_status="available",
            configuration_hint="Local MIT Piper binary runs on CPU (0 GPU VRAM). Supports English, Marathi (commercial OK), and Hindi (CC BY-NC-SA 4.0).",
        ),
        ProviderModelCapability(
            id="cloudflare-aura-tts",
            name="Cloudflare Workers AI (Deepgram Aura-2)",
            provider="Cloudflare Workers AI",
            category="audio",
            pricing_tier="free-daily-quota",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["text-to-speech"],
            aspect_ratios=[],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_audio=True,
            supports_character_lock=True,
            max_quantity=1,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=3,
            docs_url="https://developers.cloudflare.com/workers-ai/models/aura-2-en/",
            required_env_var="CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN",
            configured=has_cloudflare,
            availability_status="available" if has_cloudflare else "unconfigured",
            configuration_hint=(
                "Cloudflare Workers AI Deepgram Aura-2 English voices active (~1,364 Neurons / 1k chars free quota)."
                if has_cloudflare
                else "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in services/api/.env for free cloud English TTS."
            ),
        ),
        ProviderModelCapability(
            id="groq-whisper-large-v3-turbo",
            name="Groq Whisper Large v3 Turbo",
            provider="Groq Free LLM",
            category="subtitle",
            pricing_tier="free",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["speech-to-text"],
            aspect_ratios=[],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_audio=True,
            max_quantity=1,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=2,
            docs_url="https://console.groq.com/docs/speech-to-text",
            required_env_var="GROQ_API_KEY",
            configured=has_groq,
            availability_status="available" if has_groq else "unconfigured",
            configuration_hint=(
                "Groq Free Whisper Large v3 Turbo active for fast English, Hindi, Marathi & Hinglish STT."
                if has_groq
                else "Set GROQ_API_KEY in services/api/.env to enable free Groq Whisper STT."
            ),
        ),
        ProviderModelCapability(
            id="groq-whisper-large-v3",
            name="Groq Whisper Large v3 (Accuracy)",
            provider="Groq Free LLM",
            category="subtitle",
            pricing_tier="free",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["speech-to-text"],
            aspect_ratios=[],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_audio=True,
            max_quantity=1,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=3,
            docs_url="https://console.groq.com/docs/speech-to-text",
            required_env_var="GROQ_API_KEY",
            configured=has_groq,
            availability_status="available" if has_groq else "unconfigured",
            configuration_hint=(
                "Groq Free Whisper Large v3 active for maximum multilingual STT accuracy."
                if has_groq
                else "Set GROQ_API_KEY in services/api/.env to enable free Groq Whisper STT."
            ),
        ),
        ProviderModelCapability(
            id="local-whisper-fallback",
            name="Local Whisper (CPU/GPU Fallback)",
            provider="Local Whisper (Optional)",
            category="subtitle",
            pricing_tier="self-hosted",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["speech-to-text"],
            aspect_ratios=[],
            supports_negative_prompt=False,
            supports_seed=False,
            supports_audio=True,
            max_quantity=1,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=12,
            docs_url="https://github.com/SYSTRAN/faster-whisper",
            required_env_var="faster-whisper Python package",
            configured=has_local_whisper,
            availability_status="available" if has_local_whisper else "unconfigured",
            configuration_hint=(
                "Local faster-whisper / openai-whisper package detected."
                if has_local_whisper
                else "Optional offline fallback: install `faster-whisper` in services/api/.venv if offline transcription is needed."
            ),
        ),
        ProviderModelCapability(
            id="studio3d-r3f-native",
            name="Studio3D Native 3D Engine",
            provider="Studio3D Engine",
            category="3d-native",
            pricing_tier="builtin",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=["3d-character-animation"],
            aspect_ratios=["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "21:9"],
            video_resolutions=["480p", "720p", "1080p", "4K"],
            native_durations_sec=[3, 5, 8, 10, 15, 20, 30, 60],
            max_native_duration_sec=60,
            supports_scene_stitching=True,
            supported_fps=[24, 30, 60],
            supports_negative_prompt=False,
            supports_seed=True,
            supports_audio=True,
            supports_first_last_frame=True,
            supports_reference_images=False,
            supports_character_lock=True,
            consistency_guarantee="deterministic-3d",
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=4,
            docs_url="/studio/3d",
            required_env_var=None,
            configured=True,
            availability_status="available",
            configuration_hint="Built-in deterministic Three.js / React Three Fiber 3D keyframe engine.",
        ),
        ProviderModelCapability(
            id="local-custom-worker",
            name="Local / Custom Endpoint",
            provider="Self-Hosted",
            category="image",
            pricing_tier="self-hosted",
            paid_provider=False,
            disabled_by_policy=False,
            supported_modes=[
                "text-to-image",
                "image-to-image",
                "image-editing",
                "image-upscaling",
                "background-removal",
                "reference-image-generation",
            ],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
            image_resolutions=["1K", "2K", "4K"],
            supports_reference_images=True,
            max_reference_images=4,
            supports_character_lock=True,
            estimated_credits_per_unit=0,
            estimated_seconds_per_unit=12,
            docs_url="/settings",
            required_env_var="LOCAL_AI_BASE_URL",
            configured=has_local,
            availability_status="available" if has_local else "unconfigured",
            configuration_hint="Set LOCAL_AI_BASE_URL (e.g. ComfyUI/Automatic1111 bridge) in services/api/.env.",
        ),
        # ---- PAID PROVIDERS (OPTIONAL & DISABLED BY DEFAULT) ----
        ProviderModelCapability(
            id="google-veo-3",
            name="Google Veo",
            provider="Google",
            category="video",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=g_veo_dis,
            supported_modes=[
                "text-to-video",
                "image-to-video",
                "reference-to-video",
                "first-last-frame",
                "video-extension",
            ],
            aspect_ratios=["16:9", "9:16"],
            video_resolutions=["720p", "1080p"],
            native_durations_sec=[5, 8],
            max_native_duration_sec=8,
            supports_scene_stitching=True,
            supported_fps=[24],
            supports_audio=True,
            supports_first_last_frame=True,
            supports_reference_images=True,
            max_reference_images=3,
            supports_character_lock=True,
            estimated_credits_per_unit=24,
            estimated_seconds_per_unit=45,
            docs_url="https://ai.google.dev/gemini-api/docs/video",
            required_env_var="GOOGLE_AI_API_KEY",
            configured=g_veo_cfg,
            availability_status=g_veo_st,
            configuration_hint=g_veo_hint,
        ),
        ProviderModelCapability(
            id="google-imagen",
            name="Google Imagen",
            provider="Google",
            category="image",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=g_img_dis,
            supported_modes=[
                "text-to-image",
                "image-to-image",
                "image-editing",
                "reference-image-generation",
            ],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4"],
            image_resolutions=["1K", "2K"],
            supports_reference_images=True,
            max_reference_images=4,
            supports_character_lock=True,
            estimated_credits_per_unit=4,
            estimated_seconds_per_unit=8,
            docs_url="https://ai.google.dev/gemini-api/docs/imagen",
            required_env_var="GOOGLE_AI_API_KEY",
            configured=g_img_cfg,
            availability_status=g_img_st,
            configuration_hint=g_img_hint,
        ),
        ProviderModelCapability(
            id="openai-gpt-image",
            name="OpenAI Image",
            provider="OpenAI",
            category="image",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=oa_img_dis,
            supported_modes=[
                "text-to-image",
                "image-to-image",
                "image-editing",
                "background-removal",
                "reference-image-generation",
            ],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4"],
            image_resolutions=["1K", "2K"],
            supports_negative_prompt=False,
            supports_reference_images=True,
            max_reference_images=4,
            supports_character_lock=True,
            estimated_credits_per_unit=5,
            estimated_seconds_per_unit=10,
            docs_url="https://platform.openai.com/docs/guides/image-generation",
            required_env_var="OPENAI_API_KEY",
            configured=oa_img_cfg,
            availability_status=oa_img_st,
            configuration_hint=oa_img_hint,
        ),
        ProviderModelCapability(
            id="openai-sora",
            name="OpenAI Video (Sora)",
            provider="OpenAI",
            category="video",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=oa_vid_dis,
            supported_modes=["text-to-video", "image-to-video", "video-to-video"],
            aspect_ratios=["16:9", "9:16", "1:1"],
            video_resolutions=["480p", "720p", "1080p"],
            native_durations_sec=[5, 10, 15, 20],
            max_native_duration_sec=20,
            supports_scene_stitching=True,
            supported_fps=[24, 30],
            supports_audio=True,
            supports_reference_images=True,
            max_reference_images=2,
            estimated_credits_per_unit=30,
            estimated_seconds_per_unit=60,
            docs_url="https://platform.openai.com/docs/guides/video-generation",
            required_env_var="OPENAI_API_KEY",
            configured=oa_vid_cfg,
            availability_status=oa_vid_st,
            configuration_hint=oa_vid_hint,
        ),
        ProviderModelCapability(
            id="runway-gen",
            name="Runway Gen-4",
            provider="Runway",
            category="video",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=rw_dis,
            supported_modes=["text-to-video", "image-to-video", "video-to-video", "first-last-frame"],
            aspect_ratios=["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
            video_resolutions=["720p", "1080p"],
            native_durations_sec=[5, 10],
            max_native_duration_sec=10,
            supports_scene_stitching=True,
            supported_fps=[24],
            supports_first_last_frame=True,
            supports_reference_images=True,
            max_reference_images=3,
            supports_character_lock=True,
            estimated_credits_per_unit=20,
            estimated_seconds_per_unit=40,
            docs_url="https://docs.dev.runwayml.com/",
            required_env_var="RUNWAY_API_KEY",
            configured=rw_cfg,
            availability_status=rw_st,
            configuration_hint=rw_hint,
        ),
        ProviderModelCapability(
            id="kling-ai",
            name="Kling AI",
            provider="Kling AI",
            category="video",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=kl_dis,
            supported_modes=[
                "text-to-video",
                "image-to-video",
                "first-last-frame",
                "video-extension",
                "reference-to-video",
            ],
            aspect_ratios=["16:9", "9:16", "1:1"],
            video_resolutions=["720p", "1080p"],
            native_durations_sec=[5, 10],
            max_native_duration_sec=10,
            supports_scene_stitching=True,
            supported_fps=[24, 30],
            supports_first_last_frame=True,
            supports_reference_images=True,
            max_reference_images=4,
            supports_character_lock=True,
            estimated_credits_per_unit=18,
            estimated_seconds_per_unit=45,
            docs_url="https://app.klingai.com/global/dev/document-api",
            required_env_var="KLING_API_KEY",
            configured=kl_cfg,
            availability_status=kl_st,
            configuration_hint=kl_hint,
        ),
        ProviderModelCapability(
            id="luma-ray",
            name="Luma Dream Machine",
            provider="Luma AI",
            category="video",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=lu_dis,
            supported_modes=["text-to-video", "image-to-video", "first-last-frame", "video-extension"],
            aspect_ratios=["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
            video_resolutions=["720p", "1080p"],
            native_durations_sec=[5, 10],
            max_native_duration_sec=10,
            supports_scene_stitching=True,
            supported_fps=[24],
            supports_first_last_frame=True,
            estimated_credits_per_unit=16,
            estimated_seconds_per_unit=35,
            docs_url="https://docs.lumalabs.ai/",
            required_env_var="LUMA_API_KEY",
            configured=lu_cfg,
            availability_status=lu_st,
            configuration_hint=lu_hint,
        ),
        ProviderModelCapability(
            id="pika-video",
            name="Pika",
            provider="Pika",
            category="video",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=pk_dis,
            supported_modes=["text-to-video", "image-to-video", "video-to-video", "first-last-frame"],
            aspect_ratios=["16:9", "9:16", "1:1", "4:5"],
            video_resolutions=["720p", "1080p"],
            native_durations_sec=[3, 5, 10],
            max_native_duration_sec=10,
            supports_scene_stitching=True,
            supported_fps=[24],
            supports_first_last_frame=True,
            estimated_credits_per_unit=14,
            estimated_seconds_per_unit=30,
            docs_url="https://pika.art/",
            required_env_var="PIKA_API_KEY",
            configured=pk_cfg,
            availability_status=pk_st,
            configuration_hint=pk_hint,
        ),
        ProviderModelCapability(
            id="flux-pro",
            name="FLUX Pro",
            provider="Black Forest Labs",
            category="image",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=fl_dis,
            supported_modes=["text-to-image", "image-to-image", "image-editing", "reference-image-generation"],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
            image_resolutions=["1K", "2K", "4K"],
            supports_reference_images=True,
            max_reference_images=4,
            supports_character_lock=True,
            estimated_credits_per_unit=4,
            estimated_seconds_per_unit=7,
            docs_url="https://docs.bfl.ml/",
            required_env_var="BFL_FLUX_API_KEY",
            configured=fl_cfg,
            availability_status=fl_st,
            configuration_hint=fl_hint,
        ),
        ProviderModelCapability(
            id="stability-sd",
            name="Stable Diffusion",
            provider="Stability AI",
            category="image",
            pricing_tier="paid",
            paid_provider=True,
            disabled_by_policy=sd_dis,
            supported_modes=[
                "text-to-image",
                "image-to-image",
                "image-editing",
                "image-upscaling",
                "background-removal",
            ],
            aspect_ratios=["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
            image_resolutions=["1K", "2K", "4K"],
            supports_reference_images=True,
            max_reference_images=2,
            estimated_credits_per_unit=3,
            estimated_seconds_per_unit=6,
            docs_url="https://platform.stability.ai/docs/api-reference",
            required_env_var="STABILITY_API_KEY",
            configured=sd_cfg,
            availability_status=sd_st,
            configuration_hint=sd_hint,
        ),
    ]
    # ---- EXPERIENTIAL LABS VIDEO GATEWAY (AUTHORIZED MODELS DISCOVERED DYNAMICALLY) ----
    from app.services.explabs_gateway import (
        EXPLABS_CREDITS_URL,
        EXPLABS_DOCS_URL,
        EXPLABS_VIDEO_SPECS,
        get_explabs_provider_state,
    )

    explabs_state = get_explabs_provider_state(settings)
    if explabs_state["connected"]:
        explabs_entries = explabs_state["authorized_video_models"]
    else:
        # Expose catalog placeholder rows when key is missing or auth fails so the provider
        # remains inspectable when include_unconfigured=true (never falsely marked connected).
        explabs_entries = [
            {
                "id": slug,
                "name": spec["name"],
                "supported_modes": spec["supported_modes"],
                "aspect_ratios": spec["aspect_ratios"],
                "video_resolutions": spec["video_resolutions"],
                "native_durations_sec": spec["native_durations_sec"],
                "max_native_duration_sec": spec["max_native_duration_sec"],
                "supports_reference_images": spec["supports_reference_images"],
                "max_reference_images": spec["max_reference_images"],
                "supports_first_last_frame": False,
                "supports_audio": False,
                "price_per_sec_usd": spec["price_per_sec_usd"],
                "pricing_summary": spec["pricing_summary"],
                "estimated_seconds_per_unit": spec["estimated_seconds_per_unit"],
            }
            for slug, spec in EXPLABS_VIDEO_SPECS.items()
        ]

    explabs_configured = bool(explabs_state["connected"])
    explabs_disabled_by_policy = not settings.enable_paid_providers
    explabs_avail_status: Literal["available", "unconfigured", "disabled"] = (
        "available"
        if explabs_state["can_generate"]
        else ("disabled" if explabs_disabled_by_policy else "unconfigured")
    )

    for entry in explabs_entries:
        rates = entry.get("price_per_sec_usd") or {}
        min_rate = min(rates.values()) if rates else 0.02
        default_dur = int((entry.get("native_durations_sec") or [4])[0])
        catalog.append(
            ProviderModelCapability(
                id=entry["id"],
                name=entry["name"],
                provider="Experiential Labs",
                category="video",
                pricing_tier="paid",
                paid_provider=True,
                disabled_by_policy=explabs_disabled_by_policy,
                supported_modes=list(entry["supported_modes"]),
                aspect_ratios=list(entry["aspect_ratios"]),
                video_resolutions=list(entry["video_resolutions"]),
                native_durations_sec=list(entry["native_durations_sec"]),
                max_native_duration_sec=int(entry["max_native_duration_sec"]),
                supports_scene_stitching=False,
                supported_fps=[],
                supports_negative_prompt=False,
                supports_seed=False,
                supports_audio=False,
                supports_first_last_frame=False,
                supports_reference_images=bool(entry["supports_reference_images"]),
                max_reference_images=int(entry["max_reference_images"]),
                supports_character_lock=False,
                consistency_guarantee="best-effort-model-dependent",
                thinking_levels=[],
                supports_prompt_thinking=False,
                max_quantity=1,
                estimated_credits_per_unit=max(1, int(round(min_rate * default_dur * 100))),
                estimated_seconds_per_unit=int(entry.get("estimated_seconds_per_unit", 50)),
                docs_url=EXPLABS_DOCS_URL,
                required_env_var="EXPLABS_API_KEY",
                configured=explabs_configured,
                availability_status=explabs_avail_status,
                configuration_hint=explabs_state["message"],
                provider_connected=explabs_configured,
                provider_status=explabs_state["billing_status"],
                pricing_summary=entry.get("pricing_summary"),
                price_per_sec_usd=rates,
                wallet_balance_usd=explabs_state.get("wallet_balance_usd"),
                can_generate=bool(explabs_state["can_generate"]),
                credits_url=EXPLABS_CREDITS_URL,
            )
        )

    return catalog
