from __future__ import annotations

import hashlib
import json
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.models.capabilities import build_model_registry
from app.services.ai_providers import build_stitch_segments, execute_provider_adapter
from app.services.ffmpeg_renderer import (
    cancel_render_job,
    list_render_jobs,
    reconcile_interrupted_renders,
    retry_render_job,
)
from app.services.media_storage import delete_media_asset, get_media_record
from app.services.quota_manager import (
    check_local_free_limit,
    is_quota_error,
    mark_provider_quota_exhausted,
)
from app.services.studio_db import (
    find_active_duplicate_generation,
    find_generation_by_idempotency_key,
    get_generation,
    insert_generation,
    list_generations,
    mark_stale_generations_failed,
    update_generation,
)

_POOL_LOCK = threading.Lock()
_EXECUTOR: ThreadPoolExecutor | None = None
_ACTIVE_FLAGS: dict[str, dict[str, Any]] = {}


def _get_executor(settings: Settings) -> ThreadPoolExecutor:
    global _EXECUTOR
    with _POOL_LOCK:
        if _EXECUTOR is None:
            workers = max(1, int(settings.max_concurrent_generations))
            _EXECUTOR = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="studio3d-gen")
        return _EXECUTOR


def _compute_dedupe_signature(payload: dict[str, Any]) -> str:
    canonical = json.dumps(
        {
            "project_id": payload.get("project_id") or "",
            "primary_mode": payload.get("primary_mode", "image"),
            "sub_mode": payload.get("sub_mode", "text-to-image"),
            "model_id": payload.get("model_id", ""),
            "prompt": (payload.get("prompt") or "").strip(),
            "negative_prompt": (payload.get("negative_prompt") or "").strip(),
            "aspect_ratio": payload.get("aspect_ratio", "16:9"),
            "resolution": payload.get("resolution", "1080p"),
            "duration_sec": int(payload.get("duration_sec", 5)),
            "quantity": int(payload.get("quantity", 1)),
            "seed": int(payload.get("seed", 0)),
            "settings": payload.get("settings") or {},
        },
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]


def _is_cancelled(gen_id: str) -> bool:
    with _POOL_LOCK:
        return bool(_ACTIVE_FLAGS.get(gen_id, {}).get("cancelled", False))


def _generation_worker(gen_id: str, settings: Settings) -> None:
    try:
        gen = get_generation(gen_id)
        if not gen:
            return
        if _is_cancelled(gen_id) or gen["status"] == "cancelled":
            update_generation(gen_id, status="cancelled", progress_pct=None, stage="Cancelled by user")
            return

        # Re-check provider quota/cooldown cleanly right before calling provider
        allowed, limit_reason = check_local_free_limit(gen["provider"], settings)
        if not allowed:
            update_generation(
                gen_id,
                status="quota_exhausted",
                progress_pct=None,
                stage="Quota exhausted / cooldown active",
                error=limit_reason,
            )
            return

        max_attempts = max(1, int(gen.get("max_attempts", settings.generation_max_attempts)))
        start_attempt = max(1, int(gen.get("attempt", 1)))
        deadline = time.monotonic() + max(15, int(settings.generation_timeout_sec))

        for attempt_num in range(start_attempt, max_attempts + 1):
            if _is_cancelled(gen_id):
                update_generation(gen_id, status="cancelled", progress_pct=None, stage="Cancelled by user")
                return
            if time.monotonic() >= deadline:
                update_generation(
                    gen_id,
                    status="failed",
                    progress_pct=None,
                    stage="Generation timed out",
                    error=f"Generation timed out after {settings.generation_timeout_sec}s limit.",
                )
                return

            update_generation(
                gen_id,
                status="processing",
                progress_pct=None,
                attempt=attempt_num,
                stage=f"Processing via {gen['provider']}"
                + (f" (retry {attempt_num}/{max_attempts})" if attempt_num > 1 else ""),
            )

            try:
                def _on_progress(pct: float | None, stage: str, ext_id: str | None) -> None:
                    update_generation(
                        gen_id,
                        progress_pct=pct,
                        stage=stage,
                        **({"external_job_id": ext_id} if ext_id else {}),
                    )

                asset_ids = execute_provider_adapter(
                    gen,
                    settings,
                    progress_cb=_on_progress,
                    is_cancelled_cb=lambda: _is_cancelled(gen_id),
                )
                if _is_cancelled(gen_id):
                    for aid in asset_ids:
                        delete_media_asset(aid)
                    update_generation(
                        gen_id,
                        status="cancelled",
                        progress_pct=None,
                        stage="Cancelled by user",
                    )
                    return

                if not asset_ids and gen.get("primary_mode") != "subtitle":
                    raise RuntimeError("Provider returned no media outputs.")

                update_generation(
                    gen_id,
                    status="completed",
                    progress_pct=100.0,
                    stage="Completed",
                    error=None,
                    output_asset_ids=asset_ids,
                )
                return

            except InterruptedError:
                update_generation(gen_id, status="cancelled", progress_pct=None, stage="Cancelled by user")
                return

            except Exception as exc:  # noqa: BLE001
                if _is_cancelled(gen_id):
                    update_generation(gen_id, status="cancelled", progress_pct=None, stage="Cancelled by user")
                    return

                # Never retry quota / rate-limit errors (prevents retry loops)
                if is_quota_error(exc):
                    hdrs = exc.response.headers if isinstance(exc, httpx.HTTPStatusError) else None
                    until_iso = mark_provider_quota_exhausted(
                        gen["provider"],
                        str(exc)[:240],
                        headers=hdrs,
                        default_cooldown_sec=settings.default_quota_cooldown_sec,
                    )
                    update_generation(
                        gen_id,
                        status="quota_exhausted",
                        progress_pct=None,
                        stage="Quota exhausted",
                        error=f"{exc} Cooldown active until {until_iso}.",
                    )
                    return

                # Non-retryable client/policy errors (4xx except 429, or ValueError)
                if isinstance(exc, ValueError) or (
                    isinstance(exc, httpx.HTTPStatusError) and 400 <= exc.response.status_code < 500
                ):
                    update_generation(
                        gen_id,
                        status="failed",
                        progress_pct=None,
                        stage="Provider error",
                        error=str(exc),
                    )
                    return

                # Bounded exponential backoff only for transient 5xx / timeout errors
                if attempt_num < max_attempts and time.monotonic() + 2.0 < deadline:
                    time.sleep(min(4.0, 1.5 * attempt_num))
                    continue

                update_generation(
                    gen_id,
                    status="failed",
                    progress_pct=None,
                    stage="Provider error",
                    error=str(exc),
                )
                return
    finally:
        with _POOL_LOCK:
            ev = _ACTIVE_FLAGS.get(gen_id, {}).get("done_event")
            _ACTIVE_FLAGS.pop(gen_id, None)
        if ev:
            ev.set()


def submit_generation_job(payload: dict[str, Any], settings: Settings) -> dict[str, Any]:
    catalog = {m.id: m for m in build_model_registry(settings)}
    model = catalog.get(payload["model_id"])
    if not model:
        raise ValueError(f"Unknown model '{payload['model_id']}'.")
    if payload["sub_mode"] not in model.supported_modes:
        raise ValueError(
            f"Model '{model.name}' does not support generation mode '{payload['sub_mode']}'."
        )

    # Idempotency & active duplicate guard
    idem_key = (payload.get("idempotency_key") or "").strip() or None
    if idem_key:
        existing_idem = find_generation_by_idempotency_key(idem_key)
        if existing_idem:
            existing_idem["deduplicated"] = True
            return existing_idem

    dedupe_sig = _compute_dedupe_signature(payload)
    existing_active = find_active_duplicate_generation(dedupe_sig)
    if existing_active:
        existing_active["deduplicated"] = True
        return existing_active

    gen_id = f"gen_{uuid.uuid4().hex[:10]}"
    qty = min(model.max_quantity, max(1, int(payload.get("quantity", 1))))
    stitch_plan = (
        build_stitch_segments(model, int(payload.get("duration_sec", 5)))
        if payload["primary_mode"] == "video"
        else []
    )

    base_record = {
        "id": gen_id,
        "project_id": payload.get("project_id"),
        "primary_mode": payload["primary_mode"],
        "sub_mode": payload["sub_mode"],
        "model_id": model.id,
        "provider": model.provider,
        "prompt": payload["prompt"],
        "negative_prompt": payload.get("negative_prompt", ""),
        "aspect_ratio": payload.get("aspect_ratio", "16:9"),
        "resolution": payload.get("resolution", "1080p"),
        "duration_sec": payload.get("duration_sec", 5),
        "fps": payload.get("fps", 24),
        "thinking_level": payload.get("thinking_level", "medium"),
        "quantity": qty,
        "seed": payload.get("seed", 0),
        "stitch_plan": stitch_plan,
        "character_id": payload.get("character_id"),
        "settings": payload.get("settings", {}),
        "attempt": 1,
        "max_attempts": max(1, int(settings.generation_max_attempts)),
        "idempotency_key": idem_key,
        "dedupe_signature": dedupe_sig,
    }

    if model.disabled_by_policy or not model.configured or (
        model.provider == "Experiential Labs" and not model.can_generate
    ):
        if model.provider == "Experiential Labs":
            stage_label = (
                "Paid generation disabled by policy"
                if model.disabled_by_policy
                else "Insufficient Experiential Labs credits"
                if model.provider_status == "insufficient_credits"
                else "Experiential Labs authentication required"
            )
        else:
            stage_label = (
                "Paid provider disabled by policy"
                if model.disabled_by_policy
                else "Provider key not configured"
            )
        return insert_generation(
            {
                **base_record,
                "status": "configuration_required",
                "progress_pct": None,
                "stage": stage_label,
                "error": model.configuration_hint,
            }
        )

    allowed, quota_msg = check_local_free_limit(model.provider, settings)
    if not allowed:
        return insert_generation(
            {
                **base_record,
                "status": "quota_exhausted",
                "progress_pct": None,
                "stage": "Quota exhausted / cooldown active",
                "error": quota_msg,
            }
        )

    record = insert_generation(
        {
            **base_record,
            "status": "queued",
            "progress_pct": None,
            "stage": "Queued",
        }
    )
    _enqueue_existing_generation(gen_id, settings)
    return record


def _enqueue_existing_generation(gen_id: str, settings: Settings) -> None:
    with _POOL_LOCK:
        _ACTIVE_FLAGS[gen_id] = {
            "cancelled": False,
            "done_event": threading.Event(),
        }
    _get_executor(settings).submit(_generation_worker, gen_id, settings)


def cancel_generation_job(gen_id: str) -> dict[str, Any] | None:
    gen = get_generation(gen_id)
    if not gen:
        return None
    if gen["status"] not in ("queued", "processing", "running"):
        return gen
    with _POOL_LOCK:
        entry = _ACTIVE_FLAGS.setdefault(gen_id, {"cancelled": True, "done_event": threading.Event()})
        entry["cancelled"] = True
    return update_generation(gen_id, status="cancelled", progress_pct=None, stage="Cancelled by user")


def retry_generation_job(gen_id: str, settings: Settings) -> dict[str, Any] | None:
    prev = get_generation(gen_id)
    if not prev:
        return None
    if prev["status"] in ("queued", "processing", "running"):
        return prev

    allowed, quota_msg = check_local_free_limit(prev["provider"], settings)
    if not allowed:
        return update_generation(
            gen_id,
            status="quota_exhausted",
            progress_pct=None,
            stage="Quota exhausted / cooldown active",
            error=quota_msg,
        )

    updated = update_generation(
        gen_id,
        status="queued",
        progress_pct=None,
        stage="Queued for retry",
        error=None,
        attempt=1,
    )
    _enqueue_existing_generation(gen_id, settings)
    return updated


def _resolve_gen_thumbnail(gen: dict[str, Any]) -> tuple[str | None, str | None]:
    outputs = gen.get("output_asset_ids") or []
    if outputs:
        rec = get_media_record(outputs[0])
        if rec:
            if rec[0].media_kind == "audio":
                return None, rec[0].media_url
            return rec[0].thumbnail_url or rec[0].media_url, rec[0].media_url
    ref_id = (gen.get("settings") or {}).get("reference_asset_id")
    if ref_id:
        rec = get_media_record(ref_id)
        if rec:
            return rec[0].thumbnail_url or rec[0].media_url, None
    return None, None


def list_unified_queue() -> list[dict[str, Any]]:
    """Aggregate AI generations and FFmpeg render jobs into one unified persistent queue."""
    items: list[dict[str, Any]] = []

    for gen in list_generations():
        thumb_url, download_url = _resolve_gen_thumbnail(gen)
        raw_status = gen["status"]
        norm_status = "processing" if raw_status == "running" else raw_status
        if gen.get("primary_mode") == "subtitle" and norm_status == "completed":
            download_url = f"/api/v1/subtitles/jobs/{gen['id']}/download?format=srt"
        items.append(
            {
                "job_id": gen["id"],
                "source": "ai_generation",
                "job_type": gen["sub_mode"],
                "primary_mode": gen["primary_mode"],
                "title": gen["prompt"],
                "provider": gen["provider"],
                "model_id": gen["model_id"],
                "project_id": gen.get("project_id"),
                "status": norm_status,
                "progress_pct": gen.get("progress_pct"),
                "stage": gen.get("stage", ""),
                "error": gen.get("error"),
                "attempt": gen.get("attempt", 1),
                "max_attempts": gen.get("max_attempts", 2),
                "thumbnail_url": thumb_url,
                "output_asset_ids": gen.get("output_asset_ids", []),
                "output_url": download_url,
                "output_size_bytes": 0,
                "created_at": gen["created_at"],
                "updated_at": gen["updated_at"],
            }
        )

    for rnd in list_render_jobs():
        thumb_url = None
        if rnd.output_asset_id:
            rec = get_media_record(rnd.output_asset_id)
            if rec:
                thumb_url = rec[0].thumbnail_url
        norm_status = "processing" if rnd.status == "running" else rnd.status
        items.append(
            {
                "job_id": rnd.job_id,
                "source": "ffmpeg_render",
                "job_type": f"ffmpeg-{rnd.export_format}",
                "primary_mode": "video",
                "title": rnd.project_name,
                "provider": "Studio3D FFmpeg",
                "model_id": f"ffmpeg-{rnd.export_format}",
                "project_id": None,
                "status": norm_status,
                "progress_pct": rnd.progress_pct,
                "stage": rnd.current_stage,
                "error": rnd.error,
                "attempt": 1,
                "max_attempts": 1,
                "thumbnail_url": thumb_url,
                "output_asset_ids": [rnd.output_asset_id] if rnd.output_asset_id else [],
                "output_url": rnd.output_url,
                "output_size_bytes": rnd.output_size_bytes,
                "created_at": rnd.created_at,
                "updated_at": rnd.updated_at,
            }
        )

    items.sort(key=lambda x: x["created_at"], reverse=True)
    return items


def cancel_unified_job(job_id: str) -> dict[str, Any] | None:
    if job_id.startswith("rnd_"):
        st = cancel_render_job(job_id)
        return st.model_dump() if st else None
    return cancel_generation_job(job_id)


def retry_unified_job(job_id: str, settings: Settings) -> dict[str, Any] | None:
    if job_id.startswith("rnd_"):
        st = retry_render_job(job_id)
        return st.model_dump() if st else None
    return retry_generation_job(job_id, settings)


def reconcile_all_jobs_on_startup() -> None:
    reconcile_interrupted_renders()
    queued_gen_ids = mark_stale_generations_failed()
    if queued_gen_ids:
        settings = get_settings()
        for gid in queued_gen_ids:
            _enqueue_existing_generation(gid, settings)
