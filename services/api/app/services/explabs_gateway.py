from __future__ import annotations

import hashlib
import mimetypes
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable

import httpx

from app.core.config import Settings
from app.services.media_storage import (
    UPLOADS_DIR,
    ensure_storage_dirs,
    get_media_record,
    register_media_file,
)

EXPLABS_CREDITS_URL = "https://platform.experientiallabs.ai/credits"
EXPLABS_DOCS_URL = "https://docs.experientiallabs.ai/reference/create-video"
MAX_REFERENCE_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MiB per Experiential Labs /v1/videos docs

# Exact documented video-output models and schemas verified against Experiential Labs
# /api/models and /reference/create-video. Live discovery filters these strictly to slugs
# authorized in GET /v1/models for the configured EXPLABS_API_KEY.
EXPLABS_VIDEO_SPECS: dict[str, dict[str, Any]] = {
    "grok-imagine-video-1.5-lite": {
        "name": "Grok Imagine Video 1.5 Lite",
        "upstream": "xAI",
        "supported_modes": ["text-to-video"],
        "aspect_ratios": ["9:16", "16:9"],
        "video_resolutions": ["480p", "720p", "1080p"],
        "native_durations_sec": [4, 5, 6, 8, 10, 15, 20],
        "min_duration_sec": 1,
        "max_native_duration_sec": 20,
        "supports_reference_images": False,
        "max_reference_images": 0,
        "supports_first_last_frame": False,
        "supports_audio": False,
        "price_per_sec_usd": {"default": 0.02, "480p": 0.02, "720p": 0.02, "1080p": 0.02},
        "pricing_summary": "$0.02/sec",
        "estimated_seconds_per_unit": 45,
    },
    "grok-imagine-video": {
        "name": "Grok Imagine Video",
        "upstream": "xAI",
        "supported_modes": ["text-to-video"],
        "aspect_ratios": ["9:16", "16:9"],
        "video_resolutions": ["480p", "720p", "1080p"],
        "native_durations_sec": [4, 5, 6, 8, 10, 15, 20],
        "min_duration_sec": 1,
        "max_native_duration_sec": 20,
        "supports_reference_images": False,
        "max_reference_images": 0,
        "supports_first_last_frame": False,
        "supports_audio": False,
        "price_per_sec_usd": {"default": 0.05, "480p": 0.05, "720p": 0.05, "1080p": 0.05},
        "pricing_summary": "$0.05/sec",
        "estimated_seconds_per_unit": 50,
    },
    "grok-imagine-video-1.5": {
        "name": "Grok Imagine Video 1.5",
        "upstream": "xAI",
        "supported_modes": ["text-to-video"],
        "aspect_ratios": ["9:16", "16:9"],
        "video_resolutions": ["480p", "720p", "1080p"],
        "native_durations_sec": [4, 5, 6, 8, 10, 15, 20],
        "min_duration_sec": 1,
        "max_native_duration_sec": 20,
        "supports_reference_images": False,
        "max_reference_images": 0,
        "supports_first_last_frame": False,
        "supports_audio": False,
        "price_per_sec_usd": {"default": 0.08, "480p": 0.08, "720p": 0.08, "1080p": 0.08},
        "pricing_summary": "$0.08/sec",
        "estimated_seconds_per_unit": 55,
    },
    "veo-3.1-lite-generate-preview": {
        "name": "Veo 3.1 Lite",
        "upstream": "Gemini",
        "supported_modes": ["text-to-video", "image-to-video"],
        "aspect_ratios": ["9:16", "16:9"],
        "video_resolutions": ["720p", "1080p"],
        "native_durations_sec": [4, 6, 8],
        "min_duration_sec": 4,
        "max_native_duration_sec": 8,
        "supports_reference_images": True,
        "max_reference_images": 1,
        "supports_first_last_frame": False,
        "supports_audio": False,
        "price_per_sec_usd": {"720p": 0.05, "1080p": 0.08},
        "pricing_summary": "$0.05/sec (720p) • $0.08/sec (1080p)",
        "estimated_seconds_per_unit": 60,
    },
    "veo-3.1-fast-generate-preview": {
        "name": "Veo 3.1 Fast",
        "upstream": "Gemini",
        "supported_modes": ["text-to-video", "image-to-video"],
        "aspect_ratios": ["9:16", "16:9"],
        "video_resolutions": ["720p", "1080p", "4K"],
        "native_durations_sec": [4, 6, 8],
        "min_duration_sec": 4,
        "max_native_duration_sec": 8,
        "supports_reference_images": True,
        "max_reference_images": 1,
        "supports_first_last_frame": False,
        "supports_audio": False,
        "price_per_sec_usd": {"720p": 0.10, "1080p": 0.12, "4K": 0.30},
        "pricing_summary": "$0.10/sec (720p) • $0.12/sec (1080p) • $0.30/sec (4K)",
        "estimated_seconds_per_unit": 60,
    },
    "veo-3.1-generate-preview": {
        "name": "Veo 3.1",
        "upstream": "Gemini",
        "supported_modes": ["text-to-video", "image-to-video"],
        "aspect_ratios": ["9:16", "16:9"],
        "video_resolutions": ["720p", "1080p", "4K"],
        "native_durations_sec": [4, 6, 8],
        "min_duration_sec": 4,
        "max_native_duration_sec": 8,
        "supports_reference_images": True,
        "max_reference_images": 1,
        "supports_first_last_frame": False,
        "supports_audio": False,
        "price_per_sec_usd": {"720p": 0.40, "1080p": 0.40, "4K": 0.60},
        "pricing_summary": "$0.40/sec (720p/1080p) • $0.60/sec (4K)",
        "estimated_seconds_per_unit": 75,
    },
}

_EXPLABS_SIZE_MAP: dict[tuple[str, str], str] = {
    ("16:9", "480p"): "854x480",
    ("9:16", "480p"): "480x854",
    ("16:9", "720p"): "1280x720",
    ("9:16", "720p"): "720x1280",
    ("16:9", "1080p"): "1920x1080",
    ("9:16", "1080p"): "1080x1920",
    ("16:9", "4K"): "3840x2160",
    ("9:16", "4K"): "2160x3840",
}

_CACHE_LOCK = threading.Lock()
_MODELS_CACHE: dict[str, dict[str, Any]] = {}
_CREDITS_CACHE: dict[str, dict[str, Any]] = {}


def clear_explabs_caches() -> None:
    """Clear in-memory Experiential Labs discovery and credits caches (used by tests & refresh)."""
    with _CACHE_LOCK:
        _MODELS_CACHE.clear()
        _CREDITS_CACHE.clear()


def _cache_scope(settings: Settings) -> str:
    key = (settings.explabs_api_key or "").strip()
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:16] if key else "nokey"
    return f"{settings.explabs_base_url.rstrip('/')}|{digest}"


def _sanitize_error_message(message: str, settings: Settings) -> str:
    key = (settings.explabs_api_key or "").strip()
    clean = str(message)
    if key:
        clean = clean.replace(key, "[REDACTED]")
    clean = re.sub(r"xpl_[a-fA-F0-9]{12,}", "xpl_[REDACTED]", clean)
    return clean


def _get_bases(settings: Settings) -> tuple[str, str]:
    raw = (settings.explabs_base_url or "https://api.experientiallabs.ai/v1").strip().rstrip("/")
    if raw.endswith("/api/v1"):
        root = raw[: -len("/api/v1")]
        v1_base = f"{root}/v1"
    elif raw.endswith("/v1"):
        root = raw[: -len("/v1")]
        v1_base = raw
    else:
        root = raw
        v1_base = f"{root}/v1"
    return v1_base, f"{root}/api"


def _auth_headers(settings: Settings) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {settings.explabs_api_key.strip()}",
        "Accept": "application/json",
    }


def _extract_gateway_error(resp: httpx.Response, settings: Settings) -> tuple[str, str | None]:
    code: str | None = None
    msg = f"HTTP {resp.status_code}"
    try:
        body = resp.json()
        if isinstance(body, dict):
            err = body.get("error")
            if isinstance(err, dict):
                code = str(err.get("code") or "") or None
                msg = str(err.get("message") or msg)
            elif isinstance(err, str):
                msg = err
            elif body.get("detail"):
                msg = str(body["detail"])
    except Exception:
        if resp.text:
            msg = resp.text[:240]
    return _sanitize_error_message(msg, settings), code


def _nano_rates_to_usd(rates: dict[str, Any]) -> dict[str, float]:
    out: dict[str, float] = {}
    for k, v in (rates or {}).items():
        if isinstance(v, (int, float)):
            key_name = "default" if k == "" else ("4K" if k.lower() == "4k" else k)
            out[key_name] = round(float(v) / 1_000_000_000.0, 6)
    return out


def _format_pricing_summary(rates_usd: dict[str, float]) -> str:
    if not rates_usd:
        return "Credit metered"
    if "default" in rates_usd and len(rates_usd) == 1:
        return f"${rates_usd['default']:.2f}/sec"
    ordered_keys = [k for k in ("480p", "720p", "1080p", "4K", "default") if k in rates_usd]
    parts = [
        f"${rates_usd[k]:.2f}/sec" if k == "default" else f"${rates_usd[k]:.2f}/sec ({k})"
        for k in ordered_keys
    ]
    return " • ".join(parts)


def estimate_explabs_video_cost_usd(
    model_id: str,
    duration_sec: int,
    resolution: str,
    price_per_sec_usd: dict[str, float] | None = None,
) -> float:
    rates = price_per_sec_usd or EXPLABS_VIDEO_SPECS.get(model_id, {}).get("price_per_sec_usd", {})
    if not rates:
        return 0.0
    norm_res = "4K" if str(resolution).lower() == "4k" else str(resolution)
    rate = rates.get(norm_res)
    if rate is None:
        rate = rates.get("default")
    if rate is None:
        rate = min(rates.values())
    return round(float(rate) * max(1, int(duration_sec)), 4)


def resolve_explabs_video_size(aspect_ratio: str, resolution: str) -> str:
    norm_res = "4K" if str(resolution).lower() == "4k" else str(resolution)
    size = _EXPLABS_SIZE_MAP.get((aspect_ratio, norm_res))
    if not size:
        raise ValueError(
            f"Experiential Labs /v1/videos does not support {aspect_ratio} @ {resolution}. "
            "Supported aspect ratios: 9:16 and 16:9."
        )
    return size


def fetch_explabs_models(settings: Settings, force_refresh: bool = False) -> dict[str, Any]:
    """Verify key auth via GET /v1/models and enrich authorized video models via /api/models."""
    key = (settings.explabs_api_key or "").strip()
    if not key:
        return {
            "auth_status": "key_missing",
            "connected": False,
            "authorized_total": 0,
            "authorized_video_models": [],
            "error": "EXPLABS_API_KEY is not configured in services/api/.env.",
        }

    scope = _cache_scope(settings)
    now = time.monotonic()
    ttl = max(10, int(settings.explabs_catalog_ttl_sec))
    if not force_refresh:
        with _CACHE_LOCK:
            cached = _MODELS_CACHE.get(scope)
            if cached and (now - cached["ts"]) < ttl:
                return cached["data"]

    v1_base, api_base = _get_bases(settings)
    headers = _auth_headers(settings)
    try:
        with httpx.Client(timeout=15.0) as client:
            r_v1 = client.get(f"{v1_base}/models", headers=headers)
            if r_v1.status_code in (401, 403):
                msg, code = _extract_gateway_error(r_v1, settings)
                result = {
                    "auth_status": "auth_failed",
                    "connected": False,
                    "authorized_total": 0,
                    "authorized_video_models": [],
                    "error": f"Authentication failed ({code or r_v1.status_code}): {msg}",
                }
                with _CACHE_LOCK:
                    _MODELS_CACHE[scope] = {"ts": now, "data": result}
                return result
            r_v1.raise_for_status()
            v1_payload = r_v1.json()
            v1_rows = v1_payload.get("data", []) if isinstance(v1_payload, dict) else []
            v1_by_id = {
                str(row["id"]): row for row in v1_rows if isinstance(row, dict) and row.get("id")
            }

            # Optional public metadata lookup to keep live pricing & modalities fresh
            pub_by_slug: dict[str, dict[str, Any]] = {}
            try:
                r_pub = client.get(
                    f"{api_base}/models",
                    params={"limit": 1000},
                    headers={"Accept": "application/json"},
                    timeout=15.0,
                )
                if r_pub.status_code == 200:
                    for row in r_pub.json().get("models", []):
                        slug = (row.get("model") or {}).get("slug")
                        if slug:
                            pub_by_slug[str(slug)] = row
            except Exception:
                pass
    except Exception as exc:
        return {
            "auth_status": "auth_failed",
            "connected": False,
            "authorized_total": 0,
            "authorized_video_models": [],
            "error": _sanitize_error_message(
                f"Failed to contact Experiential Labs /v1/models: {exc}", settings
            ),
        }

    authorized_video_models: list[dict[str, Any]] = []
    # Preserve documented order for known models, plus any newly authorized catalog video slugs
    candidate_slugs = list(EXPLABS_VIDEO_SPECS.keys())
    for slug, row in pub_by_slug.items():
        out_mods = (row.get("model") or {}).get("output_modalities") or []
        if "video" in out_mods and slug not in candidate_slugs:
            candidate_slugs.append(slug)

    for slug in candidate_slugs:
        if slug not in v1_by_id:
            continue
        base_spec = dict(EXPLABS_VIDEO_SPECS.get(slug, {}))
        pub_row = pub_by_slug.get(slug, {})
        pub_model = pub_row.get("model") or {}
        v1_item = v1_by_id[slug]

        # Extract live pricing from /v1/models or public /api/models providers
        rates_usd: dict[str, float] = dict(base_spec.get("price_per_sec_usd") or {})
        v1_units = ((v1_item.get("pricing") or {}).get("units")) or {}
        if v1_units.get("kind") == "video_second" and v1_units.get("rates"):
            rates_usd = _nano_rates_to_usd(v1_units["rates"])
        else:
            for p in pub_row.get("providers") or []:
                up = p.get("unit_prices") or {}
                if p.get("status") == "active" and up.get("kind") == "video_second" and up.get("rates"):
                    rates_usd = _nano_rates_to_usd(up["rates"])
                    break

        in_mods = pub_model.get("input_modalities") or v1_item.get("input_modalities") or []
        supports_image = "image" in in_mods or bool(base_spec.get("supports_reference_images"))
        modes = ["text-to-video"]
        if supports_image:
            modes.append("image-to-video")

        resolutions = list(base_spec.get("video_resolutions") or ["720p", "1080p"])
        if rates_usd and "default" not in rates_usd:
            priced_res = [r for r in ("480p", "720p", "1080p", "4K") if r in rates_usd]
            if priced_res:
                resolutions = priced_res

        authorized_video_models.append(
            {
                "id": slug,
                "name": base_spec.get("name") or pub_model.get("display_name") or slug,
                "upstream": base_spec.get("upstream") or "",
                "supported_modes": base_spec.get("supported_modes") or modes,
                "aspect_ratios": base_spec.get("aspect_ratios") or ["9:16", "16:9"],
                "video_resolutions": resolutions,
                "native_durations_sec": base_spec.get("native_durations_sec") or [4, 5, 8],
                "min_duration_sec": base_spec.get("min_duration_sec", 4),
                "max_native_duration_sec": base_spec.get("max_native_duration_sec", 8),
                "supports_reference_images": supports_image,
                "max_reference_images": 1 if supports_image else 0,
                "supports_first_last_frame": False,
                "supports_audio": False,
                "price_per_sec_usd": rates_usd,
                "pricing_summary": _format_pricing_summary(rates_usd),
                "estimated_seconds_per_unit": base_spec.get("estimated_seconds_per_unit", 50),
                "promo_free": bool(pub_row.get("promotional_listed")),
            }
        )

    result = {
        "auth_status": "connected",
        "connected": True,
        "authorized_total": len(v1_by_id),
        "authorized_video_models": authorized_video_models,
        "error": None,
    }
    with _CACHE_LOCK:
        _MODELS_CACHE[scope] = {"ts": now, "data": result}
    return result


def fetch_explabs_credits(settings: Settings, force_refresh: bool = False) -> dict[str, Any]:
    """Read Experiential Labs wallet credits via GET /api/v1/credits (read-only)."""
    key = (settings.explabs_api_key or "").strip()
    if not key:
        return {
            "ok": False,
            "total_credits": 0.0,
            "total_usage": 0.0,
            "wallet_balance_usd": None,
            "plan_tier": None,
            "error": "EXPLABS_API_KEY missing.",
        }

    scope = _cache_scope(settings)
    now = time.monotonic()
    ttl = max(5, int(settings.explabs_credits_ttl_sec))
    if not force_refresh:
        with _CACHE_LOCK:
            cached = _CREDITS_CACHE.get(scope)
            if cached and (now - cached["ts"]) < ttl:
                return cached["data"]

    _, api_base = _get_bases(settings)
    try:
        with httpx.Client(timeout=12.0) as client:
            resp = client.get(f"{api_base}/v1/credits", headers=_auth_headers(settings))
            if resp.status_code in (401, 403):
                msg, code = _extract_gateway_error(resp, settings)
                return {
                    "ok": False,
                    "auth_failed": True,
                    "total_credits": 0.0,
                    "total_usage": 0.0,
                    "wallet_balance_usd": None,
                    "plan_tier": None,
                    "error": f"Authentication failed ({code or resp.status_code}): {msg}",
                }
            resp.raise_for_status()
            payload = resp.json()
            data = payload.get("data") or {}
            total_credits = float(data.get("total_credits") or 0.0)
            total_usage = float(data.get("total_usage") or 0.0)
            balance = round(total_credits - total_usage, 6)
            plan_tier = (data.get("plan") or {}).get("tier")
            result = {
                "ok": True,
                "auth_failed": False,
                "total_credits": total_credits,
                "total_usage": total_usage,
                "wallet_balance_usd": balance,
                "plan_tier": plan_tier,
                "error": None,
            }
            with _CACHE_LOCK:
                _CREDITS_CACHE[scope] = {"ts": now, "data": result}
            return result
    except Exception as exc:
        return {
            "ok": False,
            "auth_failed": False,
            "total_credits": 0.0,
            "total_usage": 0.0,
            "wallet_balance_usd": None,
            "plan_tier": None,
            "error": _sanitize_error_message(str(exc), settings),
        }


def get_explabs_provider_state(
    settings: Settings,
    *,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Compute unified connection + billing status for Experiential Labs without dropping zero-credit orgs."""
    key = (settings.explabs_api_key or "").strip()
    if not key:
        return {
            "provider": "Experiential Labs",
            "connected": False,
            "auth_status": "key_missing",
            "billing_status": "key_missing",
            "status_label": "API key missing",
            "can_generate": False,
            "paid_providers_enabled": settings.enable_paid_providers,
            "wallet_balance_usd": None,
            "total_credits": None,
            "total_usage": None,
            "plan_tier": None,
            "authorized_total": 0,
            "authorized_video_count": 0,
            "authorized_t2v_count": 0,
            "authorized_i2v_count": 0,
            "credits_url": EXPLABS_CREDITS_URL,
            "message": "Set EXPLABS_API_KEY in services/api/.env to connect Experiential Labs.",
            "authorized_video_models": [],
        }

    mod_info = fetch_explabs_models(settings, force_refresh=force_refresh)
    if not mod_info["connected"]:
        return {
            "provider": "Experiential Labs",
            "connected": False,
            "auth_status": "auth_failed",
            "billing_status": "auth_failed",
            "status_label": "Authentication failed",
            "can_generate": False,
            "paid_providers_enabled": settings.enable_paid_providers,
            "wallet_balance_usd": None,
            "total_credits": None,
            "total_usage": None,
            "plan_tier": None,
            "authorized_total": 0,
            "authorized_video_count": 0,
            "authorized_t2v_count": 0,
            "authorized_i2v_count": 0,
            "credits_url": EXPLABS_CREDITS_URL,
            "message": mod_info.get("error") or "Experiential Labs authentication failed.",
            "authorized_video_models": [],
        }

    cred = fetch_explabs_credits(settings, force_refresh=force_refresh)
    balance = cred.get("wallet_balance_usd")
    auth_models = mod_info["authorized_video_models"]
    t2v_count = sum(1 for m in auth_models if "text-to-video" in m["supported_modes"])
    i2v_count = sum(1 for m in auth_models if "image-to-video" in m["supported_modes"])

    if not settings.enable_paid_providers:
        billing_status = "paid_disabled"
        status_label = "Connected • Paid generation disabled"
        can_generate = False
        msg = (
            f"Connected ({mod_info['authorized_total']} models, {len(auth_models)} video). "
            "Paid generation is disabled by ENABLE_PAID_PROVIDERS=false."
        )
    elif balance is not None and balance <= 0.0:
        billing_status = "insufficient_credits"
        status_label = "Connected • Insufficient credits"
        can_generate = False
        msg = (
            f"Connected ({len(auth_models)} video models), wallet balance ${balance:.2f}. "
            "Add credits before running paid video generation."
        )
    else:
        billing_status = "ready"
        status_label = "Ready to generate"
        can_generate = len(auth_models) > 0
        msg = f"Connected and ready ({len(auth_models)} video models, balance ${balance or 0.0:.2f})."

    return {
        "provider": "Experiential Labs",
        "connected": True,
        "auth_status": "connected",
        "billing_status": billing_status,
        "status_label": status_label,
        "can_generate": can_generate,
        "paid_providers_enabled": settings.enable_paid_providers,
        "wallet_balance_usd": balance if balance is not None else 0.0,
        "total_credits": cred.get("total_credits", 0.0),
        "total_usage": cred.get("total_usage", 0.0),
        "plan_tier": cred.get("plan_tier"),
        "authorized_total": mod_info["authorized_total"],
        "authorized_video_count": len(auth_models),
        "authorized_t2v_count": t2v_count,
        "authorized_i2v_count": i2v_count,
        "credits_url": EXPLABS_CREDITS_URL,
        "message": msg,
        "authorized_video_models": auth_models,
    }


def validate_explabs_video_payload(gen: dict[str, Any], spec: dict[str, Any]) -> dict[str, Any]:
    """Validate and construct a strictly compliant /v1/videos payload (never sends unsupported fields)."""
    model_id = str(gen["model_id"])
    sub_mode = str(gen.get("sub_mode") or "text-to-video")

    if sub_mode == "first-last-frame":
        raise ValueError(
            "Experiential Labs video models do not support First & Last Frame interpolation."
        )
    if sub_mode not in spec.get("supported_modes", []):
        raise ValueError(
            f"Model '{model_id}' does not support mode '{sub_mode}'."
        )

    aspect_ratio = str(gen.get("aspect_ratio") or "9:16")
    resolution = str(gen.get("resolution") or spec["video_resolutions"][0])
    if aspect_ratio not in spec.get("aspect_ratios", []):
        raise ValueError(
            f"Model '{model_id}' only supports aspect ratios {', '.join(spec['aspect_ratios'])} (got {aspect_ratio})."
        )
    if resolution not in spec.get("video_resolutions", []):
        raise ValueError(
            f"Model '{model_id}' supports resolutions {', '.join(spec['video_resolutions'])} (got {resolution})."
        )

    seconds = int(gen.get("duration_sec") or spec["native_durations_sec"][0])
    if model_id.startswith("veo-"):
        allowed_secs = spec.get("native_durations_sec", [4, 6, 8])
        if seconds not in allowed_secs:
            raise ValueError(
                f"Veo model '{model_id}' only supports durations {allowed_secs} seconds (got {seconds}s)."
            )
    else:
        min_s = int(spec.get("min_duration_sec", 1))
        max_s = int(spec.get("max_native_duration_sec", 20))
        if seconds < min_s or seconds > max_s:
            raise ValueError(
                f"Model '{model_id}' supports durations between {min_s}s and {max_s}s (got {seconds}s)."
            )

    size = resolve_explabs_video_size(aspect_ratio, resolution)
    ref_asset_id = (gen.get("settings") or {}).get("reference_asset_id")
    if sub_mode == "image-to-video":
        if not spec.get("supports_reference_images"):
            raise ValueError(f"Model '{model_id}' does not support Image-to-Video reference images.")
        if not ref_asset_id:
            raise ValueError("Image-to-Video requires an uploaded reference image.")

    return {
        "model": model_id,
        "prompt": str(gen["prompt"]).strip(),
        "seconds": str(seconds),
        "size": size,
        "reference_asset_id": ref_asset_id if sub_mode == "image-to-video" else None,
        "estimated_cost_usd": estimate_explabs_video_cost_usd(
            model_id, seconds, resolution, spec.get("price_per_sec_usd")
        ),
    }


def _load_validated_reference_image(asset_id: str) -> tuple[str, bytes, str]:
    rec = get_media_record(asset_id)
    if not rec:
        raise ValueError("Uploaded reference image not found in local media library.")
    asset, path, _ = rec
    if asset.media_kind != "image" or not path.exists():
        raise ValueError("Reference asset must be an existing image file.")
    raw = path.read_bytes()
    if len(raw) == 0 or len(raw) > MAX_REFERENCE_IMAGE_BYTES:
        raise ValueError("Reference image must be non-empty and at most 10 MiB.")
    mime = mimetypes.guess_type(path.name)[0] or "image/png"
    if mime not in {"image/jpeg", "image/png", "image/webp"}:
        raise ValueError(
            f"Unsupported reference image format '{mime}'. Experiential Labs accepts JPEG, PNG, or WebP."
        )
    return path.name, raw, mime


def execute_explabs_video_generation(
    settings: Settings,
    gen: dict[str, Any],
    *,
    progress_cb: Callable[[float | None, str, str | None], None] | None = None,
    is_cancelled_cb: Callable[[], bool] | None = None,
    poll_interval_sec: float = 3.0,
    max_wait_sec: float = 600.0,
) -> tuple[list[str], dict[str, Any]]:
    """
    Execute Experiential Labs POST /v1/videos -> GET /v1/videos/{id} -> GET /content workflow.
    Enforces ENABLE_PAID_PROVIDERS and live credit balance checks before spending credits.
    """
    if not settings.enable_paid_providers:
        raise ValueError(
            "Experiential Labs paid video generation is disabled by ENABLE_PAID_PROVIDERS=false."
        )
    if not (settings.explabs_api_key or "").strip():
        raise ValueError("EXPLABS_API_KEY is not configured in services/api/.env.")

    state = get_explabs_provider_state(settings, force_refresh=True)
    if not state["connected"]:
        raise ValueError(state["message"])

    model_id = str(gen["model_id"])
    auth_by_id = {m["id"]: m for m in state["authorized_video_models"]}
    spec = auth_by_id.get(model_id)
    if not spec:
        raise ValueError(
            f"Video model '{model_id}' is not authorized for your Experiential Labs API key."
        )

    validated = validate_explabs_video_payload(gen, spec)
    est_cost = validated["estimated_cost_usd"]
    balance = float(state.get("wallet_balance_usd") or 0.0)
    if balance < est_cost or balance <= 0.0:
        raise ValueError(
            f"Insufficient Experiential Labs wallet credits: ${balance:.2f} available, "
            f"${est_cost:.2f} estimated for {validated['seconds']}s on {spec['name']}. "
            f"Add credits at {EXPLABS_CREDITS_URL}."
        )

    v1_base, api_base = _get_bases(settings)
    headers = _auth_headers(settings)
    ref_id = validated["reference_asset_id"]
    create_body = {
        "model": validated["model"],
        "prompt": validated["prompt"],
        "seconds": validated["seconds"],
        "size": validated["size"],
    }

    with httpx.Client(timeout=60.0) as client:
        if ref_id:
            fname, img_bytes, mime = _load_validated_reference_image(ref_id)
            resp = client.post(
                f"{v1_base}/videos",
                headers=headers,
                data=create_body,
                files={"input_reference": (fname, img_bytes, mime)},
            )
        else:
            resp = client.post(f"{v1_base}/videos", headers=headers, json=create_body)

        if resp.status_code >= 400:
            msg, code = _extract_gateway_error(resp, settings)
            raise httpx.HTTPStatusError(
                f"Experiential Labs error ({code or resp.status_code}): {msg}",
                request=resp.request,
                response=resp,
            )

        req_id = resp.headers.get("x-request-id")
        job_data = resp.json()
        video_id = str(job_data.get("id") or "").strip()
        if not video_id:
            raise RuntimeError("Experiential Labs POST /v1/videos did not return a video job ID.")

        if progress_cb:
            init_prog = job_data.get("progress")
            progress_cb(
                float(init_prog) if init_prog is not None else 0.0,
                f"Experiential Labs: {job_data.get('status', 'queued')}",
                video_id,
            )

        deadline = time.monotonic() + max_wait_sec
        status = str(job_data.get("status") or "queued")
        while status in {"queued", "in_progress"}:
            if is_cancelled_cb and is_cancelled_cb():
                raise InterruptedError("Generation cancelled by user.")
            if time.monotonic() >= deadline:
                raise TimeoutError(
                    f"Experiential Labs video job {video_id} timed out after {int(max_wait_sec)}s."
                )
            time.sleep(poll_interval_sec)
            if is_cancelled_cb and is_cancelled_cb():
                raise InterruptedError("Generation cancelled by user.")

            poll_resp = client.get(f"{v1_base}/videos/{video_id}", headers=headers)
            if poll_resp.status_code >= 400:
                msg, code = _extract_gateway_error(poll_resp, settings)
                raise httpx.HTTPStatusError(
                    f"Experiential Labs status check failed ({code or poll_resp.status_code}): {msg}",
                    request=poll_resp.request,
                    response=poll_resp,
                )
            job_data = poll_resp.json()
            status = str(job_data.get("status") or "queued")
            prog_val = job_data.get("progress")
            if progress_cb:
                progress_cb(
                    float(prog_val) if prog_val is not None else None,
                    f"Experiential Labs: {status}"
                    + (f" ({int(prog_val)}%)" if prog_val is not None else ""),
                    video_id,
                )

        if status == "failed":
            err = job_data.get("error") or {}
            if isinstance(err, dict):
                err_msg = err.get("message") or err.get("code") or "Video generation failed."
            else:
                err_msg = str(err)
            raise RuntimeError(_sanitize_error_message(str(err_msg), settings))

        if status != "completed":
            raise RuntimeError(f"Unexpected Experiential Labs video job status '{status}'.")

        content_resp = client.get(
            f"{v1_base}/videos/{video_id}/content",
            headers=headers,
            params={"variant": "video"},
            timeout=120.0,
        )
        if content_resp.status_code >= 400:
            msg, code = _extract_gateway_error(content_resp, settings)
            raise httpx.HTTPStatusError(
                f"Experiential Labs download failed ({code or content_resp.status_code}): {msg}",
                request=content_resp.request,
                response=content_resp,
            )
        mp4_bytes = content_resp.content
        if not mp4_bytes:
            raise RuntimeError("Experiential Labs returned an empty video payload.")

        actual_cost_usd: float | None = None
        if req_id:
            try:
                cost_resp = client.get(
                    f"{api_base}/v1/generation",
                    headers=headers,
                    params={"id": req_id},
                    timeout=10.0,
                )
                if cost_resp.status_code == 200:
                    total_c = (cost_resp.json().get("data") or {}).get("total_cost")
                    if total_c is not None:
                        actual_cost_usd = float(total_c)
            except Exception:
                pass

    ensure_storage_dirs()
    aid = uuid.uuid4().hex[:12]
    out_path = UPLOADS_DIR / f"{aid}.mp4"
    out_path.write_bytes(mp4_bytes)
    asset = register_media_file(
        file_path=out_path,
        original_filename=f"explabs_{model_id}_{gen['id']}.mp4",
        media_kind="video",
        source_type="ai_history",
        asset_id=aid,
    )
    meta = {
        "external_job_id": video_id,
        "gateway_request_id": req_id,
        "actual_cost_usd": actual_cost_usd if actual_cost_usd is not None else est_cost,
        "size": validated["size"],
        "seconds": validated["seconds"],
    }
    return [asset.id], meta
