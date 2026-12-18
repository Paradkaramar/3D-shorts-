from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from app.core.config import get_settings
from app.models.editor import (
    AspectRatioExport,
    FormatExport,
    RenderJobStatus,
    RenderProjectRequest,
    ResolutionExport,
    SubtitleCueSpec,
    SubtitleStyleSpec,
    TransitionType,
    WatermarkPosition,
)
from app.services.media_storage import (
    EXPORTS_DIR,
    ensure_storage_dirs,
    get_ffmpeg_executable,
    get_media_record,
    register_media_file,
)
from app.services.studio_db import (
    get_render_job_row,
    list_render_job_rows,
    mark_stale_render_jobs_failed,
    upsert_render_job,
)

TRANSITION_MAP: dict[TransitionType, str] = {
    "cut": "cut",
    "fade": "fadeblack",
    "cross_dissolve": "fade",
    "zoom": "zoomin",
    "slide": "slideleft",
    "blur": "hblur",
    "wipe": "wipeleft",
}

RESOLUTION_TABLE: dict[AspectRatioExport, dict[ResolutionExport, tuple[int, int]]] = {
    "16:9": {"720p": (1280, 720), "1080p": (1920, 1080), "4K": (3840, 2160)},
    "9:16": {"720p": (720, 1280), "1080p": (1080, 1920), "4K": (2160, 3840)},
    "1:1": {"720p": (720, 720), "1080p": (1080, 1080), "4K": (2160, 2160)},
    "4:3": {"720p": (960, 720), "1080p": (1440, 1080), "4K": (2880, 2160)},
}

_JOBS_LOCK = threading.Lock()
_JOBS: dict[str, dict] = {}
_SEMAPHORE_LOCK = threading.Lock()
_RENDER_SEMAPHORE: threading.BoundedSemaphore | None = None


def _get_render_semaphore() -> threading.BoundedSemaphore:
    global _RENDER_SEMAPHORE
    with _SEMAPHORE_LOCK:
        if _RENDER_SEMAPHORE is None:
            limit = max(1, int(get_settings().max_concurrent_renders))
            _RENDER_SEMAPHORE = threading.BoundedSemaphore(limit)
        return _RENDER_SEMAPHORE


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_slug(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (name or "Studio3D_Edit").strip()).strip("_")
    return cleaned[:64] or "Studio3D_Edit"


def _escape_ffmpeg_text(text: str) -> str:
    cleaned = re.sub(r"[\x00-\x1f\x7f]", " ", text or "")
    return (
        cleaned.replace("\\", "\\\\")
        .replace(":", "\\:")
        .replace("'", "\\'")
        .replace("%", "\\%")
        .replace(",", "\\,")
        .replace(";", "\\;")
        .replace("[", "\\[")
        .replace("]", "\\]")
    )


def _escape_ffmpeg_path(path: Path) -> str:
    posix = path.resolve().as_posix()
    return posix.replace(":", "\\:")


def _find_system_font() -> Path | None:
    candidates = [
        Path("C:/Windows/Fonts/segoeui.ttf"),
        Path("C:/Windows/Fonts/arial.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path("/System/Library/Fonts/Helvetica.ttc"),
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


def _atempo_chain(speed: float) -> str:
    if abs(speed - 1.0) < 0.001:
        return ""
    parts: list[str] = []
    remaining = speed
    while remaining > 2.0:
        parts.append("atempo=2.0")
        remaining /= 2.0
    while remaining < 0.5:
        parts.append("atempo=0.5")
        remaining /= 0.5
    parts.append(f"atempo={remaining:.4f}")
    return ",".join(parts) + ","


def _format_srt_timestamp(sec: float) -> str:
    ms_total = max(0, int(round(sec * 1000)))
    hrs = ms_total // 3_600_000
    mins = (ms_total % 3_600_000) // 60_000
    secs = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def build_srt_content(cues: list[SubtitleCueSpec]) -> str:
    lines: list[str] = []
    for idx, cue in enumerate(cues, start=1):
        start_s = _format_srt_timestamp(cue.start_sec)
        end_s = _format_srt_timestamp(max(cue.end_sec, cue.start_sec + 0.2))
        lines.append(f"{idx}\n{start_s} --> {end_s}\n{cue.text.strip()}\n")
    return "\n".join(lines)


def _watermark_xy(pos: WatermarkPosition, margin: int = 24) -> tuple[str, str]:
    if pos == "top-left":
        return str(margin), str(margin)
    if pos == "top-right":
        return f"W-w-{margin}", str(margin)
    if pos == "bottom-left":
        return str(margin), f"H-h-{margin}"
    if pos == "center":
        return "(W-w)/2", "(H-h)/2"
    return f"W-w-{margin}", f"H-h-{margin}"


def _hex_to_ass_bgr(hex_color: str) -> str:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        return "&H00FFFFFF"
    rr, gg, bb = cleaned[0:2], cleaned[2:4], cleaned[4:6]
    return f"&H00{bb.upper()}{gg.upper()}{rr.upper()}"


def _build_ass_force_style(style: SubtitleStyleSpec) -> str:
    alignment = 2 if style.position == "bottom" else 5 if style.position == "middle" else 8
    margin_v = 24 if style.position in ("bottom", "top") else 10
    prim = _hex_to_ass_bgr(style.primary_color)
    outl = _hex_to_ass_bgr(style.outline_color)
    return (
        f"FontName={style.font_name},"
        f"FontSize={style.font_size},"
        f"PrimaryColour={prim},"
        f"OutlineColour={outl},"
        f"BorderStyle=1,Outline=2,Shadow=1,"
        f"Alignment={alignment},MarginV={margin_v}"
    )


def _drawtext_xy(pos: WatermarkPosition, margin: int = 28) -> tuple[str, str]:
    if pos == "top-left":
        return str(margin), str(margin)
    if pos == "top-right":
        return f"w-tw-{margin}", str(margin)
    if pos == "bottom-left":
        return str(margin), f"h-th-{margin}"
    if pos == "center":
        return "(w-tw)/2", "(h-th)/2"
    return f"w-tw-{margin}", f"h-th-{margin}"


def compute_total_timeline_duration(request: RenderProjectRequest) -> float:
    if not request.clips:
        return 0.0
    durations: list[float] = []
    for c in request.clips:
        raw_dur = max(0.1, c.trim_end_sec - c.trim_start_sec)
        durations.append(raw_dur / c.speed)

    total = durations[0]
    for i in range(1, len(request.clips)):
        prev_clip = request.clips[i - 1]
        d_prev = durations[i - 1]
        d_curr = durations[i]
        trans = prev_clip.transition_after
        if trans.type == "cut" or trans.duration_sec <= 0.01:
            total += d_curr
        else:
            td = min(trans.duration_sec, d_prev * 0.45, d_curr * 0.45)
            total += d_curr - (td if td >= 0.05 else 0.0)
    return round(max(0.1, total), 3)


def validate_render_resources(request: RenderProjectRequest) -> float:
    """Enforce resource-based timeline limits (no arbitrary clip-count limit)."""
    settings = get_settings()
    est_dur = compute_total_timeline_duration(request)
    if est_dur > settings.max_timeline_duration_sec:
        raise ValueError(
            f"Total timeline duration ({est_dur:.1f}s) exceeds resource limit ({settings.max_timeline_duration_sec:.0f}s)."
        )
    target_w, target_h = RESOLUTION_TABLE[request.export_settings.aspect_ratio][
        request.export_settings.resolution
    ]
    pixel_seconds = target_w * target_h * est_dur
    if pixel_seconds > settings.max_render_pixel_seconds:
        raise ValueError(
            f"Render pixel budget exceeded ({target_w}x{target_h} for {est_dur:.1f}s). "
            "Lower export resolution or split into shorter exports."
        )
    return est_dur


def build_ffmpeg_command(
    request: RenderProjectRequest,
    output_path: Path,
    work_dir: Path,
) -> tuple[list[str], float]:
    """Build a complete, normalized FFmpeg command for multi-video merge, audio mix, overlays & export."""
    validate_render_resources(request)
    ffmpeg = get_ffmpeg_executable()
    target_w, target_h = RESOLUTION_TABLE[request.export_settings.aspect_ratio][
        request.export_settings.resolution
    ]
    fps = request.export_settings.fps

    inputs: list[str] = []
    filter_parts: list[str] = []
    clip_durations: list[float] = []

    # 1. Register & normalize all video clips (no clip-count limit)
    for i, clip in enumerate(request.clips):
        rec = get_media_record(clip.asset_id)
        if not rec:
            raise ValueError(f"Video asset '{clip.asset_id}' not found.")
        asset, file_path, _ = rec
        inputs.extend(["-i", str(file_path)])

        trim_end = min(clip.trim_end_sec, asset.duration_sec) if asset.duration_sec > 0 else clip.trim_end_sec
        trim_start = min(clip.trim_start_sec, max(0.0, trim_end - 0.1))
        raw_dur = max(0.1, trim_end - trim_start)
        eff_dur = raw_dur / clip.speed
        clip_durations.append(eff_dur)

        v_filters: list[str] = [
            f"trim=start={trim_start:.4f}:end={trim_end:.4f}",
            "setpts=PTS-STARTPTS",
        ]
        # Crop if non-default
        if (
            clip.crop.x > 0.001
            or clip.crop.y > 0.001
            or clip.crop.width < 0.999
            or clip.crop.height < 0.999
        ):
            cw = max(0.05, min(1.0 - clip.crop.x, clip.crop.width))
            ch = max(0.05, min(1.0 - clip.crop.y, clip.crop.height))
            v_filters.append(f"crop=iw*{cw:.4f}:ih*{ch:.4f}:iw*{clip.crop.x:.4f}:ih*{clip.crop.y:.4f}")

        if abs(clip.speed - 1.0) >= 0.001:
            v_filters.append(f"setpts=PTS/{clip.speed:.4f}")

        v_filters.append(
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

        # Color correction
        c = clip.color
        if (
            abs(c.brightness) > 0.001
            or abs(c.contrast - 1.0) > 0.001
            or abs(c.saturation - 1.0) > 0.001
            or abs(c.gamma - 1.0) > 0.001
        ):
            v_filters.append(
                f"eq=brightness={c.brightness:.3f}:contrast={c.contrast:.3f}:saturation={c.saturation:.3f}:gamma={c.gamma:.3f}"
            )

        v_filters.append(f"fps={fps}")
        v_filters.append("format=yuv420p")
        v_filters.append("settb=AVTB")
        filter_parts.append(f"[{i}:v]{','.join(v_filters)}[cv{i}]")

        # Audio normalization (exact whole_dur pad+trim ensures xfade/acrossfade never drifts)
        fade_parts: list[str] = []
        if clip.fade_in_sec > 0.01:
            fade_parts.append(f"afade=t=in:st=0:d={min(clip.fade_in_sec, eff_dur * 0.45):.3f}")
        if clip.fade_out_sec > 0.01:
            d_out = min(clip.fade_out_sec, eff_dur * 0.45)
            st_out = max(0.0, eff_dur - d_out)
            fade_parts.append(f"afade=t=out:st={st_out:.3f}:d={d_out:.3f}")
        fade_str = ("," + ",".join(fade_parts)) if fade_parts else ""

        if asset.has_audio and not clip.muted:
            atempo_str = _atempo_chain(clip.speed)
            filter_parts.append(
                f"[{i}:a]atrim=start={trim_start:.4f}:end={trim_end:.4f},asetpts=PTS-STARTPTS,"
                f"{atempo_str}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                f"volume={clip.volume:.3f}{fade_str},apad=whole_dur={eff_dur:.4f},"
                f"atrim=duration={eff_dur:.4f},asetpts=PTS-STARTPTS[ca{i}]"
            )
        else:
            filter_parts.append(
                f"anullsrc=channel_layout=stereo:sample_rate=48000,"
                f"atrim=duration={eff_dur:.4f},asetpts=PTS-STARTPTS[ca{i}]"
            )

    # 2. Chain clips with Cut or xfade/acrossfade Transitions
    curr_v = "cv0"
    curr_a = "ca0"
    curr_dur = clip_durations[0]

    for i in range(1, len(request.clips)):
        prev_trans = request.clips[i - 1].transition_after
        d_next = clip_durations[i]
        xf_name = TRANSITION_MAP.get(prev_trans.type, "cut")
        td = min(prev_trans.duration_sec, curr_dur * 0.45, d_next * 0.45)

        out_v = f"mv{i}"
        out_a = f"ma{i}"
        if xf_name == "cut" or td < 0.05:
            filter_parts.append(f"[{curr_v}][{curr_a}][cv{i}][ca{i}]concat=n=2:v=1:a=1[{out_v}][{out_a}]")
            curr_dur += d_next
        else:
            offset = max(0.0, curr_dur - td)
            filter_parts.append(
                f"[{curr_v}][cv{i}]xfade=transition={xf_name}:duration={td:.4f}:offset={offset:.4f}[{out_v}]"
            )
            filter_parts.append(f"[{curr_a}][ca{i}]acrossfade=d={td:.4f}[{out_a}]")
            curr_dur = curr_dur + d_next - td

        curr_v = out_v
        curr_a = out_a

    next_input_idx = len(request.clips)

    # 3. Mix additional Audio Tracks (Music, Voiceover, SFX)
    extra_audio_labels: list[str] = []
    for j, track in enumerate(request.audio_tracks):
        if track.muted or track.volume <= 0.001:
            continue
        rec = get_media_record(track.asset_id)
        if not rec:
            continue
        asset, file_path, _ = rec
        if not asset.has_audio and asset.media_kind != "audio":
            continue
        inputs.extend(["-i", str(file_path)])
        in_idx = next_input_idx
        next_input_idx += 1

        ts = max(0.0, track.trim_start_sec)
        te = min(track.trim_end_sec, asset.duration_sec) if asset.duration_sec > 0 else track.trim_end_sec
        tdur = max(0.1, te - ts)
        afades: list[str] = []
        if track.fade_in_sec > 0.01:
            afades.append(f"afade=t=in:st=0:d={min(track.fade_in_sec, tdur * 0.45):.3f}")
        if track.fade_out_sec > 0.01:
            do = min(track.fade_out_sec, tdur * 0.45)
            afades.append(f"afade=t=out:st={max(0.0, tdur - do):.3f}:d={do:.3f}")
        delay_ms = int(round(track.start_offset_sec * 1000))
        delay_part = f",adelay={delay_ms}|{delay_ms}" if delay_ms > 0 else ""
        fade_part = ("," + ",".join(afades)) if afades else ""

        lbl = f"ea{j}"
        filter_parts.append(
            f"[{in_idx}:a]atrim=start={ts:.4f}:end={te:.4f},asetpts=PTS-STARTPTS,"
            f"aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
            f"volume={track.volume:.3f}{fade_part}{delay_part}[{lbl}]"
        )
        extra_audio_labels.append(lbl)

    if extra_audio_labels:
        mix_inputs = f"[{curr_a}]" + "".join(f"[{l}]" for l in extra_audio_labels)
        filter_parts.append(
            f"{mix_inputs}amix=inputs={1 + len(extra_audio_labels)}:duration=first:dropout_transition=0:normalize=0[final_a]"
        )
        curr_a = "final_a"

    # 4. Text Overlays
    font_path = _find_system_font()
    font_opt = f":fontfile='{_escape_ffmpeg_path(font_path)}'" if font_path else ""

    for k, overlay in enumerate(request.text_overlays):
        esc_text = _escape_ffmpeg_text(overlay.text)
        x_expr = f"(w*{overlay.x_pct / 100.0:.3f}-tw/2)"
        y_expr = f"(h*{overlay.y_pct / 100.0:.3f}-th/2)"
        out_lbl = f"tv{k}"
        filter_parts.append(
            f"[{curr_v}]drawtext=text='{esc_text}'{font_opt}:fontsize={overlay.font_size}:"
            f"fontcolor={overlay.color}@{overlay.opacity:.2f}:box=1:boxcolor={overlay.bg_color}@0.45:"
            f"boxborderw=10:x={x_expr}:y={y_expr}:"
            f"enable='between(t,{overlay.start_sec:.3f},{overlay.end_sec:.3f})'[{out_lbl}]"
        )
        curr_v = out_lbl

    # 5. Burn-in Subtitles (.srt with custom Devanagari/Latin ASS styling)
    if request.export_settings.include_subtitles and request.subtitles:
        srt_file = work_dir / "subtitles.srt"
        srt_file.write_text(build_srt_content(request.subtitles), encoding="utf-8")
        esc_srt = _escape_ffmpeg_path(srt_file)
        win_fonts = Path("C:/Windows/Fonts")
        fonts_opt = (
            f":fontsdir='{_escape_ffmpeg_path(win_fonts)}'" if win_fonts.exists() else ""
        )
        force_style = _build_ass_force_style(request.subtitle_style)
        filter_parts.append(
            f"[{curr_v}]subtitles='{esc_srt}'{fonts_opt}:force_style='{force_style}'[sub_v]"
        )
        curr_v = "sub_v"

    # 6. Watermark (text or image)
    wm = request.watermark
    if wm.enabled:
        if wm.mode == "image" and wm.asset_id:
            rec = get_media_record(wm.asset_id)
            if rec:
                _, wm_path, _ = rec
                inputs.extend(["-i", str(wm_path)])
                wm_idx = next_input_idx
                next_input_idx += 1
                wm_w = max(32, int(target_w * wm.scale))
                ox, oy = _watermark_xy(wm.position)
                filter_parts.append(
                    f"[{wm_idx}:v]scale={wm_w}:-1,format=rgba,colorchannelmixer=aa={wm.opacity:.2f}[wm_scaled]"
                )
                filter_parts.append(f"[{curr_v}][wm_scaled]overlay={ox}:{oy}[wm_v]")
                curr_v = "wm_v"
        elif wm.text.strip():
            esc_wm = _escape_ffmpeg_text(wm.text.strip())
            dx, dy = _drawtext_xy(wm.position)
            filter_parts.append(
                f"[{curr_v}]drawtext=text='{esc_wm}'{font_opt}:fontsize=24:"
                f"fontcolor=white@{wm.opacity:.2f}:shadowcolor=black@0.6:shadowx=2:shadowy=2:"
                f"x={dx}:y={dy}[wm_v]"
            )
            curr_v = "wm_v"

    # Ensure final pixel format
    filter_parts.append(f"[{curr_v}]format=yuv420p[out_v]")

    # 7. Codec selection per export format
    fmt: FormatExport = request.export_settings.format
    if fmt == "webm":
        codec_args = ["-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-deadline", "realtime", "-cpu-used", "4", "-c:a", "libopus", "-b:a", "128k"]
    elif fmt == "mov":
        codec_args = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k"]
    else:
        codec_args = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "192k"]

    cmd = [
        ffmpeg,
        "-y",
        "-hide_banner",
        *inputs,
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        "[out_v]",
        "-map",
        f"[{curr_a}]",
        *codec_args,
        "-progress",
        "pipe:1",
        "-nostats",
        str(output_path),
    ]
    return cmd, curr_dur


def _update_job(job_id: str, persist: bool = True, **updates) -> None:
    snapshot_status: dict | None = None
    snapshot_req: dict | None = None
    with _JOBS_LOCK:
        if job_id in _JOBS:
            _JOBS[job_id]["status_obj"].update(updates)
            _JOBS[job_id]["status_obj"]["updated_at"] = _now_iso()
            snapshot_status = dict(_JOBS[job_id]["status_obj"])
            snapshot_req = dict(_JOBS[job_id]["request"])
    if persist and snapshot_status and snapshot_req:
        upsert_render_job(snapshot_status, snapshot_req)


def _terminate_proc(proc: subprocess.Popen[str] | None) -> None:
    if not proc or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=2.5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=2.0)
    except OSError:
        pass


def _run_render_worker(job_id: str, request: RenderProjectRequest) -> None:
    ensure_storage_dirs()
    fmt = request.export_settings.format
    out_filename = f"{job_id}.{fmt}"
    out_path = EXPORTS_DIR / out_filename
    sem = _get_render_semaphore()
    acquired = False

    try:
        # Wait for concurrent render slot without losing cancellation responsiveness
        while not acquired:
            with _JOBS_LOCK:
                if _JOBS.get(job_id, {}).get("cancelled", False):
                    _update_job(job_id, status="cancelled", current_stage="Cancelled by user")
                    return
            acquired = sem.acquire(timeout=0.35)

        with tempfile.TemporaryDirectory(prefix=f"studio3d_{job_id}_") as tmp:
            work_dir = Path(tmp)
            _update_job(
                job_id,
                status="running",
                progress_pct=2.0,
                current_stage="Building FFmpeg filtergraph",
            )
            cmd, expected_dur = build_ffmpeg_command(request, out_path, work_dir)
            with _JOBS_LOCK:
                if _JOBS.get(job_id, {}).get("cancelled", False):
                    _update_job(job_id, status="cancelled", current_stage="Cancelled by user")
                    return
            _update_job(
                job_id,
                total_duration_sec=round(expected_dur, 3),
                current_stage="Encoding video & audio",
            )

            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            with _JOBS_LOCK:
                if job_id in _JOBS:
                    _JOBS[job_id]["proc"] = proc
                    if _JOBS[job_id].get("cancelled", False):
                        _terminate_proc(proc)

            stderr_chunks: list[str] = []
            total_us = max(1, int(expected_dur * 1_000_000))

            def _drain_stderr() -> None:
                if proc.stderr:
                    stderr_chunks.append(proc.stderr.read())

            def _drain_stdout() -> None:
                if not proc.stdout:
                    return
                last_persist_pct = 0.0
                for raw_line in proc.stdout:
                    line = raw_line.strip()
                    if line.startswith("out_time_us="):
                        try:
                            out_us = int(line.split("=", 1)[1])
                            pct = round(min(98.5, max(3.0, (out_us / total_us) * 100.0)), 1)
                            should_persist = pct - last_persist_pct >= 15.0
                            if should_persist:
                                last_persist_pct = pct
                            _update_job(job_id, persist=should_persist, progress_pct=pct)
                        except ValueError:
                            pass
                    elif line == "progress=end":
                        _update_job(
                            job_id,
                            persist=False,
                            progress_pct=99.0,
                            current_stage="Finalizing container",
                        )

            stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
            stdout_thread = threading.Thread(target=_drain_stdout, daemon=True)
            stderr_thread.start()
            stdout_thread.start()

            timeout_sec = max(1, int(get_settings().render_timeout_sec))
            deadline = time.monotonic() + timeout_sec
            timed_out = False

            while proc.poll() is None:
                with _JOBS_LOCK:
                    cancelled = _JOBS.get(job_id, {}).get("cancelled", False)
                if cancelled:
                    _terminate_proc(proc)
                    break
                if time.monotonic() >= deadline:
                    timed_out = True
                    _terminate_proc(proc)
                    break
                time.sleep(0.2)

            stdout_thread.join(timeout=3)
            stderr_thread.join(timeout=3)
            stderr_out = "".join(stderr_chunks)
            ret = proc.wait()

            with _JOBS_LOCK:
                cancelled = _JOBS.get(job_id, {}).get("cancelled", False)
                if job_id in _JOBS:
                    _JOBS[job_id]["proc"] = None

            if cancelled:
                out_path.unlink(missing_ok=True)
                _update_job(job_id, status="cancelled", current_stage="Cancelled by user")
                return

            if timed_out:
                out_path.unlink(missing_ok=True)
                _update_job(
                    job_id,
                    status="failed",
                    current_stage="Render timed out",
                    error=f"Render timed out after {timeout_sec}s limit.",
                )
                return

            if ret != 0 or not out_path.exists():
                out_path.unlink(missing_ok=True)
                err_tail = "\n".join(stderr_out.strip().splitlines()[-8:]) or f"FFmpeg exited with code {ret}"
                _update_job(job_id, status="failed", current_stage="Render failed", error=err_tail)
                return

            slug = _safe_slug(request.project_name)
            asset = register_media_file(
                file_path=out_path,
                original_filename=f"{slug}_{job_id}.{fmt}",
                media_kind="video",
                source_type="export",
                project_name=request.project_name,
            )
            _update_job(
                job_id,
                status="completed",
                progress_pct=100.0,
                current_stage="Completed",
                output_url=f"/api/v1/editor/render/{job_id}/download",
                output_asset_id=asset.id,
                output_size_bytes=asset.file_size_bytes,
            )
    except Exception as exc:  # noqa: BLE001
        out_path.unlink(missing_ok=True)
        _update_job(job_id, status="failed", current_stage="Render error", error=str(exc))
    finally:
        if acquired:
            sem.release()
        with _JOBS_LOCK:
            ev = _JOBS.get(job_id, {}).get("done_event")
        if ev:
            ev.set()


def submit_render_job(request: RenderProjectRequest) -> RenderJobStatus:
    est_dur = validate_render_resources(request)
    job_id = f"rnd_{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    status_obj = RenderJobStatus(
        job_id=job_id,
        project_name=request.project_name,
        status="queued",
        progress_pct=0.0,
        current_stage="Queued",
        total_duration_sec=est_dur,
        export_format=request.export_settings.format,
        created_at=now,
        updated_at=now,
    )
    status_dict = status_obj.model_dump()
    req_dict = request.model_dump()
    with _JOBS_LOCK:
        _JOBS[job_id] = {
            "status_obj": status_dict,
            "request": req_dict,
            "proc": None,
            "cancelled": False,
            "done_event": threading.Event(),
        }
    upsert_render_job(status_dict, req_dict)
    t = threading.Thread(target=_run_render_worker, args=(job_id, request), daemon=True)
    t.start()
    return status_obj


def get_render_job(job_id: str) -> RenderJobStatus | None:
    with _JOBS_LOCK:
        entry = _JOBS.get(job_id)
        if entry:
            return RenderJobStatus(**entry["status_obj"])
    row = get_render_job_row(job_id)
    if row:
        return RenderJobStatus(**row["status_obj"])
    return None


def list_render_jobs() -> list[RenderJobStatus]:
    merged: dict[str, RenderJobStatus] = {}
    for row in list_render_job_rows():
        st = RenderJobStatus(**row["status_obj"])
        merged[st.job_id] = st
    with _JOBS_LOCK:
        for e in _JOBS.values():
            st = RenderJobStatus(**e["status_obj"])
            merged[st.job_id] = st
    jobs = list(merged.values())
    jobs.sort(key=lambda j: j.created_at, reverse=True)
    return jobs


def cancel_render_job(job_id: str) -> RenderJobStatus | None:
    proc = None
    done_ev = None
    snapshot_dict: dict | None = None
    snapshot_req: dict | None = None
    with _JOBS_LOCK:
        entry = _JOBS.get(job_id)
        if not entry:
            return None
        entry["cancelled"] = True
        proc = entry.get("proc")
        done_ev = entry.get("done_event")
        if entry["status_obj"]["status"] in ("queued", "running"):
            entry["status_obj"]["status"] = "cancelled"
            entry["status_obj"]["current_stage"] = "Cancelled by user"
            entry["status_obj"]["updated_at"] = _now_iso()
        snapshot_dict = dict(entry["status_obj"])
        snapshot_req = dict(entry["request"])
        status_snapshot = RenderJobStatus(**snapshot_dict)
    if snapshot_dict and snapshot_req:
        upsert_render_job(snapshot_dict, snapshot_req)
    _terminate_proc(proc)
    if done_ev:
        done_ev.wait(timeout=4)
    return status_snapshot


def retry_render_job(job_id: str) -> RenderJobStatus | None:
    req_dict: dict | None = None
    with _JOBS_LOCK:
        entry = _JOBS.get(job_id)
        if entry:
            req_dict = entry["request"]
    if req_dict is None:
        row = get_render_job_row(job_id)
        if row:
            req_dict = row["request"]
    if req_dict is None:
        return None
    req = RenderProjectRequest(**req_dict)
    return submit_render_job(req)


def get_render_output_path(job_id: str) -> tuple[Path, str] | None:
    st = get_render_job(job_id)
    if not st or st.status != "completed":
        return None
    out_path = (EXPORTS_DIR / f"{job_id}.{st.export_format}").resolve()
    if EXPORTS_DIR.resolve() not in out_path.parents or not out_path.exists():
        return None
    safe_name = f"{_safe_slug(st.project_name)}_{job_id}.{st.export_format}"
    return out_path, safe_name


def reconcile_interrupted_renders() -> None:
    mark_stale_render_jobs_failed()
