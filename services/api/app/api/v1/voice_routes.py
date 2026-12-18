from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.services.ai_providers import dispatch_generation
from app.services.audio_studio_service import (
    list_unified_voice_library,
    process_voice_audio,
    upload_voice_audio,
)
from app.services.media_storage import delete_media_asset
from app.services.studio_db import delete_voice_library_item, update_voice_library_item
from app.services.tts_providers import (
    VOICE_BY_ID,
    convert_audio_asset_format,
    list_voices_for_client,
    normalize_hinglish_text,
)

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])


class VoiceGenerateRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    voice_id: str = "piper-en-ljspeech"
    language: str = "English"
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    pitch_st: float = Field(default=0.0, ge=-6.0, le=6.0)
    output_format: Literal["wav", "mp3"] = "wav"
    project_id: str | None = None
    character_id: str | None = None
    idempotency_key: str | None = None


class HinglishNormalizeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    llm_provider: Literal["auto", "gemini", "groq"] = "auto"


class ProcessVoiceAudioRequest(BaseModel):
    asset_id: str = Field(min_length=1)
    edit_mode: Literal["trim", "cut"] = "trim"
    trim_start_sec: float = Field(default=0.0, ge=0.0)
    trim_end_sec: float | None = Field(default=None, gt=0.0)
    cut_start_sec: float | None = Field(default=None, ge=0.0)
    cut_end_sec: float | None = Field(default=None, gt=0.0)
    volume: float = Field(default=1.0, ge=0.1, le=2.5)
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    pitch_st: float = Field(default=0.0, ge=-6.0, le=6.0)
    noise_reduction: bool = False
    noise_reduction_strength: Literal["light", "medium", "strong"] = "medium"
    output_format: Literal["wav", "mp3"] = "wav"
    title: str | None = None
    character_id: str | None = None


class UpdateVoiceLibraryItemRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    character_id: str | None = None
    notes: str | None = None


@router.get("/voices")
def api_list_voices(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    return {
        "voices": list_voices_for_client(settings),
        "hinglish_llm_available": bool(
            settings.groq_api_key.strip() or settings.google_ai_api_key.strip()
        ),
        "supported_languages": ["English", "Hindi", "Marathi", "Hinglish"],
    }


@router.post("/generate")
def api_generate_voice(
    payload: VoiceGenerateRequest,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    voice = VOICE_BY_ID.get(payload.voice_id)
    if not voice:
        raise HTTPException(status_code=400, detail=f"Unknown voice_id '{payload.voice_id}'.")

    idem = (payload.idempotency_key or idempotency_key_header or "").strip() or None
    job_payload: dict[str, Any] = {
        "project_id": payload.project_id,
        "primary_mode": "audio",
        "sub_mode": "text-to-speech",
        "model_id": voice["model_id"],
        "prompt": payload.text.strip(),
        "negative_prompt": "",
        "aspect_ratio": "1:1",
        "resolution": "audio",
        "duration_sec": 5,
        "fps": 24,
        "thinking_level": "medium",
        "quantity": 1,
        "seed": 0,
        "character_id": payload.character_id,
        "idempotency_key": idem,
        "settings": {
            "voice_id": voice["id"],
            "voice_name": voice["name"],
            "language": payload.language or voice["language"],
            "speed": float(payload.speed),
            "pitch_st": float(payload.pitch_st),
            "output_format": payload.output_format,
            "license_label": voice["license_label"],
            "commercial_ok": voice["commercial_ok"],
        },
    }
    try:
        return dispatch_generation(job_payload, settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/hinglish-normalize")
def api_hinglish_normalize(
    payload: HinglishNormalizeRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    try:
        return normalize_hinglish_text(payload.text, settings, payload.llm_provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/assets/{asset_id}/download")
def api_download_voice_asset(
    asset_id: str,
    format: Literal["wav", "mp3"] = Query(default="mp3"),
) -> FileResponse:
    try:
        file_path, media_type, filename = convert_audio_asset_format(asset_id, format)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return FileResponse(path=file_path, media_type=media_type, filename=filename)


@router.get("/library")
def api_list_voice_library(
    character_id: str | None = Query(default=None),
) -> dict[str, Any]:
    return {"clips": list_unified_voice_library(character_id=character_id)}


@router.post("/upload")
async def api_upload_voice_audio(
    file: UploadFile = File(...),
    title: str = Form(default=""),
    source_mode: Literal["upload", "recording"] = Form(default="upload"),
    character_id: str | None = Form(default=None),
) -> dict[str, Any]:
    raw_bytes = await file.read()
    try:
        return upload_voice_audio(
            original_filename=file.filename or "voice.wav",
            raw_bytes=raw_bytes,
            title=title,
            source_mode=source_mode,
            character_id=character_id or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/process")
def api_process_voice_audio(payload: ProcessVoiceAudioRequest) -> dict[str, Any]:
    try:
        return process_voice_audio(
            asset_id=payload.asset_id,
            edit_mode=payload.edit_mode,
            trim_start_sec=payload.trim_start_sec,
            trim_end_sec=payload.trim_end_sec,
            cut_start_sec=payload.cut_start_sec,
            cut_end_sec=payload.cut_end_sec,
            volume=payload.volume,
            speed=payload.speed,
            pitch_st=payload.pitch_st,
            noise_reduction=payload.noise_reduction,
            noise_reduction_strength=payload.noise_reduction_strength,
            output_format=payload.output_format,
            title=payload.title,
            character_id=payload.character_id,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.patch("/library/{clip_id}")
def api_update_voice_library_item(
    clip_id: str,
    payload: UpdateVoiceLibraryItemRequest,
) -> dict[str, Any]:
    patch = payload.model_dump(exclude_unset=True)
    updated = update_voice_library_item(clip_id, patch)
    if not updated:
        raise HTTPException(status_code=404, detail="Voice library clip not found.")
    return updated


@router.delete("/library/{clip_id}")
def api_delete_voice_library_clip(clip_id: str) -> dict[str, Any]:
    deleted = delete_voice_library_item(clip_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Voice library clip not found.")
    delete_media_asset(deleted["asset_id"])
    return {"deleted": True, "id": deleted["id"], "asset_id": deleted["asset_id"]}
