from __future__ import annotations

import json
import uuid
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.explabs_gateway import (
    clear_explabs_caches,
    execute_explabs_video_generation,
    get_explabs_provider_state,
    validate_explabs_video_payload,
)
from app.services.media_storage import (
    UPLOADS_DIR,
    delete_media_asset,
    ensure_storage_dirs,
    register_media_file,
)


@pytest.fixture(autouse=True)
def _reset_caches() -> None:
    clear_explabs_caches()


def _mock_transport(
    *,
    v1_status: int = 200,
    v1_ids: list[str] | None = None,
    balance_credits: float = 0.0,
    balance_used: float = 0.0,
    captured_posts: list[dict[str, Any]] | None = None,
    poll_states: list[tuple[str, int]] | None = None,
) -> httpx.MockTransport:
    poll_iter = iter(poll_states or [("in_progress", 45), ("completed", 100)])
    ids = v1_ids or [
        "grok-imagine-video-1.5-lite",
        "grok-imagine-video",
        "grok-imagine-video-1.5",
        "veo-3.1-lite-generate-preview",
        "veo-3.1-fast-generate-preview",
        "veo-3.1-generate-preview",
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "GET" and path == "/v1/models":
            if v1_status != 200:
                return httpx.Response(
                    v1_status,
                    json={"error": {"message": "Invalid API key xpl_0123456789abcdef0123456789", "code": "invalid_key"}},
                )
            return httpx.Response(200, json={"object": "list", "data": [{"id": i, "object": "model"} for i in ids]})

        if request.method == "GET" and path == "/api/models":
            return httpx.Response(200, json={"models": []})

        if request.method == "GET" and path == "/api/v1/credits":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "total_credits": balance_credits,
                        "total_usage": balance_used,
                        "plan": {"tier": "free"},
                    }
                },
            )

        if request.method == "POST" and path == "/v1/videos":
            ctype = request.headers.get("content-type", "")
            raw = request.content
            if captured_posts is not None:
                captured_posts.append({"ctype": ctype, "body_text": raw.decode("utf-8", errors="ignore")})
            return httpx.Response(
                200,
                headers={"x-request-id": "req_mock_vid_1"},
                json={"id": "video_mock_123", "object": "video", "status": "queued", "progress": 0},
            )

        if request.method == "GET" and path == "/v1/videos/video_mock_123":
            st, prog = next(poll_iter, ("completed", 100))
            return httpx.Response(200, json={"id": "video_mock_123", "status": st, "progress": prog})

        if request.method == "GET" and path == "/v1/videos/video_mock_123/content":
            return httpx.Response(200, content=b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")

        if request.method == "GET" and path == "/api/v1/generation":
            return httpx.Response(200, json={"data": {"total_cost": 0.10}})

        return httpx.Response(404, json={"error": {"message": f"Unexpected mock route {path}"}})

    return httpx.MockTransport(handler)


def test_explabs_missing_key_makes_no_network_calls() -> None:
    settings = Settings(_env_file=None, explabs_api_key="")
    state = get_explabs_provider_state(settings)
    assert state["connected"] is False
    assert state["auth_status"] == "key_missing"
    assert state["billing_status"] == "key_missing"
    assert state["authorized_video_models"] == []


def test_explabs_auth_failure_redacts_secret_and_marks_disconnected(monkeypatch: pytest.MonkeyPatch) -> None:
    transport = _mock_transport(v1_status=401)
    orig_client = httpx.Client

    def _patched_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", _patched_client)
    settings = Settings(_env_file=None, explabs_api_key="xpl_secret_test_key_1234567890abcdef")
    state = get_explabs_provider_state(settings, force_refresh=True)
    assert state["connected"] is False
    assert state["auth_status"] == "auth_failed"
    assert "xpl_secret_test_key" not in state["message"]
    assert "[REDACTED]" in state["message"]


def test_explabs_zero_credits_stays_connected_and_lists_exact_6_t2v_3_i2v(monkeypatch: pytest.MonkeyPatch) -> None:
    transport = _mock_transport(v1_status=200, balance_credits=0.0, balance_used=0.0)
    orig_client = httpx.Client

    def _patched_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", _patched_client)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        explabs_api_key="xpl_mock_key_0000",
        enable_paid_providers=False,
    )
    client = TestClient(app)

    res = client.get("/api/v1/models?include_unconfigured=true")
    assert res.status_code == 200
    body = res.json()

    explabs_status = body["provider_statuses"]["explabs"]
    assert explabs_status["connected"] is True
    assert explabs_status["auth_status"] == "connected"
    assert explabs_status["billing_status"] == "paid_disabled"
    assert explabs_status["wallet_balance_usd"] == 0.0
    assert explabs_status["authorized_t2v_count"] == 6
    assert explabs_status["authorized_i2v_count"] == 3

    exp_models = [m for m in body["models"] if m["provider"] == "Experiential Labs"]
    assert [m["id"] for m in exp_models] == [
        "grok-imagine-video-1.5-lite",
        "grok-imagine-video",
        "grok-imagine-video-1.5",
        "veo-3.1-lite-generate-preview",
        "veo-3.1-fast-generate-preview",
        "veo-3.1-generate-preview",
    ]
    i2v_models = [m["id"] for m in exp_models if "image-to-video" in m["supported_modes"]]
    assert i2v_models == [
        "veo-3.1-lite-generate-preview",
        "veo-3.1-fast-generate-preview",
        "veo-3.1-generate-preview",
    ]
    for m in exp_models:
        assert m["provider_connected"] is True
        assert m["can_generate"] is False
        assert m["supports_first_last_frame"] is False
        assert m["thinking_levels"] == []
        assert m["supports_prompt_thinking"] is False
        assert m["aspect_ratios"] == ["9:16", "16:9"]

    # Switching enable_paid_providers=True with $0 balance must surface insufficient_credits & still keep Connected=True
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        explabs_api_key="xpl_mock_key_0000",
        enable_paid_providers=True,
    )
    clear_explabs_caches()
    res_zero = client.get("/api/v1/providers/explabs/status?refresh=true")
    assert res_zero.status_code == 200
    st_zero = res_zero.json()
    assert st_zero["connected"] is True
    assert st_zero["billing_status"] == "insufficient_credits"
    assert st_zero["can_generate"] is False


def test_explabs_blocks_generation_before_post_when_policy_disabled_or_zero_credits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    posts: list[dict[str, Any]] = []
    transport = _mock_transport(v1_status=200, balance_credits=0.0, captured_posts=posts)
    orig_client = httpx.Client

    def _patched_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", _patched_client)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        explabs_api_key="xpl_mock_key_0000",
        enable_paid_providers=True,
    )
    client = TestClient(app)
    resp = client.post(
        "/api/v1/generations",
        json={
            "primary_mode": "video",
            "sub_mode": "text-to-video",
            "model_id": "grok-imagine-video-1.5-lite",
            "prompt": "A test lion scene",
            "aspect_ratio": "9:16",
            "resolution": "480p",
            "duration_sec": 5,
        },
    )
    assert resp.status_code == 200
    job = resp.json()
    assert job["status"] == "configuration_required"
    assert "Insufficient" in job["stage"]
    assert posts == []


def test_explabs_parameter_validation_and_mocked_t2v_i2v_polling(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    posts: list[dict[str, Any]] = []
    transport = _mock_transport(
        v1_status=200,
        balance_credits=5.0,
        captured_posts=posts,
        poll_states=[("in_progress", 50), ("completed", 100)],
    )
    orig_client = httpx.Client

    def _patched_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", _patched_client)
    settings = Settings(_env_file=None, explabs_api_key="xpl_mock_key_0000", enable_paid_providers=True)
    state = get_explabs_provider_state(settings, force_refresh=True)
    by_id = {m["id"]: m for m in state["authorized_video_models"]}

    # Invalid aspect ratio & invalid Veo duration must raise cleanly
    with pytest.raises(ValueError, match="aspect ratios"):
        validate_explabs_video_payload(
            {
                "model_id": "grok-imagine-video-1.5-lite",
                "sub_mode": "text-to-video",
                "prompt": "hi",
                "aspect_ratio": "1:1",
                "resolution": "480p",
                "duration_sec": 5,
            },
            by_id["grok-imagine-video-1.5-lite"],
        )
    with pytest.raises(ValueError, match="Veo model"):
        validate_explabs_video_payload(
            {
                "model_id": "veo-3.1-lite-generate-preview",
                "sub_mode": "text-to-video",
                "prompt": "hi",
                "aspect_ratio": "9:16",
                "resolution": "720p",
                "duration_sec": 5,
            },
            by_id["veo-3.1-lite-generate-preview"],
        )

    # 1. Mock T2V execution + polling + MP4 storage
    progress_updates: list[tuple[float | None, str]] = []
    try:
        assets, meta = execute_explabs_video_generation(
            settings,
            {
                "id": "gen_test_t2v",
                "model_id": "grok-imagine-video-1.5-lite",
                "sub_mode": "text-to-video",
                "prompt": "3D cartoon lion in a black hoodie walking through a modern city",
                "aspect_ratio": "9:16",
                "resolution": "480p",
                "duration_sec": 5,
                "thinking_level": "high",
                "negative_prompt": "blurry",
            },
            progress_cb=lambda pct, st, ext: progress_updates.append((pct, st)),
            poll_interval_sec=0.01,
        )
        assert len(assets) == 1
        assert meta["external_job_id"] == "video_mock_123"
        assert meta["actual_cost_usd"] == 0.10
        assert any(pct == 50.0 for pct, _ in progress_updates)

        sent = json.loads(posts[0]["body_text"])
        assert set(sent.keys()) == {"model", "prompt", "seconds", "size"}
        assert sent["size"] == "480x854"
        assert sent["seconds"] == "5"
        assert "thinking_level" not in sent
        assert "negative_prompt" not in sent
    finally:
        for aid in locals().get("assets", []):
            delete_media_asset(aid)

    # 2. Mock I2V multipart input_reference upload on Veo 3.1 Lite
    ensure_storage_dirs()
    tmp_path = UPLOADS_DIR / f"test_lion_ref_{uuid.uuid4().hex[:8]}.png"
    tmp_path.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
    assets_i2v: list[str] = []
    ref_asset = None
    try:
        ref_asset = register_media_file(
            file_path=tmp_path,
            original_filename="lion_ref.png",
            media_kind="image",
            source_type="upload",
        )
        clear_explabs_caches()
        assets_i2v, meta_i2v = execute_explabs_video_generation(
            settings,
            {
                "id": "gen_test_i2v",
                "model_id": "veo-3.1-lite-generate-preview",
                "sub_mode": "image-to-video",
                "prompt": "Lion nods and starts walking forward smoothly",
                "aspect_ratio": "9:16",
                "resolution": "720p",
                "duration_sec": 4,
                "settings": {"reference_asset_id": ref_asset.id},
            },
            poll_interval_sec=0.01,
        )
        assert len(assets_i2v) == 1
        assert meta_i2v["size"] == "720x1280"
        assert "multipart/form-data" in posts[1]["ctype"]
        assert 'name="input_reference"' in posts[1]["body_text"]
    finally:
        tmp_path.unlink(missing_ok=True)
        for aid in assets_i2v:
            delete_media_asset(aid)
        if ref_asset:
            delete_media_asset(ref_asset.id)
