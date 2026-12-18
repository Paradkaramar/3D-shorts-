import base64
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.ai_providers import (
    _execute_cloudflare_image,
    _execute_pollinations_image,
    dispatch_generation,
    enhance_prompt_with_ai,
    generate_story_breakdown,
)
from app.services.media_storage import delete_media_asset, register_media_file, UPLOADS_DIR, ensure_storage_dirs
from app.services.studio_db import delete_generation


def test_projects_and_characters_crud() -> None:
    app = create_app()
    client = TestClient(app)

    # Create project
    pr = client.post("/api/v1/projects", json={"name": "Test Sci-Fi Short", "folder": "Shorts"})
    assert pr.status_code == 200
    pid = pr.json()["id"]

    # Create character
    cr = client.post(
        "/api/v1/characters",
        json={
            "name": "Aria Zero",
            "appearance": "Cybernetic visor, silver hair",
            "outfit": "Obsidian flight suit",
            "voice_language": "Hinglish",
            "consistency_locked": True,
        },
    )
    assert cr.status_code == 200
    char = cr.json()
    assert char["id"].startswith("CHR-")
    assert char["version"] == 1

    # Update character bumps version
    up = client.patch(f"/api/v1/characters/{char['id']}", json={"outfit": "Purple mech armor"})
    assert up.status_code == 200
    assert up.json()["version"] == 2

    # Immutable character versions history
    vers = client.get(f"/api/v1/characters/{char['id']}/versions")
    assert vers.status_code == 200
    vlist = vers.json()
    assert len(vlist) == 2
    assert [v["version"] for v in vlist] == [2, 1]
    assert vlist[0]["snapshot"]["outfit"] == "Purple mech armor"
    assert vlist[1]["snapshot"]["outfit"] == "Obsidian flight suit"

    # Clean up
    assert client.delete(f"/api/v1/characters/{char['id']}").status_code == 200
    assert client.delete(f"/api/v1/projects/{pid}").status_code == 200


def test_environments_and_workspace_autosave() -> None:
    app = create_app()
    client = TestClient(app)

    # Seeded starter environments exist
    list_res = client.get("/api/v1/environments")
    assert list_res.status_code == 200
    assert len(list_res.json()) >= 4

    # Create, update & delete custom environment
    env_res = client.post(
        "/api/v1/environments",
        json={
            "name": "Test Lunar Dome",
            "mood": "Quiet starlight",
            "lighting": "Blue rim",
            "preset_3d": "obsidian",
        },
    )
    assert env_res.status_code == 200
    eid = env_res.json()["id"]
    assert eid.startswith("ENV-")

    patch_res = client.patch(f"/api/v1/environments/{eid}", json={"consistency_locked": False})
    assert patch_res.status_code == 200
    assert patch_res.json()["consistency_locked"] is False
    assert client.delete(f"/api/v1/environments/{eid}").status_code == 200

    # Workspace Auto-Save PUT -> GET -> DELETE
    key = "test_editor_autosave"
    put_res = client.put(
        f"/api/v1/autosave/{key}",
        json={"state": {"project_name": "AutoSaved Timeline", "clips": [{"id": "c1"}]}},
    )
    assert put_res.status_code == 200
    get_res = client.get(f"/api/v1/autosave/{key}")
    assert get_res.status_code == 200
    assert get_res.json()["state"]["project_name"] == "AutoSaved Timeline"
    assert client.delete(f"/api/v1/autosave/{key}").status_code == 200


def test_generation_requires_configured_credentials_and_story_template() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None)
    client = TestClient(app)

    gen = client.post(
        "/api/v1/generations",
        json={
            "primary_mode": "video",
            "sub_mode": "text-to-video",
            "model_id": "google-veo-3",
            "prompt": "A neon train crossing a misty valley",
            "duration_sec": 20,
        },
    )
    assert gen.status_code == 200
    data = gen.json()
    assert data["status"] == "configuration_required"
    assert "ENABLE_PAID_PROVIDERS" in (data.get("error") or "")
    assert len(data["stitch_plan"]) == 3  # 8 + 8 + 4
    client.delete(f"/api/v1/generations/{data['id']}")

    story = client.post(
        "/api/v1/story/generate",
        json={"topic": "A lunar explorer finds an ancient garden", "language": "Hindi", "scene_count": 3},
    )
    assert story.status_code == 200
    st = story.json()
    assert st["provider_mode"] == "unconfigured_template"
    assert len(st["scenes"]) == 3

    enh = client.post(
        "/api/v1/prompts/enhance",
        json={"prompt": "A robot painting in rain", "mode": "text-to-video", "style_name": "Cyberpunk", "camera_name": "Dolly In"},
    )
    assert enh.status_code == 200
    assert enh.json()["method"] == "structured_local_fallback"
    assert "Cyberpunk" in enh.json()["enhanced_prompt"]


def test_phase2a_paid_policy_blocks_execution_even_with_key() -> None:
    settings = Settings(
        _env_file=None,
        openai_api_key="sk-test-key",
        google_ai_api_key="aiza-test",
        enable_paid_providers=False,
    )
    record = dispatch_generation(
        {
            "primary_mode": "image",
            "sub_mode": "text-to-image",
            "model_id": "openai-gpt-image",
            "prompt": "Cybernetic owl in neon fog",
            "aspect_ratio": "1:1",
            "resolution": "1K",
            "quantity": 1,
        },
        settings,
    )
    try:
        assert record["status"] == "configuration_required"
        assert record["stage"] == "Paid provider disabled by policy"
    finally:
        delete_generation(record["id"])


def test_phase2a_unsupported_mode_raises_value_error() -> None:
    settings = Settings(_env_file=None, pollinations_enabled=True)
    with pytest.raises(ValueError, match="does not support generation mode"):
        dispatch_generation(
            {
                "primary_mode": "image",
                "sub_mode": "image-to-image",
                "model_id": "pollinations-flux",
                "prompt": "Test mode guard",
            },
            settings,
        )


def test_phase2a_free_pollinations_and_cloudflare_adapters(monkeypatch: pytest.MonkeyPatch) -> None:
    # Minimal 1x1 valid PNG payload (> 256 bytes padded chunk or valid bytes)
    png_bytes = (
        base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )
        + b"\x00" * 300
    )
    captured_requests: list[tuple[str, str, dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if "pollinations.ai" in request.url.host:
            captured_requests.append(("GET", str(request.url), {}))
            return httpx.Response(200, content=png_bytes, headers={"content-type": "image/png"})
        if "api.cloudflare.com" in request.url.host:
            captured_requests.append(("POST", str(request.url), {"content_type": request.headers.get("content-type", ""), "raw_len": len(request.content)}))
            return httpx.Response(
                200,
                json={"success": True, "result": {"image": base64.b64encode(png_bytes).decode("ascii")}},
            )
        raise AssertionError(f"Unexpected URL: {request.url}")

    transport = httpx.MockTransport(handler)
    real_client = httpx.Client

    class PatchedClient(real_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", PatchedClient)

    settings = Settings(
        _env_file=None,
        pollinations_enabled=True,
        cloudflare_account_id="cf-acc-123",
        cloudflare_api_token="cf-tok-456",
    )

    # 1. Pollinations Classic keyless image adapter
    pol_ids = _execute_pollinations_image(
        settings,
        {
            "id": "gen_test_pol",
            "model_id": "pollinations-flux",
            "prompt": "Neon mech in midnight rain",
            "aspect_ratio": "16:9",
            "resolution": "1K",
            "quantity": 1,
            "seed": 42,
        },
    )
    assert len(pol_ids) == 1
    assert "image.pollinations.ai/prompt/" in captured_requests[-1][1]
    assert "width=1344" in captured_requests[-1][1] and "height=768" in captured_requests[-1][1]

    # 2. Cloudflare FLUX.2 Klein Image-to-Image adapter using uploaded reference
    ensure_storage_dirs()
    ref_path = UPLOADS_DIR / "test_cf_ref.png"
    ref_path.write_bytes(png_bytes)
    ref_asset = register_media_file(ref_path, "ref.png", "image", "upload", asset_id="testcfref1")

    cf_ids: list[str] = []
    try:
        cf_ids = _execute_cloudflare_image(
            settings,
            {
                "id": "gen_test_cf",
                "model_id": "cloudflare-flux-2-klein",
                "sub_mode": "image-to-image",
                "prompt": "Crystal cybernetic armor",
                "aspect_ratio": "1:1",
                "quantity": 1,
                "seed": 7,
                "settings": {"reference_asset_id": ref_asset.id, "image_strength": 70},
            },
        )
        assert len(cf_ids) == 1
        method, url, body = captured_requests[-1]
        assert method == "POST"
        assert "@cf/black-forest-labs/flux-2-klein-4b" in url
        assert "multipart/form-data" in body["content_type"]
    finally:
        for aid in [*pol_ids, *cf_ids, ref_asset.id]:
            delete_media_asset(aid)


def test_phase2a_free_llm_groq_and_gemini_priority(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.groq.com":
            body = json.loads(request.content.decode("utf-8"))
            if "response_format" in body:
                return httpx.Response(
                    200,
                    json={
                        "choices": [
                            {
                                "message": {
                                    "content": json.dumps(
                                        {
                                            "title": "Groq Short",
                                            "script": "Scene 1",
                                            "story_bible": {
                                                "premise": "Test",
                                                "visual_tone": "Dark",
                                                "continuity_rules": [],
                                            },
                                            "scenes": [
                                                {
                                                    "scene_number": 1,
                                                    "duration_sec": 5,
                                                    "location": "Orbit",
                                                    "visual_prompt": "Moonlight",
                                                    "camera_instruction": "Dolly In",
                                                    "animation_instruction": "idle",
                                                    "dialogue": "Hello",
                                                    "voice_language": "English",
                                                }
                                            ],
                                        }
                                    )
                                }
                            }
                        ]
                    },
                )
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "Groq enhanced neon canyon dolly shot"}}]},
            )
        if request.url.host == "generativelanguage.googleapis.com":
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {"content": {"parts": [{"text": "Gemini flash enhanced twilight forest shot"}]}}
                    ]
                },
            )
        raise AssertionError(f"Unexpected host: {request.url.host}")

    transport = httpx.MockTransport(handler)
    real_client = httpx.Client

    class PatchedClient(real_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", PatchedClient)

    groq_settings = Settings(
        _env_file=None,
        groq_api_key="gsk_test",
        openai_api_key="sk_paid_ignored",
        enable_paid_providers=False,
    )
    enh_groq = enhance_prompt_with_ai("neon canyon", "text-to-image", "Cyberpunk", "Dolly In", groq_settings)
    assert enh_groq["method"] == "groq_free_llm"

    story_groq = generate_story_breakdown("Neon Canyon", "English", 1, "Aria", groq_settings)
    assert story_groq["provider_mode"] == "groq_free_llm"
    assert story_groq["title"] == "Groq Short"

    gemini_settings = Settings(_env_file=None, google_ai_api_key="aiza_test", enable_paid_providers=False)
    enh_gem = enhance_prompt_with_ai("twilight forest", "text-to-image", "Fantasy", "Static", gemini_settings)
    assert enh_gem["method"] == "google_gemini_free"

    # Explicit Gemini selection even when Groq key IS set!
    both_settings = Settings(
        _env_file=None,
        groq_api_key="gsk_test",
        google_ai_api_key="aiza_test",
        enable_paid_providers=False,
    )
    explicit_gem = enhance_prompt_with_ai(
        "twilight forest", "text-to-image", "Fantasy", "Static", both_settings, llm_provider="gemini"
    )
    assert explicit_gem["method"] == "google_gemini_free"


def test_phase2c_idempotency_quota_429_no_retry_and_restart_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import time
    from app.services import job_queue, quota_manager, studio_db

    call_count = 0

    def handler_429(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        return httpx.Response(
            429,
            headers={"Retry-After": "30", "x-ratelimit-remaining-requests": "0"},
            json={"errors": [{"message": "Rate limit exceeded"}]},
        )

    transport = httpx.MockTransport(handler_429)
    real_client = httpx.Client

    class Patched429Client(real_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", Patched429Client)

    cf_settings = Settings(
        _env_file=None,
        cloudflare_account_id="cf-acc-123",
        cloudflare_api_token="cf-tok-456",
        pollinations_enabled=False,
        generation_max_attempts=3,
    )
    studio_db.clear_provider_cooldown("Cloudflare Workers AI")

    gen_ids: list[str] = []
    try:
        # 1. Explicit Idempotency-Key deduplication
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: cf_settings
        client = TestClient(app)

        first = client.post(
            "/api/v1/generations",
            json={
                "primary_mode": "image",
                "sub_mode": "text-to-image",
                "model_id": "cloudflare-flux-schnell",
                "prompt": "Mock 429 quota test",
                "idempotency_key": "idem-p2c-test-1",
            },
        ).json()
        gen_ids.append(first["id"])
        dup = client.post(
            "/api/v1/generations",
            json={
                "primary_mode": "image",
                "sub_mode": "text-to-image",
                "model_id": "cloudflare-flux-schnell",
                "prompt": "Mock 429 quota test",
                "idempotency_key": "idem-p2c-test-1",
            },
        ).json()
        assert dup["id"] == first["id"]
        assert dup.get("deduplicated") is True

        # Wait for worker to receive mocked 429 -> must immediately stop without retry loops
        dl = time.time() + 10
        st = first
        while time.time() < dl:
            st = client.get(f"/api/v1/generations/{first['id']}").json()
            if st["status"] in ("completed", "failed", "quota_exhausted"):
                break
            time.sleep(0.15)
        assert st["status"] == "quota_exhausted"
        assert st["progress_pct"] is None
        assert st["attempt"] == 1
        assert call_count == 1  # Zero retry loops on 429!

        # Subsequent call short-circuits cleanly via cooldown without touching upstream
        second = client.post(
            "/api/v1/generations",
            json={
                "primary_mode": "image",
                "sub_mode": "text-to-image",
                "model_id": "cloudflare-flux-schnell",
                "prompt": "Second request during cooldown",
            },
        ).json()
        gen_ids.append(second["id"])
        assert second["status"] == "quota_exhausted"
        assert call_count == 1

        # Quotas API shows cooldown + remaining header captured safely
        q_list = client.get("/api/v1/quotas").json()
        cf_q = next(q for q in q_list if q["id"] == "cloudflare")
        assert cf_q["status"] == "quota_exhausted"
        assert "0 requests remaining" in (cf_q.get("remaining_quota_reliable") or "")

        # Queue API exposes job cleanly
        u_queue = client.get("/api/v1/queue").json()
        assert any(j["job_id"] == first["id"] and j["status"] == "quota_exhausted" for j in u_queue)

        # Restart recovery reconciles mid-flight processing jobs as failed
        stale = studio_db.insert_generation(
            {
                "id": "gen_stale_p2c",
                "primary_mode": "image",
                "sub_mode": "text-to-image",
                "model_id": "pollinations-flux",
                "provider": "Pollinations",
                "prompt": "Interrupted restart test",
                "status": "processing",
                "progress_pct": None,
                "stage": "Processing",
            }
        )
        gen_ids.append(stale["id"])
        job_queue.reconcile_all_jobs_on_startup()
        rec = studio_db.get_generation("gen_stale_p2c")
        assert rec and rec["status"] == "failed"
        assert "restart" in rec["stage"].lower()
    finally:
        studio_db.clear_provider_cooldown("Cloudflare Workers AI")
        for gid in gen_ids:
            studio_db.delete_generation(gid)
