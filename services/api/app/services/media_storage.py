from __future__ import annotations

import json
import re
import shutil
import subprocess
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import imageio_ffmpeg

from app.models.editor import MediaAsset, MediaKind, MediaSourceType

ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".webm"}
ALLOWED_AUDIO_EXTS = {".mp3", ".wav", ".aac", ".m4a", ".ogg", ".webm"}
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
MAX_UPLOAD_BYTES = 500 * 1024 * 1024  # 500 MB

BASE_STORAGE_DIR = Path(__file__).resolve().parents[2] / "storage"
UPLOADS_DIR = BASE_STORAGE_DIR / "uploads"
THUMBNAILS_DIR = BASE_STORAGE_DIR / "thumbnails"
EXPORTS_DIR = BASE_STORAGE_DIR / "exports"
INDEX_FILE = BASE_STORAGE_DIR / "media_index.json"

_ASSET_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
_INDEX_LOCK = threading.Lock()


def get_ffmpeg_executable() -> str:
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def get_ffprobe_executable() -> str | None:
    system_ffprobe = shutil.which("ffprobe")
    if system_ffprobe:
        return system_ffprobe
    ffmpeg_path = Path(get_ffmpeg_executable())
    for candidate_name in ("ffprobe.exe", "ffprobe"):
        candidate = ffmpeg_path.parent / candidate_name
        if candidate.exists():
            return str(candidate)
    return None


def ensure_storage_dirs() -> None:
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    THUMBNAILS_DIR.mkdir(parents=True, exist_ok=True)
    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)


def _load_index() -> dict[str, dict]:
    ensure_storage_dirs()
    if not INDEX_FILE.exists():
        return {}
    try:
        return json.loads(INDEX_FILE.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {}


def _save_index(data: dict[str, dict]) -> None:
    ensure_storage_dirs()
    INDEX_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")


def _probe_with_ffprobe(ffprobe: str, file_path: Path) -> dict | None:
    proc = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(file_path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    if proc.returncode != 0:
        return None
    try:
        payload = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError:
        return None

    fmt = payload.get("format") or {}
    streams = payload.get("streams") or []
    duration_sec = float(fmt.get("duration") or 0.0)
    width = 0
    height = 0
    fps = 0.0
    video_codec = ""
    pixel_format = ""
    audio_codec = ""
    has_audio = False
    sample_rate = 0
    channels = 0

    for st in streams:
        ctype = st.get("codec_type")
        if ctype == "video" and not video_codec:
            video_codec = str(st.get("codec_name") or "")
            width = int(st.get("width") or 0)
            height = int(st.get("height") or 0)
            pixel_format = str(st.get("pix_fmt") or "")
            if duration_sec <= 0 and st.get("duration"):
                duration_sec = float(st.get("duration") or 0.0)
            rate_str = str(st.get("avg_frame_rate") or st.get("r_frame_rate") or "0/1")
            if "/" in rate_str:
                num, den = rate_str.split("/", 1)
                if float(den) > 0:
                    fps = float(num) / float(den)
        elif ctype == "audio" and not has_audio:
            has_audio = True
            audio_codec = str(st.get("codec_name") or "")
            sample_rate = int(st.get("sample_rate") or 0)
            channels = int(st.get("channels") or 0)
            if duration_sec <= 0 and st.get("duration"):
                duration_sec = float(st.get("duration") or 0.0)

    return {
        "width": width,
        "height": height,
        "duration_sec": round(duration_sec, 3),
        "fps": round(fps, 2),
        "video_codec": video_codec,
        "pixel_format": pixel_format,
        "audio_codec": audio_codec,
        "has_audio": has_audio,
        "sample_rate": sample_rate,
        "channels": channels,
        "container_format": str(fmt.get("format_name") or ""),
        "probe_backend": "ffprobe",
    }


def probe_media_file(file_path: Path) -> dict:
    """Inspect duration, resolution, fps, codecs, and audio presence using FFprobe or FFmpeg."""
    ffprobe = get_ffprobe_executable()
    if ffprobe:
        probed = _probe_with_ffprobe(ffprobe, file_path)
        if probed is not None:
            return probed

    ffmpeg = get_ffmpeg_executable()
    proc = subprocess.run(
        [ffmpeg, "-hide_banner", "-i", str(file_path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    stderr = proc.stderr or ""

    duration_sec = 0.0
    dur_match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    if dur_match:
        hrs, mins, secs = dur_match.groups()
        duration_sec = int(hrs) * 3600 + int(mins) * 60 + float(secs)

    width, height, fps = 0, 0, 0.0
    video_codec = ""
    vid_match = re.search(r"Stream\s+#\d+:\d+.*?Video:\s*([^\s,(]+)(.*?)(?:\n|$)", stderr)
    if vid_match:
        video_codec = vid_match.group(1).strip()
        rest = vid_match.group(2)
        res_match = re.search(r"\b(\d{2,5})x(\d{2,5})\b", rest)
        if res_match:
            width = int(res_match.group(1))
            height = int(res_match.group(2))
        fps_match = re.search(r"(\d+(?:\.\d+)?)\s*fps", rest) or re.search(
            r"(\d+(?:\.\d+)?)\s*tbr", rest
        )
        if fps_match:
            fps = float(fps_match.group(1))

    audio_codec = ""
    has_audio = False
    aud_match = re.search(r"Stream\s+#\d+:\d+.*?Audio:\s*([^\s,(]+)", stderr)
    if aud_match:
        has_audio = True
        audio_codec = aud_match.group(1).strip()

    # Fallback duration measurement for WebM/MKV containers that omit header Duration
    if duration_sec <= 0.0 and (video_codec or has_audio):
        decode_proc = subprocess.run(
            [ffmpeg, "-hide_banner", "-v", "info", "-i", str(file_path), "-f", "null", "-"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", decode_proc.stderr or "")
        if times:
            h, m, s = times[-1]
            duration_sec = int(h) * 3600 + int(m) * 60 + float(s)

    return {
        "width": width,
        "height": height,
        "duration_sec": round(duration_sec, 3),
        "fps": round(fps, 2),
        "video_codec": video_codec,
        "pixel_format": "",
        "audio_codec": audio_codec,
        "has_audio": has_audio,
        "sample_rate": 0,
        "channels": 0,
        "container_format": file_path.suffix.lower().lstrip("."),
        "probe_backend": "ffmpeg",
    }


def validate_media_file(file_path: Path, expected_kind: MediaKind) -> dict:
    """Verify an uploaded file decodes as a real video, audio, or image stream."""
    if not file_path.exists() or file_path.stat().st_size == 0:
        raise ValueError("Uploaded media file is empty.")
    meta = probe_media_file(file_path)
    if expected_kind == "video":
        if not meta["video_codec"] or meta["width"] <= 0 or meta["height"] <= 0:
            raise ValueError(f"File '{file_path.name}' does not contain a valid readable video stream.")
        if meta["duration_sec"] <= 0.0:
            raise ValueError(f"File '{file_path.name}' has unreadable or zero video duration.")
    elif expected_kind == "audio":
        if not meta["has_audio"] or meta["duration_sec"] <= 0.0:
            raise ValueError(f"File '{file_path.name}' does not contain a valid readable audio stream.")
    elif expected_kind == "image":
        if meta["width"] <= 0 or meta["height"] <= 0:
            raise ValueError(f"File '{file_path.name}' is not a valid image.")
    return meta


def generate_video_thumbnail(video_path: Path, thumb_path: Path, duration_sec: float) -> bool:
    ffmpeg = get_ffmpeg_executable()
    seek_sec = min(1.0, max(0.0, duration_sec * 0.2))
    proc = subprocess.run(
        [
            ffmpeg,
            "-y",
            "-ss",
            f"{seek_sec:.3f}",
            "-i",
            str(video_path),
            "-vframes",
            "1",
            "-vf",
            "scale=360:-2",
            "-q:v",
            "3",
            str(thumb_path),
        ],
        capture_output=True,
    )
    return proc.returncode == 0 and thumb_path.exists()


def register_media_file(
    file_path: Path,
    original_filename: str,
    media_kind: MediaKind,
    source_type: MediaSourceType,
    project_name: str | None = None,
    asset_id: str | None = None,
    probed_meta: dict | None = None,
) -> MediaAsset:
    ensure_storage_dirs()
    aid = asset_id or uuid.uuid4().hex[:12]
    ext = file_path.suffix.lower().lstrip(".")
    size_bytes = file_path.stat().st_size if file_path.exists() else 0

    meta = probed_meta or probe_media_file(file_path)
    thumb_url: str | None = None
    if media_kind == "video":
        thumb_file = THUMBNAILS_DIR / f"{aid}.jpg"
        if generate_video_thumbnail(file_path, thumb_file, meta["duration_sec"]):
            thumb_url = f"/api/v1/editor/media/{aid}/thumbnail"
    elif media_kind == "image":
        thumb_url = f"/api/v1/editor/media/{aid}/file"

    now = datetime.now(timezone.utc).isoformat()
    asset = MediaAsset(
        id=aid,
        filename=original_filename,
        source_type=source_type,
        media_kind=media_kind,
        format=ext,
        width=meta["width"],
        height=meta["height"],
        duration_sec=meta["duration_sec"],
        fps=meta["fps"],
        video_codec=meta["video_codec"],
        audio_codec=meta["audio_codec"],
        has_audio=meta["has_audio"],
        file_size_bytes=size_bytes,
        thumbnail_url=thumb_url,
        media_url=f"/api/v1/editor/media/{aid}/file",
        project_name=project_name,
        created_at=now,
    )

    with _INDEX_LOCK:
        idx = _load_index()
        idx[aid] = {
            "asset": asset.model_dump(),
            "file_path": str(file_path),
            "thumb_path": str(THUMBNAILS_DIR / f"{aid}.jpg") if thumb_url and media_kind == "video" else None,
        }
        _save_index(idx)

    return asset


def list_media_assets(
    source_type: MediaSourceType | None = None,
    media_kind: MediaKind | None = None,
) -> list[MediaAsset]:
    with _INDEX_LOCK:
        idx = _load_index()
    results: list[MediaAsset] = []
    for entry in idx.values():
        path = Path(entry.get("file_path", ""))
        if not path.exists():
            continue
        asset = MediaAsset(**entry["asset"])
        if source_type and asset.source_type != source_type:
            continue
        if media_kind and asset.media_kind != media_kind:
            continue
        results.append(asset)
    results.sort(key=lambda a: a.created_at, reverse=True)
    return results


def get_media_record(asset_id: str) -> tuple[MediaAsset, Path, Path | None] | None:
    if not _ASSET_ID_RE.match(asset_id or ""):
        return None
    with _INDEX_LOCK:
        idx = _load_index()
        entry = idx.get(asset_id)
    if not entry:
        return None
    file_path = Path(entry["file_path"]).resolve()
    if BASE_STORAGE_DIR.resolve() not in file_path.parents or not file_path.exists():
        return None
    thumb_path = Path(entry["thumb_path"]).resolve() if entry.get("thumb_path") else None
    return MediaAsset(**entry["asset"]), file_path, thumb_path


def delete_media_asset(asset_id: str) -> bool:
    if not _ASSET_ID_RE.match(asset_id or ""):
        return False
    with _INDEX_LOCK:
        idx = _load_index()
        entry = idx.pop(asset_id, None)
        if not entry:
            return False
        _save_index(idx)
    file_path = Path(entry.get("file_path", ""))
    for _ in range(5):
        try:
            if file_path.exists():
                file_path.unlink(missing_ok=True)
            break
        except PermissionError:
            import time
            time.sleep(0.2)
    thumb = entry.get("thumb_path")
    if thumb and Path(thumb).exists():
        try:
            Path(thumb).unlink(missing_ok=True)
        except PermissionError:
            pass
    return True


def detect_media_kind(filename: str) -> Literal["video", "audio", "image"] | None:
    ext = Path(filename).suffix.lower()
    if ext in ALLOWED_VIDEO_EXTS:
        return "video"
    if ext in ALLOWED_AUDIO_EXTS:
        return "audio"
    if ext in ALLOWED_IMAGE_EXTS:
        return "image"
    return None
