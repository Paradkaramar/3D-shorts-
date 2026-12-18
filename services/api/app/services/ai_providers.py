from __future__ import annotations

import base64
import json
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import Settings
from app.models.capabilities import ProviderModelCapability, build_model_registry
from app.services.media_storage import (
    UPLOADS_DIR,
    ensure_storage_dirs,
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


def build_stitch_segments(model: ProviderModelCapability, duration_sec: int) -> list[dict[str, Any]]:
    max_native = model.max_native_duration_sec or 5
    if duration_sec <= max_native:
        return [
            {
                "scene_index": 1,
                "duration_sec": duration_sec,
                "transition": "none",
                "continuity_note": "Single native generation pass.",
            }
        ]
    segments: list[dict[str, Any]] = []
    remaining = duration_sec
    idx = 1
    while remaining > 0:
        chunk = min(max_native, remaining)
        segments.append(
            {
                "scene_index": idx,
                "duration_sec": chunk,
                "transition": "cross-dissolve-frame-bridge" if idx > 1 else "none",
                "continuity_note": (
                    "Initial establishing clip."
                    if idx == 1
                    else f"Seeded from last frame of Scene {idx - 1}."
                ),
            }
        )
        remaining -= chunk
        idx += 1
    return segments


_ASPECT_DIMENSIONS_1K: dict[str, tuple[int, int]] = {
    "1:1": (1024, 1024),
    "16:9": (1344, 768),
    "9:16": (768, 1344),
    "4:3": (1152, 896),
    "3:4": (896, 1152),
    "4:5": (896, 1120),
    "21:9": (1536, 640),
}


def _dimensions_for_aspect_and_resolution(
    aspect_ratio: str,
    resolution: str = "1K",
    max_dim: int = 2048,
) -> tuple[int, int]:
    base_w, base_h = _ASPECT_DIMENSIONS_1K.get(aspect_ratio, (1024, 1024))
    scale = 1.0
    if resolution == "2K":
        scale = 1.25
    elif resolution == "4K":
        scale = 1.5
    w = min(max_dim, max(256, int((base_w * scale) // 64) * 64))
    h = min(max_dim, max(256, int((base_h * scale) // 64) * 64))
    return w, h


def _execute_pollinations_image(settings: Settings, gen: dict[str, Any]) -> list[str]:
    if not settings.pollinations_enabled:
        raise RuntimeError("Pollinations adapter is disabled (POLLINATIONS_ENABLED=false).")

    prompt_text = gen["prompt"].strip()
    if gen.get("negative_prompt"):
        prompt_text = f"{prompt_text} | avoid: {gen['negative_prompt'].strip()}"

    width, height = _dimensions_for_aspect_and_resolution(
        gen.get("aspect_ratio", "1:1"),
        gen.get("resolution", "1K"),
        max_dim=1536,
    )
    quantity = min(4, max(1, int(gen.get("quantity", 1))))
    raw_seed = int(gen.get("seed") or 0)
    base_seed = raw_seed if raw_seed > 0 else int(uuid.uuid4().hex[:8], 16) % 2_000_000

    api_key = settings.pollinations_api_key.strip()
    encoded_prompt = quote(prompt_text, safe="")
    headers: dict[str, str] = {}
    if api_key:
        base_url = f"https://gen.pollinations.ai/image/{encoded_prompt}"
        headers["Authorization"] = f"Bearer {api_key}"
    else:
        base_url = f"https://image.pollinations.ai/prompt/{encoded_prompt}"

    ensure_storage_dirs()
    asset_ids: list[str] = []
    req_timeout = float(max(15, int(settings.generation_timeout_sec)))
    with httpx.Client(timeout=req_timeout, follow_redirects=True) as client:
        for idx in range(quantity):
            seed_val = base_seed + idx
            params = {
                "model": "flux",
                "width": width,
                "height": height,
                "seed": seed_val,
                "nologo": "true",
            }
            resp = client.get(base_url, params=params, headers=headers)
            resp.raise_for_status()
            ctype = resp.headers.get("content-type", "").lower()
            if "image/" not in ctype or len(resp.content) < 256:
                raise RuntimeError(
                    f"Pollinations returned non-image response ({ctype or 'unknown'})."
                )
            ext = ".jpg" if "jpeg" in ctype or "jpg" in ctype else ".png"
            aid = uuid.uuid4().hex[:12]
            out_path = UPLOADS_DIR / f"{aid}{ext}"
            out_path.write_bytes(resp.content)
            asset = register_media_file(
                file_path=out_path,
                original_filename=f"pollinations_{gen['id']}_{idx + 1}{ext}",
                media_kind="image",
                source_type="ai_history",
                asset_id=aid,
            )
            asset_ids.append(asset.id)
            record_successful_provider_call("Pollinations", units_estimated=1, headers=resp.headers)
    return asset_ids


def _prepare_cf_flux2_reference_bytes(ref_path: Path) -> tuple[bytes, str]:
    """Ensure FLUX.2 reference image fits Cloudflare's <=512x512 input image requirement."""
    import subprocess
    import tempfile
    from app.services.media_storage import get_ffmpeg_executable, probe_media_file

    meta = probe_media_file(ref_path)
    w = meta.get("width", 0)
    h = meta.get("height", 0)
    if 0 < w <= 512 and 0 < h <= 512 and ref_path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
        ext = ref_path.suffix.lower()
        mime = "image/jpeg" if ext in {".jpg", ".jpeg"} else f"image/{ext.lstrip('.')}"
        return ref_path.read_bytes(), mime

    with tempfile.TemporaryDirectory(prefix="studio3d_cfref_") as tmp:
        out_png = Path(tmp) / "scaled.png"
        subprocess.run(
            [
                get_ffmpeg_executable(),
                "-y",
                "-i",
                str(ref_path),
                "-vf",
                "scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease",
                "-frames:v",
                "1",
                str(out_png),
            ],
            capture_output=True,
            check=True,
        )
        return out_png.read_bytes(), "image/png"


def _execute_cloudflare_image(settings: Settings, gen: dict[str, Any]) -> list[str]:
    account_id = settings.cloudflare_account_id.strip()
    token = settings.cloudflare_api_token.strip()
    if not account_id or not token:
        raise RuntimeError(
            "Cloudflare Workers AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN."
        )

    is_schnell = gen["model_id"] == "cloudflare-flux-schnell"
    cf_model = (
        "@cf/black-forest-labs/flux-1-schnell"
        if is_schnell
        else "@cf/black-forest-labs/flux-2-klein-4b"
    )
    url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{cf_model}"
    auth_headers = {"Authorization": f"Bearer {token}"}

    extra = gen.get("settings") or {}
    ref_id = extra.get("reference_asset_id")
    quantity = min(
        1 if is_schnell else 2,
        max(1, int(gen.get("quantity", 1))),
    )
    width, height = _dimensions_for_aspect_and_resolution(
        gen.get("aspect_ratio", "1:1"),
        "1K",
        max_dim=1536,
    )

    ref_data: tuple[bytes, str] | None = None
    if gen["sub_mode"] in {"image-to-image", "image-editing", "reference-image-generation"} and ref_id:
        rec = get_media_record(ref_id)
        if not rec:
            raise RuntimeError("Uploaded reference image not found.")
        _, ref_path, _ = rec
        ref_data = _prepare_cf_flux2_reference_bytes(ref_path)

    ensure_storage_dirs()
    asset_ids: list[str] = []
    req_timeout = float(max(15, int(settings.generation_timeout_sec)))
    with httpx.Client(timeout=req_timeout) as client:
        for idx in range(quantity):
            if is_schnell:
                payload: dict[str, Any] = {"prompt": gen["prompt"], "steps": 6}
                resp = client.post(
                    url,
                    headers={**auth_headers, "Content-Type": "application/json"},
                    json=payload,
                )
            else:
                prompt_text = gen["prompt"]
                if ref_data and "input_image_0" not in prompt_text:
                    prompt_text = f"Using input_image_0 as the visual reference: {prompt_text}"
                form_data = {
                    "prompt": prompt_text,
                    "width": str(width),
                    "height": str(height),
                }
                files = (
                    {"input_image_0": ("reference.png", ref_data[0], ref_data[1])}
                    if ref_data
                    else None
                )
                resp = client.post(
                    url,
                    headers=auth_headers,
                    data=form_data,
                    files=files,
                )

            resp.raise_for_status()
            ctype = resp.headers.get("content-type", "").lower()
            if ctype.startswith("image/"):
                raw_bytes = resp.content
            else:
                data = resp.json()
                if data.get("success") is False:
                    errors = data.get("errors") or [{"message": "Cloudflare Workers AI error"}]
                    raise RuntimeError(str(errors[0].get("message", "Cloudflare Workers AI error")))
                b64 = (data.get("result") or {}).get("image")
                if not b64:
                    raise RuntimeError("Cloudflare Workers AI returned no image data.")
                raw_bytes = base64.b64decode(b64)

            ext = ".jpg" if raw_bytes.startswith(b"\xff\xd8\xff") or "jpeg" in ctype else ".png"
            aid = uuid.uuid4().hex[:12]
            out_path = UPLOADS_DIR / f"{aid}{ext}"
            out_path.write_bytes(raw_bytes)
            asset = register_media_file(
                file_path=out_path,
                original_filename=f"cf_{gen['id']}_{idx + 1}{ext}",
                media_kind="image",
                source_type="ai_history",
                asset_id=aid,
            )
            asset_ids.append(asset.id)
            record_successful_provider_call(
                "Cloudflare Workers AI",
                units_estimated=estimate_cloudflare_neurons(gen["model_id"], 1),
                headers=resp.headers,
            )
    return asset_ids


def _openai_image_size(aspect_ratio: str) -> str:
    if aspect_ratio == "9:16":
        return "1024x1536"
    if aspect_ratio == "16:9":
        return "1536x1024"
    return "1024x1024"


def _execute_openai_image(settings: Settings, gen: dict[str, Any]) -> list[str]:
    headers = {"Authorization": f"Bearer {settings.openai_api_key}"}
    extra = gen.get("settings") or {}
    ref_id = extra.get("reference_asset_id")

    if gen["sub_mode"] in {"image-to-image", "image-editing", "reference-image-generation"} and ref_id:
        rec = get_media_record(ref_id)
        if not rec:
            raise RuntimeError("Uploaded reference image not found.")
        _, ref_path, _ = rec
        with ref_path.open("rb") as f, httpx.Client(timeout=120.0) as client:
            resp = client.post(
                "https://api.openai.com/v1/images/edits",
                headers=headers,
                data={
                    "model": "gpt-image-1",
                    "prompt": gen["prompt"],
                    "n": str(min(4, max(1, int(gen["quantity"])))),
                    "size": _openai_image_size(gen["aspect_ratio"]),
                },
                files={"image": (ref_path.name, f, "image/png")},
            )
            resp.raise_for_status()
            data = resp.json()
    else:
        payload = {
            "model": "gpt-image-1",
            "prompt": gen["prompt"],
            "n": min(4, max(1, int(gen["quantity"]))),
            "size": _openai_image_size(gen["aspect_ratio"]),
        }
        with httpx.Client(timeout=120.0) as client:
            resp = client.post(
                "https://api.openai.com/v1/images/generations",
                headers={**headers, "Content-Type": "application/json"},
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()

    ensure_storage_dirs()
    asset_ids: list[str] = []
    for idx, item in enumerate(data.get("data", [])):
        b64 = item.get("b64_json")
        if b64:
            raw = base64.b64decode(b64)
        elif item.get("url"):
            with httpx.Client(timeout=60.0) as dl:
                raw = dl.get(item["url"]).content
        else:
            continue
        aid = uuid.uuid4().hex[:12]
        out_path = UPLOADS_DIR / f"{aid}.png"
        out_path.write_bytes(raw)
        asset = register_media_file(
            file_path=out_path,
            original_filename=f"openai_{gen['id']}_{idx + 1}.png",
            media_kind="image",
            source_type="ai_history",
            asset_id=aid,
        )
        asset_ids.append(asset.id)
    return asset_ids


def _execute_stability_image(settings: Settings, gen: dict[str, Any]) -> list[str]:
    headers = {
        "Authorization": f"Bearer {settings.stability_api_key}",
        "Accept": "image/*",
    }
    extra = gen.get("settings") or {}
    ref_id = extra.get("reference_asset_id")
    data_fields: dict[str, str] = {
        "prompt": gen["prompt"],
        "output_format": "png",
        "aspect_ratio": gen["aspect_ratio"],
    }
    if gen.get("negative_prompt"):
        data_fields["negative_prompt"] = gen["negative_prompt"]

    if ref_id:
        rec = get_media_record(ref_id)
        if not rec:
            raise RuntimeError("Uploaded reference image not found.")
        _, ref_path, _ = rec
        strength = max(0.05, min(0.95, 1.0 - float(extra.get("image_strength", 65)) / 100.0))
        data_fields["mode"] = "image-to-image"
        data_fields["strength"] = f"{strength:.2f}"
        with ref_path.open("rb") as f, httpx.Client(timeout=120.0) as client:
            resp = client.post(
                "https://api.stability.ai/v2beta/stable-image/generate/sd3",
                headers=headers,
                data=data_fields,
                files={"image": (ref_path.name, f, "image/png")},
            )
            resp.raise_for_status()
            raw = resp.content
    else:
        with httpx.Client(timeout=120.0) as client:
            resp = client.post(
                "https://api.stability.ai/v2beta/stable-image/generate/core",
                headers=headers,
                data=data_fields,
                files={"none": ("", b"")},
            )
            resp.raise_for_status()
            raw = resp.content

    ensure_storage_dirs()
    aid = uuid.uuid4().hex[:12]
    out_path = UPLOADS_DIR / f"{aid}.png"
    out_path.write_bytes(raw)
    asset = register_media_file(
        file_path=out_path,
        original_filename=f"stability_{gen['id']}.png",
        media_kind="image",
        source_type="ai_history",
        asset_id=aid,
    )
    return [asset.id]


def _execute_google_veo(settings: Settings, gen: dict[str, Any]) -> list[str]:
    import time

    base = "https://generativelanguage.googleapis.com/v1beta"
    url = f"{base}/models/veo-2.0-generate-001:predictLongRunning?key={settings.google_ai_api_key}"
    instance: dict[str, Any] = {"prompt": gen["prompt"]}
    extra = gen.get("settings") or {}
    ref_id = extra.get("reference_asset_id")
    if ref_id:
        rec = get_media_record(ref_id)
        if rec:
            _, ref_path, _ = rec
            instance["image"] = {
                "bytesBase64Encoded": base64.b64encode(ref_path.read_bytes()).decode("ascii"),
                "mimeType": "image/png",
            }
    payload = {
        "instances": [instance],
        "parameters": {
            "aspectRatio": gen["aspect_ratio"] if gen["aspect_ratio"] in {"16:9", "9:16"} else "16:9",
            "durationSeconds": 8 if int(gen.get("duration_sec", 5)) >= 8 else 5,
        },
    }
    with httpx.Client(timeout=120.0) as client:
        op_resp = client.post(url, json=payload)
        op_resp.raise_for_status()
        op_name = op_resp.json().get("name")
        if not op_name:
            raise RuntimeError("Google Veo did not return an operation handle.")

        deadline = time.time() + 240
        video_uri = None
        while time.time() < deadline:
            poll = client.get(f"{base}/{op_name}?key={settings.google_ai_api_key}")
            poll.raise_for_status()
            pdata = poll.json()
            if pdata.get("done"):
                samples = (
                    pdata.get("response", {})
                    .get("generateVideoResponse", {})
                    .get("generatedSamples", [])
                )
                if samples:
                    video_uri = samples[0].get("video", {}).get("uri")
                break
            update_generation(gen["id"], progress_pct=55.0, stage="Rendering video on Google Veo")
            time.sleep(5)

        if not video_uri:
            raise RuntimeError("Google Veo operation finished without a downloadable video URI.")

        dl = client.get(f"{video_uri}&key={settings.google_ai_api_key}" if "?" in video_uri else f"{video_uri}?key={settings.google_ai_api_key}")
        dl.raise_for_status()
        raw = dl.content

    ensure_storage_dirs()
    aid = uuid.uuid4().hex[:12]
    out_path = UPLOADS_DIR / f"{aid}.mp4"
    out_path.write_bytes(raw)
    asset = register_media_file(
        file_path=out_path,
        original_filename=f"veo_{gen['id']}.mp4",
        media_kind="video",
        source_type="ai_history",
        asset_id=aid,
    )
    return [asset.id]


def _execute_google_imagen(settings: Settings, gen: dict[str, Any]) -> list[str]:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"imagen-3.0-generate-002:predict?key={settings.google_ai_api_key}"
    )
    payload = {
        "instances": [{"prompt": gen["prompt"]}],
        "parameters": {
            "sampleCount": min(4, max(1, int(gen["quantity"]))),
            "aspectRatio": gen["aspect_ratio"] if gen["aspect_ratio"] in {"1:1", "3:4", "4:3", "9:16", "16:9"} else "16:9",
        },
    }
    with httpx.Client(timeout=120.0) as client:
        resp = client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()

    ensure_storage_dirs()
    asset_ids: list[str] = []
    for idx, pred in enumerate(data.get("predictions", [])):
        b64 = pred.get("bytesBase64Encoded")
        if not b64:
            continue
        aid = uuid.uuid4().hex[:12]
        out_path = UPLOADS_DIR / f"{aid}.png"
        out_path.write_bytes(base64.b64decode(b64))
        asset = register_media_file(
            file_path=out_path,
            original_filename=f"imagen_{gen['id']}_{idx + 1}.png",
            media_kind="image",
            source_type="ai_history",
            asset_id=aid,
        )
        asset_ids.append(asset.id)
    return asset_ids


def _execute_local_endpoint(settings: Settings, gen: dict[str, Any]) -> list[str]:
    base = settings.local_ai_base_url.rstrip("/")
    headers = {"Content-Type": "application/json"}
    if settings.local_ai_api_key:
        headers["Authorization"] = f"Bearer {settings.local_ai_api_key}"
    with httpx.Client(timeout=120.0) as client:
        resp = client.post(f"{base}/generate", headers=headers, json=gen)
        resp.raise_for_status()
        data = resp.json()

    ensure_storage_dirs()
    asset_ids: list[str] = []
    for idx, item in enumerate(data.get("images", [])):
        aid = uuid.uuid4().hex[:12]
        out_path = UPLOADS_DIR / f"{aid}.png"
        out_path.write_bytes(base64.b64decode(item))
        asset = register_media_file(
            file_path=out_path,
            original_filename=f"local_{gen['id']}_{idx + 1}.png",
            media_kind="image",
            source_type="ai_history",
            asset_id=aid,
        )
        asset_ids.append(asset.id)
    return asset_ids


def execute_provider_adapter(
    gen: dict[str, Any],
    settings: Settings,
    *,
    progress_cb: Any = None,
    is_cancelled_cb: Any = None,
) -> list[str]:
    """Execute the concrete model adapter with strict paid-policy check."""
    model_id = gen["model_id"]
    catalog = {m.id: m for m in build_model_registry(settings)}
    model = catalog.get(model_id)
    if model and model.disabled_by_policy:
        raise ValueError(
            f"Provider '{model.provider}' is a paid provider disabled by default (ENABLE_PAID_PROVIDERS=false)."
        )

    if (model and model.provider == "Experiential Labs") or model_id in {
        "grok-imagine-video-1.5-lite",
        "grok-imagine-video",
        "grok-imagine-video-1.5",
        "veo-3.1-lite-generate-preview",
        "veo-3.1-fast-generate-preview",
        "veo-3.1-generate-preview",
    }:
        from app.services.explabs_gateway import execute_explabs_video_generation

        asset_ids, meta = execute_explabs_video_generation(
            settings,
            gen,
            progress_cb=progress_cb,
            is_cancelled_cb=is_cancelled_cb,
        )
        update_generation(
            gen["id"],
            external_job_id=meta.get("external_job_id"),
            gateway_request_id=meta.get("gateway_request_id"),
            actual_cost_usd=meta.get("actual_cost_usd"),
        )
        return asset_ids

    if model_id == "pollinations-flux":
        return _execute_pollinations_image(settings, gen)
    if model_id in {"cloudflare-flux-schnell", "cloudflare-flux-2-klein"}:
        return _execute_cloudflare_image(settings, gen)
    if model_id == "openai-gpt-image":
        return _execute_openai_image(settings, gen)
    if model_id == "google-imagen":
        return _execute_google_imagen(settings, gen)
    if model_id == "stability-sd":
        return _execute_stability_image(settings, gen)
    if model_id == "google-veo-3":
        return _execute_google_veo(settings, gen)
    if model_id in {"local-piper-tts", "cloudflare-aura-tts"}:
        from app.services.tts_providers import execute_tts_generation

        return execute_tts_generation(gen, settings)
    if model_id in {"groq-whisper-large-v3-turbo", "groq-whisper-large-v3", "local-whisper-fallback"}:
        from app.services.subtitle_service import execute_stt_generation

        return execute_stt_generation(gen, settings)
    if model_id == "local-custom-worker":
        return _execute_local_endpoint(settings, gen)
    raise ValueError(
        f"Provider adapter '{model_id}' is not implemented for direct execution. "
        "Verify API credentials and supported free models in services/api/.env."
    )


def dispatch_generation(payload: dict[str, Any], settings: Settings) -> dict[str, Any]:
    from app.services.job_queue import submit_generation_job

    return submit_generation_job(payload, settings)


def _call_groq_chat(
    messages: list[dict[str, str]],
    settings: Settings,
    temperature: float = 0.6,
    json_mode: bool = False,
    timeout: float = 35.0,
) -> str:
    if not settings.groq_api_key.strip():
        raise ValueError("GROQ_API_KEY is not configured in services/api/.env.")
    allowed, reason = check_local_free_limit("Groq Free LLM", settings)
    if not allowed:
        raise ValueError(reason or "Groq Free LLM is in cooldown.")

    body: dict[str, Any] = {
        "model": settings.groq_model,
        "n": 1,
        "temperature": temperature,
        "messages": messages,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}

    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.groq_api_key.strip()}"},
                json=body,
            )
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"].strip()
            record_successful_provider_call("Groq Free LLM", units_estimated=1, headers=resp.headers)
            return content
    except Exception as exc:
        if is_quota_error(exc):
            hdrs = exc.response.headers if isinstance(exc, httpx.HTTPStatusError) else None
            mark_provider_quota_exhausted(
                "Groq Free LLM",
                str(exc)[:200],
                headers=hdrs,
                default_cooldown_sec=settings.default_quota_cooldown_sec,
            )
        raise


def _call_gemini_chat(
    prompt_text: str,
    settings: Settings,
    json_mode: bool = False,
    timeout: float = 35.0,
) -> str:
    if not settings.google_ai_api_key.strip():
        raise ValueError("GOOGLE_AI_API_KEY is not configured in services/api/.env.")
    allowed, reason = check_local_free_limit("Google Gemini Free", settings)
    if not allowed:
        raise ValueError(reason or "Google Gemini Free is in cooldown.")

    req_body: dict[str, Any] = {"contents": [{"parts": [{"text": prompt_text}]}]}
    if json_mode:
        req_body["generationConfig"] = {"responseMimeType": "application/json"}

    try:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{settings.gemini_text_model}:generateContent?key={settings.google_ai_api_key.strip()}"
        )
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(url, json=req_body)
            resp.raise_for_status()
            cands = resp.json().get("candidates", [])
            if not cands:
                raise RuntimeError("Google Gemini returned no candidates.")
            text = cands[0]["content"]["parts"][0]["text"].strip()
            record_successful_provider_call("Google Gemini Free", units_estimated=1, headers=resp.headers)
            return text
    except Exception as exc:
        if is_quota_error(exc):
            hdrs = exc.response.headers if isinstance(exc, httpx.HTTPStatusError) else None
            mark_provider_quota_exhausted(
                "Google Gemini Free",
                str(exc)[:200],
                headers=hdrs,
                default_cooldown_sec=settings.default_quota_cooldown_sec,
            )
        raise


def generate_story_breakdown(
    topic: str,
    language: str,
    scene_count: int,
    character_name: str,
    settings: Settings,
    llm_provider: str = "auto",
) -> dict[str, Any]:
    """Generate structured Story Director script & scenes with explicit or auto free-first LLM routing."""
    choice = (llm_provider or "auto").strip().lower()
    if choice not in {"auto", "groq", "gemini"}:
        raise ValueError("Unsupported llm_provider. Choose 'auto', 'gemini', or 'groq'.")

    story_prompt = (
        f"Create a {scene_count}-scene short film production breakdown in {language} for topic: '{topic}'. "
        f"Lead character: '{character_name}'. Return valid JSON with keys: title, script, "
        "story_bible (premise, visual_tone, continuity_rules), and scenes (list of scene_number, "
        "duration_sec, location, visual_prompt, camera_instruction, animation_instruction, dialogue, voice_language)."
    )

    if choice == "groq":
        raw = _call_groq_chat(
            [{"role": "user", "content": story_prompt}],
            settings,
            temperature=0.7,
            json_mode=True,
            timeout=45.0,
        )
        parsed = json.loads(raw)
        parsed["provider_mode"] = "groq_free_llm"
        parsed["topic"] = topic
        parsed["language"] = language
        return parsed

    if choice == "gemini":
        raw = _call_gemini_chat(story_prompt, settings, json_mode=True, timeout=45.0)
        parsed = json.loads(raw)
        parsed["provider_mode"] = "google_gemini_free"
        parsed["topic"] = topic
        parsed["language"] = language
        return parsed

    # Auto mode: free Groq -> free Gemini -> optional paid OpenAI -> transparent local template
    if settings.groq_api_key.strip():
        try:
            raw = _call_groq_chat(
                [{"role": "user", "content": story_prompt}],
                settings,
                temperature=0.7,
                json_mode=True,
                timeout=45.0,
            )
            parsed = json.loads(raw)
            parsed["provider_mode"] = "groq_free_llm"
            parsed["topic"] = topic
            parsed["language"] = language
            return parsed
        except Exception:
            pass

    if settings.google_ai_api_key.strip():
        try:
            raw = _call_gemini_chat(story_prompt, settings, json_mode=True, timeout=45.0)
            parsed = json.loads(raw)
            parsed["provider_mode"] = "google_gemini_free"
            parsed["topic"] = topic
            parsed["language"] = language
            return parsed
        except Exception:
            pass

    # Optional paid OpenAI fallback ONLY when explicitly enabled
    if settings.enable_paid_providers and settings.openai_api_key.strip():
        try:
            with httpx.Client(timeout=45.0) as client:
                resp = client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {settings.openai_api_key.strip()}"},
                    json={
                        "model": "gpt-4o-mini",
                        "response_format": {"type": "json_object"},
                        "messages": [{"role": "user", "content": story_prompt}],
                    },
                )
                resp.raise_for_status()
                raw = resp.json()["choices"][0]["message"]["content"]
                parsed = json.loads(raw)
                parsed["provider_mode"] = "openai_paid_llm"
                parsed["topic"] = topic
                parsed["language"] = language
                return parsed
        except Exception:
            pass

    # Transparent structural template mode when no LLM key is configured
    sample_dialogues = {
        "Hindi": [
            "यहाँ से हमारी असली कहानी शुरू होती है।",
            "हर कदम पर नई रोशनी और नया राज़ छुपा है।",
            "हम मिलकर इसे पूरा करेंगे।",
        ],
        "Marathi": [
            "इथूनच आपल्या नव्या प्रवासाची सुरुवात होते.",
            "प्रत्येक क्षणात एक वेगळीच ताकद दडलेली आहे.",
            "आपण हे नक्कीच पूर्ण करू.",
        ],
        "Hinglish": [
            "Yahan se humari asli journey start hoti hai.",
            "Har scene mein ek naya twist aur energy hai.",
            "Chalo final mission complete karte hain!",
        ],
        "English": [
            "This is where the sequence begins.",
            "Notice how the light shifts across the horizon.",
            "Time to bring the final scene together.",
        ],
    }
    lines = sample_dialogues.get(language, sample_dialogues["English"])
    cameras = ["Wide Shot", "Dolly In", "Close-Up", "Orbit", "Tracking Shot"]
    anims = ["idle_breathe", "walk_forward", "talk_expressive", "hero_pose", "wave"]

    scenes = []
    for i in range(scene_count):
        scenes.append(
            {
                "scene_number": i + 1,
                "duration_sec": 5,
                "location": f"Stage {i + 1}",
                "visual_prompt": f"{topic} — Scene {i + 1} featuring {character_name}, cinematic dark lighting, clean composition",
                "camera_instruction": cameras[i % len(cameras)],
                "animation_instruction": anims[i % len(anims)],
                "dialogue": lines[i % len(lines)],
                "voice_language": language,
            }
        )

    return {
        "title": f"{topic[:48].strip() or 'Untitled Story'}",
        "topic": topic,
        "language": language,
        "script": "\n\n".join(
            f"[Scene {s['scene_number']} • {s['camera_instruction']}]\n{character_name}: \"{s['dialogue']}\""
            for s in scenes
        ),
        "story_bible": {
            "premise": topic,
            "lead_character": character_name,
            "visual_tone": "Minimal dark cinematic with subtle purple/blue rim light",
            "continuity_rules": [
                f"Maintain {character_name} outfit & palette across all {scene_count} scenes.",
                "Bridge scene transitions with matched camera motion.",
            ],
        },
        "scenes": scenes,
        "provider_mode": "unconfigured_template",
    }


def enhance_prompt_with_ai(
    prompt: str,
    mode: str,
    style_name: str,
    camera_name: str,
    settings: Settings,
    llm_provider: str = "auto",
) -> dict[str, str]:
    """Enhance a user prompt via explicit or auto free Groq/Gemini LLM, or structured local expansion."""
    choice = (llm_provider or "auto").strip().lower()
    if choice not in {"auto", "groq", "gemini"}:
        raise ValueError("Unsupported llm_provider. Choose 'auto', 'gemini', or 'groq'.")

    clean = prompt.strip()
    sys_msg = (
        "You are a cinematic prompt engineer for AI image and video generation. "
        "Rewrite the user's prompt into one concise, vivid, production-ready prompt preserving intent."
    )
    user_msg = f"Mode: {mode}\nStyle: {style_name}\nCamera: {camera_name}\nPrompt: {clean}"
    gem_prompt = (
        f"Enhance this {mode} prompt in {style_name} style with {camera_name} framing. "
        f"Return only the improved prompt: {clean}"
    )

    if choice == "groq":
        enhanced = _call_groq_chat(
            [
                {"role": "system", "content": sys_msg},
                {"role": "user", "content": user_msg},
            ],
            settings,
            temperature=0.6,
            json_mode=False,
            timeout=25.0,
        )
        return {"enhanced_prompt": enhanced, "method": "groq_free_llm"}

    if choice == "gemini":
        enhanced = _call_gemini_chat(gem_prompt, settings, json_mode=False, timeout=25.0)
        return {"enhanced_prompt": enhanced, "method": "google_gemini_free"}

    if settings.groq_api_key.strip():
        try:
            enhanced = _call_groq_chat(
                [
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": user_msg},
                ],
                settings,
                temperature=0.6,
                json_mode=False,
                timeout=25.0,
            )
            if enhanced:
                return {"enhanced_prompt": enhanced, "method": "groq_free_llm"}
        except Exception:
            pass

    if settings.google_ai_api_key.strip():
        try:
            enhanced = _call_gemini_chat(gem_prompt, settings, json_mode=False, timeout=25.0)
            if enhanced:
                return {"enhanced_prompt": enhanced, "method": "google_gemini_free"}
        except Exception:
            pass

    if settings.enable_paid_providers and settings.openai_api_key.strip():
        try:
            with httpx.Client(timeout=25.0) as client:
                r = client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {settings.openai_api_key.strip()}"},
                    json={
                        "model": "gpt-4o-mini",
                        "messages": [
                            {"role": "system", "content": sys_msg},
                            {"role": "user", "content": user_msg},
                        ],
                    },
                )
                r.raise_for_status()
                enhanced = r.json()["choices"][0]["message"]["content"].strip()
                if enhanced:
                    return {"enhanced_prompt": enhanced, "method": "openai_paid_llm"}
        except Exception:
            pass

    # Structured local fallback when no LLM API key is configured
    parts = [clean]
    if style_name:
        parts.append(f"{style_name} visual direction")
    if "video" in mode and camera_name:
        parts.append(f"{camera_name} cinematography")
    parts.append("balanced volumetric lighting, crisp subject focus, high dynamic range")
    return {
        "enhanced_prompt": ", ".join(p for p in parts if p),
        "method": "structured_local_fallback",
    }
