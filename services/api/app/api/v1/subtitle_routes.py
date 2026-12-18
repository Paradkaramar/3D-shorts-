from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.models.editor import (
    AspectRatioExport,
    ExportSettingsSpec,
    FormatExport,
    FpsExport,
    RenderJobStatus,
    RenderProjectRequest,
    ResolutionExport,
    SubtitleCueSpec,
    SubtitleStyleSpec,
    VideoClipSpec,
)
from app.services.ai_providers import dispatch_generation
from app.services.ffmpeg_renderer import submit_render_job
from app.services.media_storage import get_media_record
from app.services.studio_db import get_generation, update_generation
from app.services.subtitle_service import (
    format_subtitles_document,
    list_stt_engines_for_client,
    translate_subtitles_with_ai,
)

router = APIRouter(prefix="/api/v1/subtitles", tags=["subtitles"])


class TranscribeRequest(BaseModel):
    asset_id: str = Field(min_length=1)
    model_id: str = "groq-whisper-large-v3-turbo"
    source_language: str = "Auto Detect"
    project_id: str | None = None
    idempotency_key: str | None = None


class UpdateCuesRequest(BaseModel):
    cues: list[SubtitleCueSpec]
    subtitle_style: SubtitleStyleSpec = Field(default_factory=SubtitleStyleSpec)


class TranslateSubtitlesRequest(BaseModel):
    cues: list[SubtitleCueSpec]
    target_language: str = "Hindi"
    llm_provider: Literal["auto", "gemini", "groq"] = "auto"


class ExportSubtitlesRequest(BaseModel):
    cues: list[SubtitleCueSpec]
    format: Literal["srt", "vtt", "txt"] = "srt"


class EmbedSubtitlesRequest(BaseModel):
    video_asset_id: str = Field(min_length=1)
    project_name: str = Field(default="Subtitled Video", min_length=1, max_length=120)
    cues: list[SubtitleCueSpec] = Field(min_length=1)
    subtitle_style: SubtitleStyleSpec = Field(default_factory=SubtitleStyleSpec)
    aspect_ratio: AspectRatioExport | None = None
    resolution: ResolutionExport = "1080p"
    fps: FpsExport = 30
    format: FormatExport = "mp4"


def _infer_aspect_ratio(width: int, height: int) -> AspectRatioExport:
    if width <= 0 or height <= 0:
        return "16:9"
    ratio = width / height
    if ratio < 0.75:
        return "9:16"
    if ratio < 1.15:
        return "1:1"
    if ratio < 1.5:
        return "4:3"
    return "16:9"


@router.get("/engines")
def api_list_stt_engines(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    return list_stt_engines_for_client(settings)


@router.post("/transcribe")
def api_transcribe_media(
    payload: TranscribeRequest,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    rec = get_media_record(payload.asset_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Selected media asset not found.")
    asset, _, _ = rec
    if asset.media_kind not in ("audio", "video"):
        raise HTTPException(status_code=400, detail="Only audio or video assets can be transcribed.")
    if not asset.has_audio:
        raise HTTPException(
            status_code=400,
            detail=f"'{asset.filename}' does not contain an audio stream to transcribe.",
        )

    idem = (payload.idempotency_key or idempotency_key_header or "").strip() or None
    job_payload: dict[str, Any] = {
        "project_id": payload.project_id,
        "primary_mode": "subtitle",
        "sub_mode": "speech-to-text",
        "model_id": payload.model_id,
        "prompt": f"Transcribe ({payload.source_language}): {asset.filename}",
        "negative_prompt": "",
        "aspect_ratio": "16:9",
        "resolution": "text",
        "duration_sec": max(1, int(round(asset.duration_sec or 5))),
        "fps": 24,
        "thinking_level": "medium",
        "quantity": 1,
        "seed": 0,
        "idempotency_key": idem,
        "settings": {
            "source_asset_id": asset.id,
            "source_filename": asset.filename,
            "source_media_kind": asset.media_kind,
            "source_language": payload.source_language,
            "subtitle_style": SubtitleStyleSpec().model_dump(),
        },
    }
    try:
        return dispatch_generation(job_payload, settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/jobs/{gen_id}/cues")
def api_update_subtitle_job_cues(gen_id: str, payload: UpdateCuesRequest) -> dict[str, Any]:
    gen = get_generation(gen_id)
    if not gen or gen.get("primary_mode") != "subtitle":
        raise HTTPException(status_code=404, detail="Subtitle transcription job not found.")
    extra = dict(gen.get("settings") or {})
    cues_dicts = [c.model_dump() for c in payload.cues]
    extra["cues"] = cues_dicts
    extra["full_text"] = "\n".join(c.text.strip() for c in payload.cues if c.text.strip())
    extra["subtitle_style"] = payload.subtitle_style.model_dump()
    updated = update_generation(gen_id, settings=extra)
    assert updated is not None
    return updated


@router.post("/translate")
def api_translate_subtitles(
    payload: TranslateSubtitlesRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        return translate_subtitles_with_ai(
            payload.cues,
            payload.target_language,
            settings,
            payload.llm_provider,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/export", response_class=PlainTextResponse)
def api_export_subtitles_post(payload: ExportSubtitlesRequest) -> PlainTextResponse:
    content, media_type, filename = format_subtitles_document(payload.cues, payload.format)
    return PlainTextResponse(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/jobs/{gen_id}/download", response_class=PlainTextResponse)
def api_download_subtitle_job(
    gen_id: str,
    format: Literal["srt", "vtt", "txt"] = Query(default="srt"),
) -> PlainTextResponse:
    gen = get_generation(gen_id)
    if not gen or gen.get("primary_mode") != "subtitle":
        raise HTTPException(status_code=404, detail="Subtitle job not found.")
    raw_cues = (gen.get("settings") or {}).get("cues") or []
    cues = [SubtitleCueSpec.model_validate(c) for c in raw_cues]
    content, media_type, filename = format_subtitles_document(cues, format)
    return PlainTextResponse(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{gen_id}_{filename}"'},
    )


@router.post("/embed", response_model=RenderJobStatus)
def api_embed_subtitles_on_video(payload: EmbedSubtitlesRequest) -> RenderJobStatus:
    rec = get_media_record(payload.video_asset_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Target video asset not found.")
    asset, _, _ = rec
    if asset.media_kind != "video":
        raise HTTPException(status_code=400, detail="Target asset for subtitle burn-in must be a video.")

    aspect = payload.aspect_ratio or _infer_aspect_ratio(asset.width, asset.height)
    render_req = RenderProjectRequest(
        project_name=payload.project_name,
        clips=[
            VideoClipSpec(
                id="clip-sub-1",
                asset_id=asset.id,
                label=asset.filename,
                trim_start_sec=0.0,
                trim_end_sec=max(0.5, float(asset.duration_sec or 3.0)),
            )
        ],
        audio_tracks=[],
        text_overlays=[],
        subtitles=payload.cues,
        subtitle_style=payload.subtitle_style,
        export_settings=ExportSettingsSpec(
            aspect_ratio=aspect,
            resolution=payload.resolution,
            fps=payload.fps,
            format=payload.format,
            include_subtitles=True,
        ),
    )
    try:
        return submit_render_job(render_req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
