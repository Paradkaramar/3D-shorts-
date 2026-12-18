from __future__ import annotations

import mimetypes
import uuid
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse

from app.models.editor import (
    AutoSubtitleRequest,
    AutoSubtitleResponse,
    MediaAsset,
    MediaKind,
    MediaSourceType,
    RenderJobStatus,
    RenderProjectRequest,
    SubtitleCueSpec,
)
from app.services.ffmpeg_renderer import (
    build_srt_content,
    cancel_render_job,
    get_render_job,
    get_render_output_path,
    list_render_jobs,
    retry_render_job,
    submit_render_job,
)
from app.services.media_storage import (
    MAX_UPLOAD_BYTES,
    UPLOADS_DIR,
    delete_media_asset,
    detect_media_kind,
    ensure_storage_dirs,
    get_media_record,
    list_media_assets,
    probe_media_file,
    register_media_file,
    validate_media_file,
)

router = APIRouter(prefix="/api/v1/editor", tags=["video-editor"])


@router.get("/media", response_model=list[MediaAsset])
def get_editor_media(
    source_type: MediaSourceType | None = Query(default=None),
    media_kind: MediaKind | None = Query(default=None),
) -> list[MediaAsset]:
    return list_media_assets(source_type=source_type, media_kind=media_kind)


@router.post("/media/upload", response_model=list[MediaAsset])
async def upload_editor_media(
    files: list[UploadFile] = File(...),
    source_type: MediaSourceType = Form(default="upload"),
    project_name: str | None = Form(default=None),
) -> list[MediaAsset]:
    ensure_storage_dirs()
    uploaded: list[MediaAsset] = []

    for upload in files:
        filename = Path(upload.filename or "upload.bin").name
        kind = detect_media_kind(filename)
        if not kind:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type for '{filename}'. Allowed videos: MP4, MOV, WebM; audio: MP3, WAV, AAC, M4A, OGG; images: PNG, JPG, WEBP.",
            )

        aid = uuid.uuid4().hex[:12]
        ext = Path(filename).suffix.lower()
        dest = UPLOADS_DIR / f"{aid}{ext}"

        total_bytes = 0
        with dest.open("wb") as out:
            while True:
                chunk = await upload.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    out.close()
                    dest.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=413,
                        detail=f"File '{filename}' exceeds the 500 MB limit.",
                    )
                out.write(chunk)

        if total_bytes == 0:
            dest.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=f"File '{filename}' is empty.")

        try:
            probed_meta = validate_media_file(dest, kind)
        except ValueError as exc:
            dest.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        asset = register_media_file(
            file_path=dest,
            original_filename=filename,
            media_kind=kind,
            source_type=source_type,
            project_name=project_name,
            asset_id=aid,
            probed_meta=probed_meta,
        )
        uploaded.append(asset)

    return uploaded


@router.get("/media/{asset_id}/file")
def stream_media_file(asset_id: str) -> FileResponse:
    rec = get_media_record(asset_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Media asset not found.")
    asset, file_path, _ = rec
    media_type, _ = mimetypes.guess_type(str(file_path))
    return FileResponse(
        path=file_path,
        media_type=media_type or "application/octet-stream",
        filename=asset.filename,
    )


@router.get("/media/{asset_id}/thumbnail")
def get_media_thumbnail(asset_id: str) -> FileResponse:
    rec = get_media_record(asset_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Media asset not found.")
    _, file_path, thumb_path = rec
    if thumb_path and thumb_path.exists():
        return FileResponse(path=thumb_path, media_type="image/jpeg")
    if file_path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
        return FileResponse(path=file_path)
    raise HTTPException(status_code=404, detail="Thumbnail not available.")


@router.get("/media/{asset_id}/probe")
def probe_media_asset(asset_id: str) -> dict:
    rec = get_media_record(asset_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Media asset not found.")
    asset, file_path, _ = rec
    return {"asset": asset.model_dump(), "probe": probe_media_file(file_path)}


@router.delete("/media/{asset_id}")
def remove_media_asset(asset_id: str) -> dict[str, bool]:
    deleted = delete_media_asset(asset_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Media asset not found.")
    return {"deleted": True}


@router.post("/subtitles/auto", response_model=AutoSubtitleResponse)
def generate_auto_subtitles(payload: AutoSubtitleRequest) -> AutoSubtitleResponse:
    cues: list[SubtitleCueSpec] = []
    lines = [ln.strip() for ln in payload.script_text.splitlines() if ln.strip()]
    total_dur = sum(max(0.5, d) for d in payload.clip_durations_sec) or 6.0

    if lines:
        step = total_dur / len(lines)
        t = 0.0
        for idx, line in enumerate(lines):
            cues.append(
                SubtitleCueSpec(
                    id=f"sub-{idx + 1}",
                    start_sec=round(t, 2),
                    end_sec=round(t + max(0.8, step - 0.05), 2),
                    text=line,
                )
            )
            t += step
        return AutoSubtitleResponse(cues=cues, generation_method="script-line-timing")

    # Fallback: create timed cues from timeline clip markers
    t = 0.0
    for idx, dur in enumerate(payload.clip_durations_sec):
        d = max(0.5, dur)
        label = (
            payload.clip_labels[idx]
            if idx < len(payload.clip_labels) and payload.clip_labels[idx].strip()
            else f"Scene {idx + 1}"
        )
        cues.append(
            SubtitleCueSpec(
                id=f"sub-{idx + 1}",
                start_sec=round(t, 2),
                end_sec=round(t + d - 0.05, 2),
                text=label,
            )
        )
        t += d
    return AutoSubtitleResponse(cues=cues, generation_method="timeline-scene-markers")


@router.post("/subtitles/srt", response_class=PlainTextResponse)
def export_srt_subtitles(cues: list[SubtitleCueSpec]) -> PlainTextResponse:
    return PlainTextResponse(
        content=build_srt_content(cues),
        headers={"Content-Disposition": 'attachment; filename="studio3d_subtitles.srt"'},
    )


@router.post("/subtitles/vtt", response_class=PlainTextResponse)
def export_vtt_subtitles(cues: list[SubtitleCueSpec]) -> PlainTextResponse:
    from app.services.subtitle_service import build_vtt_content

    return PlainTextResponse(
        content=build_vtt_content(cues),
        media_type="text/vtt; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="studio3d_subtitles.vtt"'},
    )


@router.post("/subtitles/txt", response_class=PlainTextResponse)
def export_txt_subtitles(cues: list[SubtitleCueSpec]) -> PlainTextResponse:
    from app.services.subtitle_service import build_txt_content

    return PlainTextResponse(
        content=build_txt_content(cues),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="studio3d_transcript.txt"'},
    )


@router.post("/render", response_model=RenderJobStatus)
def start_render_job(request: RenderProjectRequest) -> RenderJobStatus:
    for clip in request.clips:
        rec = get_media_record(clip.asset_id)
        if not rec:
            raise HTTPException(status_code=404, detail=f"Clip asset '{clip.asset_id}' not found.")
        if rec[0].media_kind != "video":
            raise HTTPException(
                status_code=400,
                detail=f"Clip asset '{clip.asset_id}' must be a video asset.",
            )
    try:
        return submit_render_job(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/render", response_model=list[RenderJobStatus])
def get_all_render_jobs() -> list[RenderJobStatus]:
    return list_render_jobs()


@router.get("/render/{job_id}", response_model=RenderJobStatus)
def get_single_render_job(job_id: str) -> RenderJobStatus:
    job = get_render_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Render job not found.")
    return job


@router.post("/render/{job_id}/cancel", response_model=RenderJobStatus)
def cancel_single_render_job(job_id: str) -> RenderJobStatus:
    job = cancel_render_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Render job not found.")
    return job


@router.post("/render/{job_id}/retry", response_model=RenderJobStatus)
def retry_single_render_job(job_id: str) -> RenderJobStatus:
    try:
        job = retry_render_job(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not job:
        raise HTTPException(status_code=404, detail="Render job not found.")
    return job


@router.get("/render/{job_id}/download")
def download_rendered_video(job_id: str) -> FileResponse:
    res = get_render_output_path(job_id)
    if not res:
        raise HTTPException(status_code=404, detail="Rendered output not ready or not found.")
    out_path, filename = res
    media_type, _ = mimetypes.guess_type(str(out_path))
    return FileResponse(
        path=out_path,
        media_type=media_type or "application/octet-stream",
        filename=filename,
    )
