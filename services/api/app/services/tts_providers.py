from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
import uuid
import zipfile
from pathlib import Path
from typing import Any, Literal

import httpx

from app.core.config import Settings
from app.services.media_storage import (
    BASE_STORAGE_DIR,
    UPLOADS_DIR,
    ensure_storage_dirs,
    get_ffmpeg_executable,
    get_media_record,
    register_media_file,
)
from app.services.quota_manager import (
    check_local_free_limit,
    estimate_cloudflare_neurons,
    is_quota_error,
    mark_provider_quota_exhausted,
    record_successful_provider_call,
)
from app.services.studio_db import update_generation

PIPER_TOOLS_DIR = BASE_STORAGE_DIR / "tools" / "piper"
PIPER_VOICES_DIR = BASE_STORAGE_DIR / "tts_voices"
PIPER_WINDOWS_ZIP_URL = (
    "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip"
)
PIPER_HF_BASE_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main"

_ASSET_DOWNLOAD_LOCK = threading.Lock()

VOICE_CATALOG: list[dict[str, Any]] = [
    {
        "id": "piper-en-ljspeech",
        "model_id": "local-piper-tts",
        "name": "Piper LJSpeech (Warm Female)",
        "language": "English",
        "supports_hinglish": False,
        "gender": "Female",
        "provider": "Local Piper (MIT)",
        "license_label": "Public Domain (Commercial OK)",
        "commercial_ok": True,
        "hf_onnx_path": "en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx",
        "speaker_id": None,
        "sample_rate": 22050,
        "notes": "Natural clear English narration running 100% locally on CPU (0 GPU VRAM).",
    },
    {
        "id": "piper-en-libritts-m",
        "model_id": "local-piper-tts",
        "name": "Piper LibriTTS Male (Speaker #2)",
        "language": "English",
        "supports_hinglish": False,
        "gender": "Male",
        "provider": "Local Piper (MIT)",
        "license_label": "CC BY 4.0 (Commercial OK)",
        "commercial_ok": True,
        "hf_onnx_path": "en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx",
        "speaker_id": 2,
        "sample_rate": 22050,
        "notes": "Balanced male English studio voice running locally on CPU.",
    },
    {
        "id": "piper-mr-female",
        "model_id": "local-piper-tts",
        "name": "Piper Marathi Female (Speaker #0)",
        "language": "Marathi",
        "supports_hinglish": False,
        "gender": "Female",
        "provider": "Local Piper (MIT)",
        "license_label": "CC BY-SA 4.0 (Commercial OK)",
        "commercial_ok": True,
        "hf_onnx_path": "mr/mr_IN/google/medium/mr_IN-google-medium.onnx",
        "speaker_id": 0,
        "sample_rate": 22050,
        "notes": "Clear Marathi neural voice (Devanagari input recommended).",
    },
    {
        "id": "piper-mr-male",
        "model_id": "local-piper-tts",
        "name": "Piper Marathi Male (Speaker #3)",
        "language": "Marathi",
        "supports_hinglish": False,
        "gender": "Male",
        "provider": "Local Piper (MIT)",
        "license_label": "CC BY-SA 4.0 (Commercial OK)",
        "commercial_ok": True,
        "hf_onnx_path": "mr/mr_IN/google/medium/mr_IN-google-medium.onnx",
        "speaker_id": 3,
        "sample_rate": 22050,
        "notes": "Natural male Marathi neural voice (Devanagari input recommended).",
    },
    {
        "id": "piper-hi-priyamvada",
        "model_id": "local-piper-tts",
        "name": "Piper Priyamvada (Hindi / Hinglish)",
        "language": "Hindi",
        "supports_hinglish": True,
        "gender": "Female",
        "provider": "Local Piper (MIT)",
        "license_label": "CC BY-NC-SA 4.0 (Non-Commercial)",
        "commercial_ok": False,
        "hf_onnx_path": "hi/hi_IN/priyamvada/medium/hi_IN-priyamvada-medium.onnx",
        "speaker_id": None,
        "sample_rate": 22050,
        "notes": "Female Hindi neural voice; supports Devanagari & Hinglish. Non-commercial license.",
    },
    {
        "id": "piper-hi-pratham",
        "model_id": "local-piper-tts",
        "name": "Piper Pratham (Hindi / Hinglish)",
        "language": "Hindi",
        "supports_hinglish": True,
        "gender": "Male",
        "provider": "Local Piper (MIT)",
        "license_label": "CC BY-NC-SA 4.0 (Non-Commercial)",
        "commercial_ok": False,
        "hf_onnx_path": "hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx",
        "speaker_id": None,
        "sample_rate": 22050,
        "notes": "Male Hindi neural voice; supports Devanagari & Hinglish. Non-commercial license.",
    },
    {
        "id": "cf-aura2-luna",
        "model_id": "cloudflare-aura-tts",
        "name": "Cloudflare Aura-2 Luna",
        "language": "English",
        "supports_hinglish": False,
        "gender": "Female",
        "provider": "Cloudflare Workers AI",
        "license_label": "Free Daily Neurons Quota (Commercial OK per CF ToS)",
        "commercial_ok": True,
        "cf_speaker": "luna",
        "sample_rate": 24000,
        "notes": "Expressive Deepgram Aura-2 English voice via Cloudflare free daily Neurons.",
    },
    {
        "id": "cf-aura2-apollo",
        "model_id": "cloudflare-aura-tts",
        "name": "Cloudflare Aura-2 Apollo",
        "language": "English",
        "supports_hinglish": False,
        "gender": "Male",
        "provider": "Cloudflare Workers AI",
        "license_label": "Free Daily Neurons Quota (Commercial OK per CF ToS)",
        "commercial_ok": True,
        "cf_speaker": "apollo",
        "sample_rate": 24000,
        "notes": "Crisp male Deepgram Aura-2 voice via Cloudflare free daily Neurons.",
    },
    {
        "id": "cf-aura2-athena",
        "model_id": "cloudflare-aura-tts",
        "name": "Cloudflare Aura-2 Athena",
        "language": "English",
        "supports_hinglish": False,
        "gender": "Female",
        "provider": "Cloudflare Workers AI",
        "license_label": "Free Daily Neurons Quota (Commercial OK per CF ToS)",
        "commercial_ok": True,
        "cf_speaker": "athena",
        "sample_rate": 24000,
        "notes": "Warm narrative Deepgram Aura-2 voice via Cloudflare free daily Neurons.",
    },
]

VOICE_BY_ID: dict[str, dict[str, Any]] = {v["id"]: v for v in VOICE_CATALOG}


def list_voices_for_client(settings: Settings) -> list[dict[str, Any]]:
    has_cf = bool(settings.cloudflare_account_id.strip() and settings.cloudflare_api_token.strip())
    piper_exe = _find_piper_executable()
    items: list[dict[str, Any]] = []
    for v in VOICE_CATALOG:
        is_piper = v["model_id"] == "local-piper-tts"
        configured = True if is_piper else has_cf
        cached = False
        if is_piper:
            model_name = Path(v["hf_onnx_path"]).name
            cached = (PIPER_VOICES_DIR / model_name).exists() and piper_exe is not None
        items.append(
            {
                "id": v["id"],
                "model_id": v["model_id"],
                "name": v["name"],
                "language": v["language"],
                "supports_hinglish": v["supports_hinglish"],
                "gender": v["gender"],
                "provider": v["provider"],
                "license_label": v["license_label"],
                "commercial_ok": v["commercial_ok"],
                "configured": configured,
                "cached_locally": cached,
                "notes": v["notes"],
            }
        )
    return items


def _find_piper_executable() -> Path | None:
    exe_name = "piper.exe" if os.name == "nt" else "piper"
    direct = PIPER_TOOLS_DIR / exe_name
    if direct.exists():
        return direct
    nested = PIPER_TOOLS_DIR / "piper" / exe_name
    if nested.exists():
        return nested
    system_piper = shutil.which(exe_name)
    if system_piper:
        return Path(system_piper)
    return None


def _download_file(url: str, dest: Path, timeout: float = 120.0) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        with client.stream("GET", url) as resp:
            resp.raise_for_status()
            with tmp.open("wb") as f:
                for chunk in resp.iter_bytes(chunk_size=1024 * 128):
                    if chunk:
                        f.write(chunk)
    tmp.replace(dest)


def _ensure_piper_binary() -> Path:
    existing = _find_piper_executable()
    if existing:
        return existing
    if os.name != "nt":
        raise RuntimeError(
            "Piper binary not found in PATH or storage/tools/piper/. Please install rhasspy/piper."
        )
    with _ASSET_DOWNLOAD_LOCK:
        existing = _find_piper_executable()
        if existing:
            return existing
        PIPER_TOOLS_DIR.mkdir(parents=True, exist_ok=True)
        zip_path = PIPER_TOOLS_DIR / "piper_windows_amd64.zip"
        _download_file(PIPER_WINDOWS_ZIP_URL, zip_path, timeout=180.0)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(PIPER_TOOLS_DIR)
        zip_path.unlink(missing_ok=True)
        resolved = _find_piper_executable()
        if not resolved:
            raise RuntimeError("Downloaded Piper archive did not contain piper.exe.")
        return resolved


def _sanitize_piper_config_for_binary(cfg_dest: Path) -> Path:
    """Filter multi-codepoint diphthong keys so Piper 2023.11.14-2 binary loads mr_IN safely."""
    try:
        raw_text = cfg_dest.read_text(encoding="utf-8")
        data = json.loads(raw_text)
    except Exception:
        return cfg_dest
    pm = data.get("phoneme_id_map")
    if not isinstance(pm, dict):
        return cfg_dest
    if not any(len(k) > 1 for k in pm):
        return cfg_dest

    compat_cfg = cfg_dest.with_name(f"{cfg_dest.stem}.compat.json")
    if compat_cfg.exists() and compat_cfg.stat().st_mtime >= cfg_dest.stat().st_mtime:
        return compat_cfg

    filtered_pm = {k: v for k, v in pm.items() if len(k) == 1}
    patched = {**data, "phoneme_id_map": filtered_pm}
    tmp = compat_cfg.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(patched, ensure_ascii=False), encoding="utf-8")
    tmp.replace(compat_cfg)
    return compat_cfg


def _ensure_piper_voice_model(hf_onnx_path: str) -> tuple[Path, Path]:
    PIPER_VOICES_DIR.mkdir(parents=True, exist_ok=True)
    onnx_name = Path(hf_onnx_path).name
    cfg_name = f"{onnx_name}.json"
    onnx_dest = PIPER_VOICES_DIR / onnx_name
    cfg_dest = PIPER_VOICES_DIR / cfg_name

    if onnx_dest.exists() and cfg_dest.exists():
        return onnx_dest.resolve(), _sanitize_piper_config_for_binary(cfg_dest).resolve()

    with _ASSET_DOWNLOAD_LOCK:
        if not cfg_dest.exists():
            cfg_url = f"{PIPER_HF_BASE_URL}/{hf_onnx_path}.json?download=true"
            _download_file(cfg_url, cfg_dest, timeout=90.0)
        if not onnx_dest.exists():
            onnx_url = f"{PIPER_HF_BASE_URL}/{hf_onnx_path}?download=true"
            _download_file(onnx_url, onnx_dest, timeout=240.0)

    return onnx_dest.resolve(), _sanitize_piper_config_for_binary(cfg_dest).resolve()


def _ffmpeg_shape_and_transcode(
    input_path: Path,
    output_path: Path,
    output_format: Literal["wav", "mp3"],
    speed: float = 1.0,
    pitch_st: float = 0.0,
    apply_speed_in_ffmpeg: bool = False,
) -> None:
    ffmpeg = get_ffmpeg_executable()
    filters: list[str] = []
    if apply_speed_in_ffmpeg and abs(speed - 1.0) >= 0.01:
        clamped_speed = max(0.5, min(2.0, float(speed)))
        filters.append(f"atempo={clamped_speed:.4f}")
    if abs(pitch_st) >= 0.05:
        clamped_st = max(-6.0, min(6.0, float(pitch_st)))
        pitch_ratio = 2.0 ** (clamped_st / 12.0)
        filters.append(f"rubberband=pitch={pitch_ratio:.6f}")

    cmd = [ffmpeg, "-y", "-i", str(input_path)]
    if filters:
        cmd.extend(["-af", ",".join(filters)])
    if output_format == "mp3":
        cmd.extend(["-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-q:a", "2", str(output_path)])
    else:
        cmd.extend(["-ar", "22050", "-ac", "1", "-c:a", "pcm_s16le", str(output_path)])

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,
    )
    if proc.returncode != 0 or not output_path.exists():
        raise RuntimeError(f"FFmpeg audio processing failed: {proc.stderr[-500:]}")


def _run_piper_tts(
    gen: dict[str, Any],
    voice: dict[str, Any],
    text: str,
    speed: float,
    pitch_st: float,
    output_format: Literal["wav", "mp3"],
) -> Path:
    update_generation(gen["id"], progress_pct=20.0, stage=f"Preparing Piper CPU runtime ({voice['name']})")
    piper_exe = _ensure_piper_binary()
    onnx_path, cfg_path = _ensure_piper_voice_model(voice["hf_onnx_path"])

    ensure_storage_dirs()
    raw_wav = UPLOADS_DIR / f"piper_raw_{uuid.uuid4().hex[:10]}.wav"
    aid = uuid.uuid4().hex[:12]
    final_path = UPLOADS_DIR / f"{aid}.{output_format}"

    try:
        update_generation(gen["id"], progress_pct=50.0, stage=f"Synthesizing speech via {voice['name']}")
        length_scale = 1.0 / max(0.5, min(2.0, float(speed)))
        cmd = [
            str(piper_exe.resolve()),
            "--model",
            str(onnx_path.resolve()),
            "--config",
            str(cfg_path.resolve()),
            "--output_file",
            str(raw_wav.resolve()),
            "--length_scale",
            f"{length_scale:.4f}",
        ]
        if voice.get("speaker_id") is not None:
            cmd.extend(["--speaker", str(voice["speaker_id"])])

        # Run piper from its own directory so espeak-ng-data and DLLs resolve reliably on Windows
        proc = subprocess.run(
            cmd,
            input=text.strip(),
            cwd=str(piper_exe.parent),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
        )
        if proc.returncode != 0 or not raw_wav.exists() or raw_wav.stat().st_size < 512:
            raise RuntimeError(
                f"Piper TTS synthesis failed (exit {proc.returncode}): {(proc.stderr or proc.stdout)[-400:]}"
            )

        update_generation(gen["id"], progress_pct=82.0, stage="Mastering WAV/MP3 audio")
        needs_ffmpeg = output_format == "mp3" or abs(pitch_st) >= 0.05
        if needs_ffmpeg:
            _ffmpeg_shape_and_transcode(
                input_path=raw_wav,
                output_path=final_path,
                output_format=output_format,
                speed=1.0,
                pitch_st=pitch_st,
                apply_speed_in_ffmpeg=False,
            )
        else:
            raw_wav.replace(final_path)
    finally:
        if raw_wav.exists() and raw_wav != final_path:
            raw_wav.unlink(missing_ok=True)

    return final_path


def _run_cloudflare_aura_tts(
    settings: Settings,
    gen: dict[str, Any],
    voice: dict[str, Any],
    text: str,
    speed: float,
    pitch_st: float,
    output_format: Literal["wav", "mp3"],
) -> Path:
    provider_label = "Cloudflare Workers AI"
    if not settings.cloudflare_account_id.strip() or not settings.cloudflare_api_token.strip():
        raise RuntimeError(
            "Cloudflare Workers AI credentials are not configured in services/api/.env."
        )

    allowed, block_reason = check_local_free_limit(provider_label, settings)
    if not allowed:
        raise RuntimeError(block_reason or "Cloudflare Workers AI free daily quota limit reached.")

    url = (
        f"https://api.cloudflare.com/client/v4/accounts/"
        f"{settings.cloudflare_account_id}/ai/run/@cf/deepgram/aura-2-en"
    )
    headers = {"Authorization": f"Bearer {settings.cloudflare_api_token}"}
    body: dict[str, Any] = {
        "text": text.strip()[:2000],
        "speaker": voice.get("cf_speaker", "luna"),
        "encoding": "linear16" if (output_format == "wav" or abs(speed - 1.0) >= 0.01 or abs(pitch_st) >= 0.05) else "mp3",
    }
    if body["encoding"] == "linear16":
        body["container"] = "wav"

    update_generation(gen["id"], progress_pct=35.0, stage=f"Calling Cloudflare Aura-2 ({voice['name']})")
    try:
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(url, headers=headers, json=body)
            resp.raise_for_status()
            ctype = resp.headers.get("content-type", "")
            if "application/json" in ctype:
                jdata = resp.json()
                raise RuntimeError(f"Cloudflare Aura-2 returned JSON instead of audio: {jdata}")
            audio_bytes = resp.content
    except httpx.HTTPStatusError as exc:
        if is_quota_error(exc):
            until = mark_provider_quota_exhausted(
                provider_label,
                f"Cloudflare HTTP {exc.response.status_code}: free Neuron or rate limit reached.",
                headers=exc.response.headers,
            )
            raise RuntimeError(f"Cloudflare free quota exhausted (cooldown until {until}).") from exc
        raise RuntimeError(f"Cloudflare Aura-2 HTTP {exc.response.status_code}: {exc.response.text[:300]}") from exc
    except Exception as exc:
        if is_quota_error(exc):
            mark_provider_quota_exhausted(provider_label, str(exc))
        raise

    record_successful_provider_call(
        provider_label,
        units_estimated=estimate_cloudflare_neurons("cloudflare-aura-tts", char_count=len(text)),
        headers=resp.headers,
    )

    ensure_storage_dirs()
    ext_in = "wav" if body["encoding"] == "linear16" else "mp3"
    raw_in = UPLOADS_DIR / f"cf_aura_{uuid.uuid4().hex[:10]}.{ext_in}"
    raw_in.write_bytes(audio_bytes)
    aid = uuid.uuid4().hex[:12]
    final_path = UPLOADS_DIR / f"{aid}.{output_format}"

    try:
        needs_ffmpeg = (
            ext_in != output_format
            or abs(speed - 1.0) >= 0.01
            or abs(pitch_st) >= 0.05
        )
        update_generation(gen["id"], progress_pct=82.0, stage="Mastering output audio")
        if needs_ffmpeg:
            _ffmpeg_shape_and_transcode(
                input_path=raw_in,
                output_path=final_path,
                output_format=output_format,
                speed=speed,
                pitch_st=pitch_st,
                apply_speed_in_ffmpeg=True,
            )
        else:
            raw_in.replace(final_path)
    finally:
        if raw_in.exists() and raw_in != final_path:
            raw_in.unlink(missing_ok=True)

    return final_path


def execute_tts_generation(gen: dict[str, Any], settings: Settings) -> list[str]:
    extra = gen.get("settings") or {}
    voice_id = str(extra.get("voice_id") or "piper-en-ljspeech")
    voice = VOICE_BY_ID.get(voice_id)
    if not voice:
        raise ValueError(f"Unknown voice_id '{voice_id}'.")

    speed = float(extra.get("speed", 1.0))
    pitch_st = float(extra.get("pitch_st", 0.0))
    output_format: Literal["wav", "mp3"] = "mp3" if str(extra.get("output_format", "wav")).lower() == "mp3" else "wav"
    text = str(gen.get("prompt") or "").strip()
    if not text:
        raise ValueError("Speech text prompt cannot be empty.")

    if voice["model_id"] == "local-piper-tts":
        out_path = _run_piper_tts(gen, voice, text, speed, pitch_st, output_format)
    elif voice["model_id"] == "cloudflare-aura-tts":
        out_path = _run_cloudflare_aura_tts(settings, gen, voice, text, speed, pitch_st, output_format)
    else:
        raise ValueError(f"Unsupported TTS model adapter: {voice['model_id']}")

    aid = out_path.stem
    asset = register_media_file(
        file_path=out_path,
        original_filename=f"voice_{voice_id}_{gen['id']}.{output_format}",
        media_kind="audio",
        source_type="ai_history",
        asset_id=aid,
    )
    return [asset.id]


def convert_audio_asset_format(asset_id: str, target_fmt: Literal["wav", "mp3"]) -> tuple[Path, str, str]:
    rec = get_media_record(asset_id)
    if not rec:
        raise FileNotFoundError("Audio asset not found.")
    asset, file_path, _ = rec
    if asset.media_kind != "audio" and asset.media_kind != "video":
        raise ValueError("Requested asset is not audio.")

    mime = "audio/mpeg" if target_fmt == "mp3" else "audio/wav"
    base_stem = Path(asset.filename).stem
    download_name = f"{base_stem}.{target_fmt}"

    if file_path.suffix.lower() == f".{target_fmt}":
        return file_path, mime, download_name

    cached_path = UPLOADS_DIR / f"{asset_id}_export.{target_fmt}"
    if not cached_path.exists() or cached_path.stat().st_size < 128:
        _ffmpeg_shape_and_transcode(
            input_path=file_path,
            output_path=cached_path,
            output_format=target_fmt,
            speed=1.0,
            pitch_st=0.0,
            apply_speed_in_ffmpeg=False,
        )
    return cached_path, mime, download_name


def normalize_hinglish_text(
    text: str,
    settings: Settings,
    llm_provider: Literal["auto", "gemini", "groq"] = "auto",
) -> dict[str, str]:
    """Transliterate Romanized Hindi words in Hinglish text into Devanagari while keeping English words intact."""
    from app.services.ai_providers import _call_gemini_chat, _call_groq_chat

    cleaned = text.strip()
    if not cleaned:
        raise ValueError("Input text cannot be empty.")

    system_msg = (
        "You convert Hinglish dialogue (Romanized Hindi mixed with English) for a Hindi Devanagari neural TTS voice. "
        "Convert ONLY Hindi words written in Latin letters (like 'namaste', 'aaj', 'bahut', 'badhiya', 'chalo', 'yaar', 'kaise', 'hai') "
        "into clean natural Devanagari Hindi script, while keeping pure English technical/brand/common English words in plain English Latin letters. "
        "Return ONLY the normalized single sentence/paragraph with no quotes or explanation."
    )
    user_msg = f"Normalize this Hinglish line for TTS:\n{cleaned}"

    has_groq = bool(settings.groq_api_key.strip())
    has_gemini = bool(settings.google_ai_api_key.strip())

    def try_groq() -> str | None:
        if not has_groq:
            return None
        try:
            out = _call_groq_chat(
                [{"role": "system", "content": system_msg}, {"role": "user", "content": user_msg}],
                settings,
                temperature=0.2,
                timeout=25.0,
            )
            return out.strip().strip('"').strip("'")
        except Exception:
            return None

    def try_gemini() -> str | None:
        if not has_gemini:
            return None
        try:
            out = _call_gemini_chat(f"{system_msg}\n\n{user_msg}", settings, timeout=25.0)
            return out.strip().strip('"').strip("'")
        except Exception:
            return None

    if llm_provider == "groq":
        res = try_groq()
        if res:
            return {"normalized_text": res, "provider_used": "groq_free"}
    elif llm_provider == "gemini":
        res = try_gemini()
        if res:
            return {"normalized_text": res, "provider_used": "google_gemini_free"}
    else:
        res = try_gemini()
        if res:
            return {"normalized_text": res, "provider_used": "google_gemini_free"}
        res = try_groq()
        if res:
            return {"normalized_text": res, "provider_used": "groq_free"}

    return {"normalized_text": cleaned, "provider_used": "local_passthrough"}
