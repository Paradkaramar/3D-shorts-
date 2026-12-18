from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from app.core.config import Settings
from app.services.studio_db import (
    clear_provider_cooldown,
    get_provider_cooldown,
    get_provider_usage_today,
    record_provider_usage,
    set_provider_cooldown,
)


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def is_quota_error(exc: Exception | str) -> bool:
    """Detect HTTP 429, rate-limit, daily Neuron cap, or exhausted free quota errors."""
    if isinstance(exc, httpx.HTTPStatusError):
        if exc.response.status_code == 429:
            return True
        text = (exc.response.text or "").lower()
        return any(
            kw in text
            for kw in (
                "rate_limit",
                "rate limit",
                "quota",
                "resource_exhausted",
                "too many requests",
                "neurons",
                "daily limit",
                "3036",
                "4006",
            )
        )
    msg = str(exc).lower()
    return any(
        kw in msg
        for kw in (
            "429",
            "too many requests",
            "rate limit",
            "rate_limit",
            "quota",
            "resource_exhausted",
            "neurons",
            "daily limit",
            "cooldown",
        )
    )


def extract_retry_after_seconds(headers: httpx.Headers | None, default_sec: int = 60) -> int:
    if not headers:
        return default_sec
    raw = headers.get("retry-after") or headers.get("x-ratelimit-reset-requests")
    if not raw:
        return default_sec
    raw = raw.strip()
    try:
        return max(5, min(3600, int(float(raw))))
    except ValueError:
        if raw.endswith("s"):
            try:
                return max(5, min(3600, int(float(raw[:-1]))))
            except ValueError:
                return default_sec
    return default_sec


def extract_remaining_quota_hint(headers: httpx.Headers | None) -> str | None:
    """Return reliable upstream remaining-request header string ONLY when actually sent."""
    if not headers:
        return None
    for key in (
        "x-ratelimit-remaining-requests",
        "x-ratelimit-remaining",
        "ratelimit-remaining",
    ):
        val = headers.get(key)
        if val is not None and val.strip():
            return f"{val.strip()} requests remaining (upstream header)"
    return None


def is_provider_on_cooldown(provider: str) -> tuple[bool, str | None, str | None]:
    """Check whether provider has an active cooldown; clears expired cooldowns cleanly."""
    cd = get_provider_cooldown(provider)
    if not cd or not cd.get("cooldown_until"):
        return False, None, None
    try:
        until_dt = datetime.fromisoformat(cd["cooldown_until"])
    except ValueError:
        clear_provider_cooldown(provider)
        return False, None, None
    if _now_utc() >= until_dt:
        clear_provider_cooldown(provider)
        return False, None, None
    return True, cd["cooldown_until"], cd.get("reason") or "Provider rate limit / quota cooldown active."


def check_local_free_limit(provider: str, settings: Settings) -> tuple[bool, str | None]:
    """Check locally tracked free usage guard before calling provider APIs."""
    on_cd, until, reason = is_provider_on_cooldown(provider)
    if on_cd:
        return False, f"{provider} is in cooldown until {until}: {reason}"

    if provider == "Cloudflare Workers AI" and settings.cloudflare_daily_neuron_limit > 0:
        usage = get_provider_usage_today(provider)
        if usage["units_estimated"] >= settings.cloudflare_daily_neuron_limit:
            until_iso = (_now_utc().replace(hour=23, minute=59, second=59)).isoformat()
            msg = (
                f"Estimated daily Cloudflare free quota reached "
                f"({usage['units_estimated']}/{settings.cloudflare_daily_neuron_limit} estimated Neurons)."
            )
            set_provider_cooldown(provider, "quota_exhausted", until_iso, msg)
            return False, msg

    return True, None


def mark_provider_quota_exhausted(
    provider: str,
    reason: str,
    headers: httpx.Headers | None = None,
    default_cooldown_sec: int = 60,
) -> str:
    sec = extract_retry_after_seconds(headers, default_cooldown_sec)
    until_iso = (_now_utc() + timedelta(seconds=sec)).isoformat()
    hint = extract_remaining_quota_hint(headers)
    set_provider_cooldown(provider, "quota_exhausted", until_iso, reason, remaining_hint=hint)
    return until_iso


def record_successful_provider_call(
    provider: str,
    units_estimated: int = 0,
    headers: httpx.Headers | None = None,
) -> None:
    record_provider_usage(provider, requests=1, units_estimated=units_estimated)
    hint = extract_remaining_quota_hint(headers)
    if hint:
        set_provider_cooldown(provider, "ready", None, "", remaining_hint=hint)


def estimate_cloudflare_neurons(model_id: str, quantity: int = 1, char_count: int = 0) -> int:
    # Conservative rough estimate for local safety tracking only; clearly labeled estimated in UI
    if "aura" in model_id:
        chars = max(50, char_count or 150)
        return max(100, int((chars / 1000.0) * 1364))
    per_unit = 180 if "schnell" in model_id else 260
    return per_unit * max(1, quantity)


def get_all_provider_quotas(settings: Settings) -> list[dict[str, Any]]:
    """Return structured free provider usage & availability summaries without exposing credentials."""
    has_cf = bool(settings.cloudflare_account_id.strip() and settings.cloudflare_api_token.strip())
    has_groq = bool(settings.groq_api_key.strip())
    has_gemini = bool(settings.google_ai_api_key.strip())

    entries = [
        {
            "id": "pollinations",
            "provider": "Pollinations",
            "tier": "Free (Keyless / Tiered Token)",
            "configured": settings.pollinations_enabled,
            "quota_label": "Rate-limited per IP / token",
            "unit_label": "requests",
            "daily_limit_estimated": None,
        },
        {
            "id": "cloudflare",
            "provider": "Cloudflare Workers AI",
            "tier": "Free Daily Quota",
            "configured": has_cf,
            "quota_label": f"10,000 free Neurons/day (account limit; locally tracked usage is estimated)",
            "unit_label": "estimated Neurons",
            "daily_limit_estimated": settings.cloudflare_daily_neuron_limit,
        },
        {
            "id": "groq",
            "provider": "Groq Free LLM",
            "tier": "Free Tier",
            "configured": has_groq,
            "quota_label": "Per-minute & daily request limits",
            "unit_label": "requests",
            "daily_limit_estimated": None,
        },
        {
            "id": "gemini",
            "provider": "Google Gemini Free",
            "tier": "Free Tier (Text)",
            "configured": has_gemini,
            "quota_label": "Free RPM / RPD (Gemini text only; paid Veo/Imagen disabled)",
            "unit_label": "requests",
            "daily_limit_estimated": None,
        },
    ]

    result: list[dict[str, Any]] = []
    for item in entries:
        prov = item["provider"]
        usage = get_provider_usage_today(prov)
        on_cd, until, reason = is_provider_on_cooldown(prov)
        cd_row = get_provider_cooldown(prov)
        status = "unconfigured"
        if item["configured"]:
            status = "quota_exhausted" if on_cd else "ready"
        result.append(
            {
                "id": item["id"],
                "provider": prov,
                "tier": item["tier"],
                "configured": item["configured"],
                "status": status,
                "requests_today": usage["request_count"],
                "units_estimated_today": usage["units_estimated"],
                "usage_is_estimated": True,
                "daily_limit_estimated": item["daily_limit_estimated"],
                "remaining_quota_reliable": cd_row["remaining_hint"] if (cd_row and cd_row.get("remaining_hint")) else None,
                "cooldown_until": until if on_cd else None,
                "cooldown_reason": reason if on_cd else None,
                "quota_label": item["quota_label"],
                "last_used_at": usage["last_used_at"],
            }
        )
    if settings.explabs_api_key.strip():
        from app.services.explabs_gateway import get_explabs_provider_state

        explabs_st = get_explabs_provider_state(settings)
        explabs_usage = get_provider_usage_today("Experiential Labs")
        result.append(
            {
                "id": "explabs",
                "provider": "Experiential Labs",
                "tier": f"Credit Gateway (${explabs_st.get('wallet_balance_usd') or 0.0:.2f} balance)",
                "configured": explabs_st["connected"],
                "status": explabs_st["billing_status"],
                "requests_today": explabs_usage["request_count"],
                "units_estimated_today": explabs_usage["units_estimated"],
                "usage_is_estimated": False,
                "daily_limit_estimated": None,
                "remaining_quota_reliable": f"${explabs_st.get('wallet_balance_usd') or 0.0:.2f} USD",
                "cooldown_until": None,
                "cooldown_reason": None if explabs_st["can_generate"] else explabs_st["message"],
                "quota_label": explabs_st["status_label"],
                "last_used_at": explabs_usage["last_used_at"],
            }
        )

    return result
