from __future__ import annotations

import array
import subprocess
import uuid
from pathlib import Path
from typing import Any, Literal

from app.services.media_storage import (
    UPLOADS_DIR,
    ensure_storage_dirs,
    get_ffmpeg_executable,
    get_media_record,
    list_media_assets,
    probe_media_file,
    register_media_file,
    validate_media_file,
)
from app.services.studio_db import (
    get_character,
    get_voice_library_item,
    list_generations,
    list_voice_library_items,
    upsert_voice_library_item,
)

ALLOWED_VOICE_UPLOAD_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".webm"}
MAX_VOICE_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MB

DENOISE_LEVELS: dict[str, int] = {
    "light": -18,
    "medium": -25,
    "strong": -32,
}


def compute_waveform_peaks(file_path: Path, num_bars: int = 88) -> list[float]:
    """Decode audio into 8kHz mono PCM via FFmpeg and compute normalized amplitude bars."""
    ffmpeg = get_ffmpeg_executable()
    try:
        proc = subprocess.run(
            [
                ffmpeg,
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(file_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "8000",
                "-f",
                "s16le",
                "-",
            ],
            capture_output=True,
            timeout=30,
        )
        raw = proc.stdout or b""
        if len(raw) < 4:
            return [0.18] * num_bars
        samples = array.array("h")
        even_len = len(raw) - (len(raw) % 2)
        samples.frombytes(raw[:even_len])
        total = len(samples)
        if total == 0:
            return [0.18] * num_bars

        step = max(1, total // num_bars)
        raw_peaks: list[int] = []
        for idx in range(num_bars):
            start = idx * step
            end = min(total, (idx + 1) * step) if idx < num_bars - 1 else total
            if start >= total:
                raw_peaks.append(0)
                continue
            slice_vals = samples[start:end]
            peak = max(abs(min(slice_vals)), abs(max(slice_vals))) if slice_vals else 0
            raw_peaks.append(peak)

        max_peak = max(raw_peaks) or 1
        return [round(max(0.05, min(1.0, p / max_peak)), 3) for p in raw_peaks]
    except Exception:
        return [0.18] * num_bars


def upload_voice_audio(
    original_filename: str,
    raw_bytes: bytes,
    title: str = "",
    source_mode: Literal["upload", "recording"] = "upload",
    character_id: str | None = None,
) -> dict[str, Any]:
    ensure_storage_dirs()
    clean_name = Path(original_filename or "voice.wav").name
    ext = Path(clean_name).suffix.lower()
    if ext not in ALLOWED_VOICE_UPLOAD_EXTS:
        raise ValueError(
            f"Unsupported audio format '{ext}'. Allowed formats: MP3, WAV, M4A, OGG (plus browser mic recordings)."
        )
    if not raw_bytes:
        raise ValueError("Uploaded audio file is empty.")
    if len(raw_bytes) > MAX_VOICE_UPLOAD_BYTES:
        raise ValueError("Audio file exceeds the 100 MB limit.")

    if character_id:
        if not get_character(character_id):
            raise ValueError(f"Character '{character_id}' not found.")

    aid = uuid.uuid4().hex[:12]
    temp_dest = UPLOADS_DIR / f"raw_{aid}{ext}"
    temp_dest.write_bytes(raw_bytes)

    final_dest = UPLOADS_DIR / f"{aid}{ext}"
    try:
        probed = validate_media_file(temp_dest, "audio")
        if probed["duration_sec"] < 0.05:
            raise ValueError("Audio recording is too short to save.")

        # Normalize browser MediaRecorder WebM/Opus into seekable lossless WAV so duration & scrubbing stay exact
        if ext == ".webm" or source_mode == "recording":
            wav_dest = UPLOADS_DIR / f"{aid}.wav"
            ffmpeg = get_ffmpeg_executable()
            proc = subprocess.run(
                [
                    ffmpeg,
                    "-y",
                    "-i",
                    str(temp_dest),
                    "-vn",
                    "-ar",
                    "44100",
                    "-ac",
                    "1",
                    "-c:a",
                    "pcm_s16le",
                    str(wav_dest),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=60,
            )
            if proc.returncode != 0 or not wav_dest.exists():
                raise RuntimeError(f"Could not finalize recorded audio: {proc.stderr[-300:]}")
            temp_dest.unlink(missing_ok=True)
            final_dest = wav_dest
            ext = ".wav"
            clean_name = f"{Path(clean_name).stem}.wav"
            probed = probe_media_file(final_dest)
        else:
            temp_dest.replace(final_dest)
    except Exception:
        temp_dest.unlink(missing_ok=True)
        final_dest.unlink(missing_ok=True)
        raise

    asset = register_media_file(
        file_path=final_dest,
        original_filename=clean_name,
        media_kind="audio",
        source_type="project" if source_mode == "recording" else "upload",
        asset_id=aid,
        probed_meta=probed,
    )
    peaks = compute_waveform_peaks(final_dest)
    clip = upsert_voice_library_item(
        {
            "asset_id": asset.id,
            "title": (title or Path(clean_name).stem).strip()[:120] or f"Voice {asset.id[:6]}",
            "source_mode": source_mode,
            "character_id": character_id,
            "duration_sec": asset.duration_sec,
            "format": asset.format,
            "waveform_peaks": peaks,
            "notes": "Microphone recording" if source_mode == "recording" else f"Uploaded {ext.upper()}",
        }
    )
    return {"asset": asset.model_dump(), "clip": clip}


def process_voice_audio(
    asset_id: str,
    edit_mode: Literal["trim", "cut"] = "trim",
    trim_start_sec: float = 0.0,
    trim_end_sec: float | None = None,
    cut_start_sec: float | None = None,
    cut_end_sec: float | None = None,
    volume: float = 1.0,
    speed: float = 1.0,
    pitch_st: float = 0.0,
    noise_reduction: bool = False,
    noise_reduction_strength: Literal["light", "medium", "strong"] = "medium",
    output_format: Literal["wav", "mp3"] = "wav",
    title: str | None = None,
    character_id: str | None = None,
) -> dict[str, Any]:
    rec = get_media_record(asset_id)
    if not rec:
        raise FileNotFoundError(f"Audio asset '{asset_id}' not found.")
    src_asset, src_path, _ = rec
    if src_asset.media_kind != "audio":
        raise ValueError("Selected asset must be an audio clip.")
    if character_id and not get_character(character_id):
        raise ValueError(f"Character '{character_id}' not found.")

    src_dur = float(src_asset.duration_sec or probe_media_file(src_path).get("duration_sec") or 0.0)
    if src_dur <= 0.05:
        raise ValueError("Source audio clip has invalid duration.")

    ffmpeg = get_ffmpeg_executable()
    ensure_storage_dirs()
    new_aid = uuid.uuid4().hex[:12]
    out_path = UPLOADS_DIR / f"{new_aid}.{output_format}"

    post_filters: list[str] = []
    if noise_reduction:
        nf = DENOISE_LEVELS.get(noise_reduction_strength, -25)
        post_filters.append(f"highpass=f=85,afftdn=nf={nf}")
    if abs(volume - 1.0) >= 0.01:
        post_filters.append(f"volume={max(0.1, min(2.5, float(volume))):.3f}")
    if abs(speed - 1.0) >= 0.01:
        post_filters.append(f"atempo={max(0.5, min(2.0, float(speed))):.4f}")
    if abs(pitch_st) >= 0.05:
        ratio = 2.0 ** (max(-6.0, min(6.0, float(pitch_st))) / 12.0)
        post_filters.append(f"rubberband=pitch={ratio:.6f}")

    cmd: list[str] = [ffmpeg, "-y", "-i", str(src_path)]

    if edit_mode == "cut" and cut_start_sec is not None and cut_end_sec is not None:
        c_start = max(0.0, float(cut_start_sec))
        c_end = min(src_dur, float(cut_end_sec))
        if c_end <= c_start + 0.05:
            raise ValueError("Cut end time must be greater than cut start time.")
        if c_end >= src_dur - 0.05 and c_start <= 0.05:
            raise ValueError("Cannot cut out the entire audio clip.")

        if c_start <= 0.05:
            seg_expr = f"[0:a]atrim=start={c_end:.3f},asetpts=PTS-STARTPTS"
        elif c_end >= src_dur - 0.05:
            seg_expr = f"[0:a]atrim=start=0:end={c_start:.3f},asetpts=PTS-STARTPTS"
        else:
            seg_expr = (
                f"[0:a]atrim=start=0:end={c_start:.3f},asetpts=PTS-STARTPTS[a_left];"
                f"[0:a]atrim=start={c_end:.3f},asetpts=PTS-STARTPTS[a_right];"
                f"[a_left][a_right]concat=n=2:v=0:a=1"
            )
        if post_filters:
            fc = f"{seg_expr}[a_cut];[a_cut]{','.join(post_filters)}[a_out]"
        else:
            fc = f"{seg_expr}[a_out]"
        cmd.extend(["-filter_complex", fc, "-map", "[a_out]"])
    else:
        t_start = max(0.0, float(trim_start_sec))
        t_end = min(src_dur, float(trim_end_sec)) if trim_end_sec is not None else src_dur
        if t_end <= t_start + 0.05:
            raise ValueError("Trim end time must be at least 0.05s after trim start time.")
        af_parts = [f"atrim=start={t_start:.3f}:end={t_end:.3f}", "asetpts=PTS-STARTPTS", *post_filters]
        cmd.extend(["-af", ",".join(af_parts)])

    if output_format == "mp3":
        cmd.extend(["-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-q:a", "2", str(out_path)])
    else:
        cmd.extend(["-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(out_path)])

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=90,
    )
    if proc.returncode != 0 or not out_path.exists() or out_path.stat().st_size < 256:
        out_path.unlink(missing_ok=True)
        raise RuntimeError(f"FFmpeg audio edit failed: {(proc.stderr or '')[-400:]}")

    probed = probe_media_file(out_path)
    base_stem = Path(src_asset.filename).stem
    out_filename = f"{base_stem}_edited.{output_format}"
    asset = register_media_file(
        file_path=out_path,
        original_filename=out_filename,
        media_kind="audio",
        source_type="project",
        asset_id=new_aid,
        probed_meta=probed,
    )

    prev_item = get_voice_library_item(asset_id)
    eff_title = (title or "").strip() or (
        f"{prev_item['title']} (Edited)" if prev_item else f"{base_stem} (Edited)"
    )
    eff_char = character_id if character_id is not None else (prev_item["character_id"] if prev_item else None)
    peaks = compute_waveform_peaks(out_path)

    effects_note: list[str] = [f"{edit_mode}"]
    if noise_reduction:
        effects_note.append(f"denoise:{noise_reduction_strength}")
    if abs(speed - 1.0) >= 0.01:
        effects_note.append(f"{speed:.2f}x")
    if abs(pitch_st) >= 0.05:
        effects_note.append(f"{pitch_st:+.1f}st")

    clip = upsert_voice_library_item(
        {
            "asset_id": asset.id,
            "title": eff_title[:120],
            "source_mode": "edited",
            "character_id": eff_char,
            "duration_sec": asset.duration_sec,
            "format": asset.format,
            "waveform_peaks": peaks,
            "notes": " • ".join(effects_note),
        }
    )
    return {"asset": asset.model_dump(), "clip": clip}


def list_unified_voice_library(character_id: str | None = None) -> list[dict[str, Any]]:
    """Return Voice Library items enriched with MediaAsset URLs & auto-synced AI TTS clips."""
    existing = {item["asset_id"]: item for item in list_voice_library_items()}

    # Auto-register completed AI TTS generations if missing from voice_library
    gens_by_asset: dict[str, dict[str, Any]] = {}
    for g in list_generations():
        if g.get("primary_mode") == "audio" and g.get("status") == "completed":
            for aid in g.get("output_asset_ids") or []:
                gens_by_asset[aid] = g

    audio_assets = list_media_assets(media_kind="audio")
    assets_by_id = {a.id: a for a in audio_assets}

    for aid, g in gens_by_asset.items():
        if aid not in existing and aid in assets_by_id:
            rec = get_media_record(aid)
            if rec:
                asset, fpath, _ = rec
                peaks = compute_waveform_peaks(fpath)
                vname = (g.get("settings") or {}).get("voice_name") or g.get("provider") or "AI TTS"
                item = upsert_voice_library_item(
                    {
                        "asset_id": aid,
                        "title": (g.get("prompt") or f"AI Voice {aid[:6]}")[:72],
                        "source_mode": "ai_tts",
                        "character_id": g.get("character_id"),
                        "duration_sec": asset.duration_sec,
                        "format": asset.format,
                        "waveform_peaks": peaks,
                        "notes": str(vname),
                    }
                )
                existing[aid] = item

    items = list_voice_library_items(character_id=character_id)
    enriched: list[dict[str, Any]] = []
    for item in items:
        asset = assets_by_id.get(item["asset_id"])
        if not asset:
            continue
        char = get_character(item["character_id"]) if item.get("character_id") else None
        enriched.append(
            {
                **item,
                "media_url": asset.media_url,
                "file_size_bytes": asset.file_size_bytes,
                "filename": asset.filename,
                "character_name": char["name"] if char else None,
            }
        )
    return enriched
