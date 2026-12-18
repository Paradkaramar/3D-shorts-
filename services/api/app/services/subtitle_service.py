from __future__ import annotations

import json
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Any, Literal

import httpx

from app.core.config import Settings
from app.models.capabilities import build_model_registry
from app.models.editor import SubtitleCueSpec, SubtitleStyleSpec
from app.services.ffmpeg_renderer import build_srt_content
from app.services.media_storage import (
    get_ffmpeg_executable,
    get_media_record,
)
from app.services.quota_manager import (
    check_local_free_limit,
    is_quota_error,
    mark_provider_quota_exhausted,
    record_successful_provider_call,
)
from app.services.studio_db import update_generation

MAX_GROQ_AUDIO_BYTES = 24 * 1024 * 1024

LANGUAGE_CODE_MAP: dict[str, str | None] = {
    "auto": None,
    "auto detect": None,
    "english": "en",
    "hindi": "hi",
    "marathi": "mr",
    "hinglish": None,
}


def _format_vtt_timestamp(sec: float) -> str:
    ms_total = max(0, int(round(sec * 1000)))
    hrs = ms_total // 3_600_000
    mins = (ms_total % 3_600_000) // 60_000
    secs = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d}.{ms:03d}"


def build_vtt_content(cues: list[SubtitleCueSpec]) -> str:
    lines = ["WEBVTT", ""]
    for idx, cue in enumerate(cues, start=1):
        start_s = _format_vtt_timestamp(cue.start_sec)
        end_s = _format_vtt_timestamp(max(cue.end_sec, cue.start_sec + 0.2))
        lines.append(f"{idx}\n{start_s} --> {end_s}\n{cue.text.strip()}\n")
    return "\n".join(lines)


def build_txt_content(cues: list[SubtitleCueSpec]) -> str:
    return "\n".join(cue.text.strip() for cue in cues if cue.text.strip())


def format_subtitles_document(
    cues: list[SubtitleCueSpec], fmt: Literal["srt", "vtt", "txt"]
) -> tuple[str, str, str]:
    if fmt == "vtt":
        return build_vtt_content(cues), "text/vtt; charset=utf-8", "studio3d_subtitles.vtt"
    if fmt == "txt":
        return build_txt_content(cues), "text/plain; charset=utf-8", "studio3d_transcript.txt"
    return build_srt_content(cues), "application/x-subrip; charset=utf-8", "studio3d_subtitles.srt"


def list_stt_engines_for_client(settings: Settings) -> dict[str, Any]:
    models = [m.model_dump() for m in build_model_registry(settings) if m.category == "subtitle"]
    return {
        "engines": models,
        "supported_source_languages": ["Auto Detect", "English", "Hindi", "Marathi", "Hinglish"],
        "supported_target_languages": ["English", "Hindi", "Marathi", "Hinglish"],
        "available_fonts": ["Nirmala UI", "Mangal", "Arial", "Segoe UI"],
        "llm_translation_available": bool(
            settings.groq_api_key.strip() or settings.google_ai_api_key.strip()
        ),
    }


def _extract_stt_audio(media_path: Path, work_dir: Path) -> Path:
    """Normalize audio or video into lightweight 16kHz mono MP3 suitable for Whisper STT."""
    ffmpeg = get_ffmpeg_executable()
    out_mp3 = work_dir / f"stt_input_{uuid.uuid4().hex[:8]}.mp3"
    proc = subprocess.run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(media_path),
            "-vn",
            "-ar",
            "16000",
            "-ac",
            "1",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "64k",
            str(out_mp3),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    if proc.returncode != 0 or not out_mp3.exists() or out_mp3.stat().st_size < 128:
        raise RuntimeError(
            f"Could not extract audio track for transcription: {(proc.stderr or '')[-400:]}"
        )
    if out_mp3.stat().st_size > MAX_GROQ_AUDIO_BYTES:
        raise RuntimeError(
            "Extracted 16kHz MP3 exceeds Groq's 25 MB upload limit. Please trim the media first."
        )
    return out_mp3


def _segments_to_cues(raw_segments: list[dict[str, Any]], full_text: str) -> list[dict[str, Any]]:
    cues: list[dict[str, Any]] = []
    for idx, seg in enumerate(raw_segments):
        txt = str(seg.get("text") or "").strip()
        if not txt:
            continue
        start_sec = round(max(0.0, float(seg.get("start", 0.0))), 2)
        end_sec = round(max(start_sec + 0.35, float(seg.get("end", start_sec + 1.0))), 2)
        cues.append(
            {
                "id": f"sub-{idx + 1}",
                "start_sec": start_sec,
                "end_sec": end_sec,
                "text": txt,
            }
        )
    if not cues and full_text.strip():
        cues.append(
            {
                "id": "sub-1",
                "start_sec": 0.0,
                "end_sec": 3.0,
                "text": full_text.strip()[:300],
            }
        )
    return cues


def _run_groq_whisper_stt(
    audio_file: Path,
    groq_model_id: str,
    source_language: str,
    settings: Settings,
) -> tuple[list[dict[str, Any]], str, str]:
    provider_label = "Groq Free LLM"
    if not settings.groq_api_key.strip():
        raise ValueError("GROQ_API_KEY is not configured in services/api/.env.")

    allowed, block_reason = check_local_free_limit(provider_label, settings)
    if not allowed:
        raise RuntimeError(block_reason or "Groq Free LLM cooldown active.")

    api_model = "whisper-large-v3" if groq_model_id == "groq-whisper-large-v3" else "whisper-large-v3-turbo"
    lang_norm = source_language.strip().lower()
    lang_code = LANGUAGE_CODE_MAP.get(lang_norm)

    data_fields: dict[str, Any] = {
        "model": api_model,
        "response_format": "verbose_json",
        "timestamp_granularities[]": ["segment"],
        "temperature": "0",
    }
    if lang_code:
        data_fields["language"] = lang_code
    elif lang_norm == "hinglish":
        data_fields["prompt"] = (
            "Transcribe natural mixed Hindi and English (Hinglish) speech clearly."
        )

    try:
        with audio_file.open("rb") as fh, httpx.Client(timeout=120.0) as client:
            resp = client.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {settings.groq_api_key.strip()}"},
                data=data_fields,
                files={"file": (audio_file.name, fh, "audio/mpeg")},
            )
            resp.raise_for_status()
            payload = resp.json()
    except httpx.HTTPStatusError as exc:
        if is_quota_error(exc):
            until = mark_provider_quota_exhausted(
                provider_label,
                f"Groq STT HTTP {exc.response.status_code}: rate limit or quota reached.",
                headers=exc.response.headers,
            )
            raise RuntimeError(f"Groq free quota exhausted (cooldown until {until}).") from exc
        raise RuntimeError(
            f"Groq Whisper STT HTTP {exc.response.status_code}: {exc.response.text[:300]}"
        ) from exc
    except Exception as exc:
        if is_quota_error(exc):
            mark_provider_quota_exhausted(provider_label, str(exc))
        raise

    record_successful_provider_call(provider_label, units_estimated=1, headers=resp.headers)
    detected_lang = str(payload.get("language") or source_language or "auto")
    full_text = str(payload.get("text") or "").strip()
    segments = payload.get("segments") or []
    cues = _segments_to_cues(segments, full_text)
    return cues, detected_lang, full_text


def _run_local_whisper_stt(
    audio_file: Path,
    source_language: str,
) -> tuple[list[dict[str, Any]], str, str]:
    lang_norm = source_language.strip().lower()
    lang_code = LANGUAGE_CODE_MAP.get(lang_norm)

    try:
        from faster_whisper import WhisperModel  # type: ignore[import-not-found]

        model = WhisperModel("small", device="cpu", compute_type="int8")
        segments_iter, info = model.transcribe(
            str(audio_file),
            language=lang_code,
            beam_size=1,
        )
        raw_segments = [
            {"start": s.start, "end": s.end, "text": s.text} for s in segments_iter
        ]
        full_text = " ".join(s["text"].strip() for s in raw_segments if s["text"].strip())
        detected = str(getattr(info, "language", "") or source_language or "auto")
        return _segments_to_cues(raw_segments, full_text), detected, full_text
    except ImportError:
        pass

    try:
        import whisper  # type: ignore[import-not-found]

        model = whisper.load_model("small", device="cpu")
        result = model.transcribe(str(audio_file), language=lang_code)
        raw_segments = result.get("segments") or []
        full_text = str(result.get("text") or "").strip()
        detected = str(result.get("language") or source_language or "auto")
        return _segments_to_cues(raw_segments, full_text), detected, full_text
    except ImportError as exc:
        raise ValueError(
            "Local Whisper fallback is not installed in services/api/.venv. "
            "Use Groq Whisper (free) or install optional `faster-whisper` for offline CPU fallback."
        ) from exc


def execute_stt_generation(gen: dict[str, Any], settings: Settings) -> list[str]:
    extra = dict(gen.get("settings") or {})
    asset_id = str(extra.get("source_asset_id") or "").strip()
    if not asset_id:
        raise ValueError("source_asset_id is required for speech-to-text transcription.")

    rec = get_media_record(asset_id)
    if not rec:
        raise ValueError(f"Source media asset '{asset_id}' not found.")
    asset, media_path, _ = rec
    if asset.media_kind not in ("audio", "video"):
        raise ValueError("Only audio and video files can be transcribed.")
    if not asset.has_audio:
        raise ValueError(f"Media '{asset.filename}' contains no audio track to transcribe.")

    source_language = str(extra.get("source_language") or "Auto Detect")
    model_id = gen["model_id"]

    update_generation(gen["id"], progress_pct=20.0, stage="Extracting 16kHz audio stream")
    with tempfile.TemporaryDirectory(prefix="studio3d_stt_") as tmp_dir:
        stt_audio = _extract_stt_audio(media_path, Path(tmp_dir))

        update_generation(gen["id"], progress_pct=55.0, stage=f"Transcribing via {gen['provider']}")
        if model_id in {"groq-whisper-large-v3-turbo", "groq-whisper-large-v3"}:
            cues, detected_lang, full_text = _run_groq_whisper_stt(
                stt_audio, model_id, source_language, settings
            )
        elif model_id == "local-whisper-fallback":
            cues, detected_lang, full_text = _run_local_whisper_stt(stt_audio, source_language)
        else:
            raise ValueError(f"Unsupported STT engine '{model_id}'.")

    merged_settings = {
        **extra,
        "detected_language": detected_lang,
        "full_text": full_text,
        "cues": cues,
        "subtitle_style": extra.get("subtitle_style")
        or SubtitleStyleSpec().model_dump(),
    }
    update_generation(gen["id"], progress_pct=92.0, stage="Saving timestamped cues", settings=merged_settings)
    return []


def translate_subtitles_with_ai(
    cues: list[SubtitleCueSpec],
    target_language: str,
    settings: Settings,
    llm_provider: Literal["auto", "gemini", "groq"] = "auto",
) -> dict[str, Any]:
    """Translate subtitle cues while strictly keeping original start_sec and end_sec timings."""
    from app.services.ai_providers import _call_gemini_chat, _call_groq_chat

    if not cues:
        raise ValueError("Provide at least one subtitle cue to translate.")

    lang_instruction = (
        "natural conversational Hinglish (mixed Hindi written in Latin letters plus common English words)"
        if target_language.strip().lower() == "hinglish"
        else f"clean, natural {target_language.strip()} (use proper Devanagari script if Hindi or Marathi)"
    )

    items_in = [{"id": c.id, "text": c.text} for c in cues]
    system_msg = (
        "You translate timed video subtitles while preserving cue IDs and natural concise subtitle phrasing. "
        f"Translate every cue into {lang_instruction}. "
        'Return strict JSON ONLY matching: {"cues": [{"id": "...", "text": "..."}]} '
        "with the exact same cue IDs and count."
    )
    user_msg = f"Translate these cues:\n{json.dumps(items_in, ensure_ascii=False)}"

    def _parse_json_cues(raw: str) -> list[dict[str, str]]:
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            lines = cleaned.splitlines()
            cleaned = "\n".join(
                ln for ln in lines if not ln.strip().startswith("```")
            ).strip()
        parsed = json.loads(cleaned)
        arr = parsed.get("cues") if isinstance(parsed, dict) else parsed
        if not isinstance(arr, list):
            raise ValueError("LLM did not return a cue list.")
        return [
            {"id": str(item.get("id", "")), "text": str(item.get("text", "")).strip()}
            for item in arr
        ]

    has_groq = bool(settings.groq_api_key.strip())
    has_gemini = bool(settings.google_ai_api_key.strip())

    def try_groq() -> list[dict[str, str]] | None:
        if not has_groq:
            return None
        raw = _call_groq_chat(
            [{"role": "system", "content": system_msg}, {"role": "user", "content": user_msg}],
            settings,
            temperature=0.2,
            json_mode=True,
            timeout=35.0,
        )
        return _parse_json_cues(raw)

    def try_gemini() -> list[dict[str, str]] | None:
        if not has_gemini:
            return None
        raw = _call_gemini_chat(
            f"{system_msg}\n\n{user_msg}",
            settings,
            json_mode=True,
            timeout=35.0,
        )
        return _parse_json_cues(raw)

    translated_list: list[dict[str, str]] | None = None
    provider_used = ""

    if llm_provider == "groq":
        translated_list = try_groq()
        if translated_list:
            provider_used = "groq_free"
    elif llm_provider == "gemini":
        translated_list = try_gemini()
        if translated_list:
            provider_used = "google_gemini_free"
    else:
        try:
            translated_list = try_gemini()
            if translated_list:
                provider_used = "google_gemini_free"
        except Exception:
            translated_list = None
        if not translated_list:
            try:
                translated_list = try_groq()
                if translated_list:
                    provider_used = "groq_free"
            except Exception:
                translated_list = None

    if not translated_list:
        raise ValueError(
            "Subtitle translation requires GROQ_API_KEY or GOOGLE_AI_API_KEY (free tier) configured in services/api/.env."
        )

    by_id = {item["id"]: item["text"] for item in translated_list if item["id"] and item["text"]}
    out_cues: list[dict[str, Any]] = []
    for idx, orig in enumerate(cues):
        new_text = by_id.get(orig.id)
        if not new_text and idx < len(translated_list) and translated_list[idx]["text"]:
            new_text = translated_list[idx]["text"]
        out_cues.append(
            {
                "id": orig.id,
                "start_sec": orig.start_sec,
                "end_sec": orig.end_sec,
                "text": (new_text or orig.text)[:300],
            }
        )

    return {
        "cues": out_cues,
        "target_language": target_language,
        "provider_used": provider_used,
    }
