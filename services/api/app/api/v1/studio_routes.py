from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.services.ai_providers import (
    dispatch_generation,
    enhance_prompt_with_ai,
    generate_story_breakdown,
)
from app.services.job_queue import (
    cancel_generation_job,
    cancel_unified_job,
    list_unified_queue,
    retry_generation_job,
    retry_unified_job,
)
from app.services.media_storage import BASE_STORAGE_DIR, ensure_storage_dirs
from app.services.quota_manager import get_all_provider_quotas
from app.services.studio_db import (
    attach_asset_to_project,
    create_character,
    create_environment,
    create_project,
    delete_character,
    delete_environment,
    delete_generation,
    delete_project,
    delete_workspace_snapshot,
    get_character,
    get_generation,
    get_project,
    get_workspace_snapshot,
    list_character_versions,
    list_characters,
    list_environments,
    list_generations,
    list_projects,
    list_storyboards,
    save_storyboard,
    save_workspace_snapshot,
    update_character,
    update_environment,
)

router = APIRouter(prefix="/api/v1", tags=["studio"])

MODELS_3D_DIR = BASE_STORAGE_DIR / "models_3d"


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    folder: str = "General"


class CreateCharacterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    appearance: str = ""
    outfit: str = ""
    voice_language: str = "English"
    voice_profile: str = "Studio Neutral"
    voice_id: str = "piper-en-ljspeech"
    voice_speed: float = Field(default=1.0, ge=0.5, le=2.0)
    voice_pitch_st: float = Field(default=0.0, ge=-6.0, le=6.0)
    model_3d_preset: str = "stylized-hero"
    glb_asset_id: str | None = None
    reference_asset_ids: list[str] = Field(default_factory=list)
    expressions: list[str] = Field(
        default_factory=lambda: ["neutral", "smile", "surprised", "determined"]
    )
    animations: list[str] = Field(
        default_factory=lambda: ["idle", "walk", "wave", "talk", "hero_pose"]
    )
    consistency_locked: bool = True


class UpdateCharacterRequest(BaseModel):
    name: str | None = None
    appearance: str | None = None
    outfit: str | None = None
    voice_language: str | None = None
    voice_profile: str | None = None
    voice_id: str | None = None
    voice_speed: float | None = Field(default=None, ge=0.5, le=2.0)
    voice_pitch_st: float | None = Field(default=None, ge=-6.0, le=6.0)
    model_3d_preset: str | None = None
    glb_asset_id: str | None = None
    reference_asset_ids: list[str] | None = None
    expressions: list[str] | None = None
    animations: list[str] | None = None
    consistency_locked: bool | None = None


class CreateGenerationRequest(BaseModel):
    project_id: str | None = None
    primary_mode: str = "image"
    sub_mode: str = "text-to-image"
    model_id: str = "google-imagen"
    prompt: str = Field(min_length=1, max_length=4000)
    negative_prompt: str = ""
    aspect_ratio: str = "16:9"
    resolution: str = "1080p"
    duration_sec: int = Field(default=5, ge=1, le=300)
    fps: int = 24
    thinking_level: str = "medium"
    quantity: int = Field(default=1, ge=1, le=4)
    seed: int = 0
    character_id: str | None = None
    idempotency_key: str | None = None
    settings: dict[str, Any] = Field(default_factory=dict)


class GenerateStoryRequest(BaseModel):
    topic: str = Field(min_length=3, max_length=1000)
    language: str = "English"
    scene_count: int = Field(default=4, ge=1, le=12)
    character_name: str = "Nova"
    llm_provider: Literal["auto", "gemini", "groq"] = "auto"


class EnhancePromptRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=3000)
    mode: str = "text-to-image"
    style_name: str = "Cinematic Realistic"
    camera_name: str = "Static Camera"
    llm_provider: Literal["auto", "gemini", "groq"] = "auto"


class CreateEnvironmentRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    mood: str = ""
    lighting: str = "3-Point Studio"
    atmosphere: str = "Clean"
    palette: str = "Obsidian & Violet"
    prompt_suffix: str = ""
    preset_3d: str = "cyber_grid"
    reference_asset_id: str | None = None
    consistency_locked: bool = True


class UpdateEnvironmentRequest(BaseModel):
    name: str | None = None
    mood: str | None = None
    lighting: str | None = None
    atmosphere: str | None = None
    palette: str | None = None
    prompt_suffix: str | None = None
    preset_3d: str | None = None
    reference_asset_id: str | None = None
    consistency_locked: bool | None = None


class WorkspaceAutosaveRequest(BaseModel):
    project_id: str | None = None
    state: dict[str, Any] = Field(default_factory=dict)


# ---- Projects ----
@router.get("/projects")
def api_list_projects() -> list[dict[str, Any]]:
    return list_projects()


@router.post("/projects")
def api_create_project(payload: CreateProjectRequest) -> dict[str, Any]:
    return create_project(payload.name, payload.description, payload.folder)


@router.post("/projects/{project_id}/assets/{asset_id}")
def api_attach_asset(project_id: str, asset_id: str) -> dict[str, Any]:
    proj = attach_asset_to_project(project_id, asset_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    return proj


@router.delete("/projects/{project_id}")
def api_delete_project(project_id: str) -> dict[str, bool]:
    if not delete_project(project_id):
        raise HTTPException(status_code=404, detail="Project not found.")
    return {"deleted": True}


# ---- Characters ----
@router.get("/characters")
def api_list_characters() -> list[dict[str, Any]]:
    return list_characters()


@router.post("/characters")
def api_create_character(payload: CreateCharacterRequest) -> dict[str, Any]:
    return create_character(payload.model_dump())


@router.patch("/characters/{char_id}")
def api_update_character(char_id: str, payload: UpdateCharacterRequest) -> dict[str, Any]:
    char = update_character(char_id, payload.model_dump())
    if not char:
        raise HTTPException(status_code=404, detail="Character not found.")
    return char


@router.delete("/characters/{char_id}")
def api_delete_character(char_id: str) -> dict[str, bool]:
    if not delete_character(char_id):
        raise HTTPException(status_code=404, detail="Character not found.")
    return {"deleted": True}


@router.get("/characters/{char_id}/versions")
def api_character_versions(char_id: str) -> list[dict[str, Any]]:
    if not get_character(char_id):
        raise HTTPException(status_code=404, detail="Character not found.")
    return list_character_versions(char_id)


# ---- GLB / GLTF 3D Asset Upload ----
@router.post("/3d/models/upload")
async def upload_glb_model(file: UploadFile = File(...)) -> dict[str, Any]:
    ensure_storage_dirs()
    MODELS_3D_DIR.mkdir(parents=True, exist_ok=True)
    name = Path(file.filename or "model.glb").name
    ext = Path(name).suffix.lower()
    if ext not in {".glb", ".gltf"}:
        raise HTTPException(status_code=400, detail="Only .glb and .gltf 3D models are supported.")
    mid = f"glb_{uuid.uuid4().hex[:10]}"
    dest = MODELS_3D_DIR / f"{mid}{ext}"
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded 3D file is empty.")
    if len(data) > 100 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="3D model exceeds 100 MB limit.")
    dest.write_bytes(data)
    return {
        "id": mid,
        "filename": name,
        "format": ext.lstrip("."),
        "size_bytes": len(data),
        "url": f"/api/v1/3d/models/{mid}{ext}",
    }


@router.get("/3d/models/{filename}")
def get_glb_model(filename: str) -> FileResponse:
    safe_name = Path(filename).name
    target = MODELS_3D_DIR / safe_name
    if not target.exists():
        raise HTTPException(status_code=404, detail="3D model not found.")
    return FileResponse(path=target, media_type="model/gltf-binary", filename=safe_name)


# ---- Generations ----
@router.get("/generations")
def api_list_generations() -> list[dict[str, Any]]:
    return list_generations()


@router.post("/generations")
def api_create_generation(
    payload: CreateGenerationRequest,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = payload.model_dump()
    if idempotency_key_header and not data.get("idempotency_key"):
        data["idempotency_key"] = idempotency_key_header
    try:
        return dispatch_generation(data, settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/generations/{gen_id}")
def api_get_generation(gen_id: str) -> dict[str, Any]:
    gen = get_generation(gen_id)
    if not gen:
        raise HTTPException(status_code=404, detail="Generation record not found.")
    return gen


@router.post("/generations/{gen_id}/cancel")
def api_cancel_generation(gen_id: str) -> dict[str, Any]:
    gen = cancel_generation_job(gen_id)
    if not gen:
        raise HTTPException(status_code=404, detail="Generation record not found.")
    return gen


@router.post("/generations/{gen_id}/retry")
def api_retry_generation(
    gen_id: str,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    gen = retry_generation_job(gen_id, settings)
    if not gen:
        raise HTTPException(status_code=404, detail="Generation record not found.")
    return gen


@router.post("/generations/{gen_id}/regenerate")
def api_regenerate(
    gen_id: str,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    prev = get_generation(gen_id)
    if not prev:
        raise HTTPException(status_code=404, detail="Generation record not found.")
    return dispatch_generation(
        {
            "project_id": prev.get("project_id"),
            "primary_mode": prev["primary_mode"],
            "sub_mode": prev["sub_mode"],
            "model_id": prev["model_id"],
            "prompt": prev["prompt"],
            "negative_prompt": prev.get("negative_prompt", ""),
            "aspect_ratio": prev.get("aspect_ratio", "16:9"),
            "resolution": prev.get("resolution", "1080p"),
            "duration_sec": prev.get("duration_sec", 5),
            "fps": prev.get("fps", 24),
            "thinking_level": prev.get("thinking_level", "medium"),
            "quantity": prev.get("quantity", 1),
            "seed": (prev.get("seed", 0) + 1) % 999999,
            "character_id": prev.get("character_id"),
            "settings": prev.get("settings", {}),
        },
        settings,
    )


@router.post("/generations/{gen_id}/save-to-project")
def api_save_generation_to_project(gen_id: str, project_id: str | None = None) -> dict[str, Any]:
    gen = get_generation(gen_id)
    if not gen:
        raise HTTPException(status_code=404, detail="Generation record not found.")
    proj = get_project(project_id) if project_id else None
    if not proj:
        proj = create_project(
            name=f"Creation {gen_id}",
            description=gen["prompt"][:160],
            folder="AI Creations",
        )
    for aid in gen.get("output_asset_ids", []):
        attach_asset_to_project(proj["id"], aid)
    return get_project(proj["id"])  # type: ignore[return-value]


@router.delete("/generations/{gen_id}")
def api_delete_generation(gen_id: str) -> dict[str, bool]:
    if not delete_generation(gen_id):
        raise HTTPException(status_code=404, detail="Generation record not found.")
    return {"deleted": True}


@router.post("/prompts/enhance")
def api_enhance_prompt(
    payload: EnhancePromptRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    try:
        return enhance_prompt_with_ai(
            prompt=payload.prompt,
            mode=payload.mode,
            style_name=payload.style_name,
            camera_name=payload.camera_name,
            settings=settings,
            llm_provider=payload.llm_provider,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---- Story Director ----
@router.get("/story")
def api_list_storyboards() -> list[dict[str, Any]]:
    return list_storyboards()


@router.post("/story/generate")
def api_generate_story(
    payload: GenerateStoryRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        generated = generate_story_breakdown(
            topic=payload.topic,
            language=payload.language,
            scene_count=payload.scene_count,
            character_name=payload.character_name,
            settings=settings,
            llm_provider=payload.llm_provider,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return save_storyboard(generated)


# ---- Unified Queue & Quotas ----
@router.get("/queue")
def api_list_unified_queue() -> list[dict[str, Any]]:
    return list_unified_queue()


@router.post("/queue/{job_id}/cancel")
def api_cancel_unified_job(job_id: str) -> dict[str, Any]:
    res = cancel_unified_job(job_id)
    if not res:
        raise HTTPException(status_code=404, detail="Queue job not found.")
    return res


@router.post("/queue/{job_id}/retry")
def api_retry_unified_job(
    job_id: str,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        res = retry_unified_job(job_id, settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not res:
        raise HTTPException(status_code=404, detail="Queue job not found.")
    return res


@router.get("/quotas")
def api_list_provider_quotas(
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    return get_all_provider_quotas(settings)


# ---- Environments ----
@router.get("/environments")
def api_list_environments() -> list[dict[str, Any]]:
    return list_environments()


@router.post("/environments")
def api_create_environment(payload: CreateEnvironmentRequest) -> dict[str, Any]:
    return create_environment(payload.model_dump())


@router.patch("/environments/{env_id}")
def api_update_environment(env_id: str, payload: UpdateEnvironmentRequest) -> dict[str, Any]:
    env = update_environment(env_id, payload.model_dump())
    if not env:
        raise HTTPException(status_code=404, detail="Environment not found.")
    return env


@router.delete("/environments/{env_id}")
def api_delete_environment(env_id: str) -> dict[str, bool]:
    if not delete_environment(env_id):
        raise HTTPException(status_code=404, detail="Environment not found.")
    return {"deleted": True}


# ---- Workspace Auto-Save ----
@router.get("/autosave/{workspace_key}")
def api_get_autosave(workspace_key: str) -> dict[str, Any]:
    snap = get_workspace_snapshot(workspace_key)
    if not snap:
        return {"workspace_key": workspace_key, "project_id": None, "state": None, "updated_at": None}
    return snap


@router.put("/autosave/{workspace_key}")
def api_put_autosave(workspace_key: str, payload: WorkspaceAutosaveRequest) -> dict[str, Any]:
    return save_workspace_snapshot(workspace_key, payload.state, payload.project_id)


@router.delete("/autosave/{workspace_key}")
def api_delete_autosave(workspace_key: str) -> dict[str, bool]:
    return {"deleted": delete_workspace_snapshot(workspace_key)}
