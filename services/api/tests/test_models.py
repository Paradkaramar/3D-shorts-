from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app


def test_health_endpoint() -> None:
    app = create_app()
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_models_default_free_first_and_policy_controls() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None)
    client = TestClient(app)

    res = client.get("/api/v1/models")
    assert res.status_code == 200
    data = res.json()
    assert data["paid_providers_enabled"] is False
    assert data["free_providers_available"] >= 1
    assert data["demo_mode"] is False
    ids = [m["id"] for m in data["models"]]
    assert "studio3d-r3f-native" in ids
    assert "pollinations-flux" in ids
    assert "google-veo-3" not in ids

    by_mode = {m["mode"]: m for m in data["mode_availability"]}
    assert by_mode["text-to-image"]["available"] is True
    assert by_mode["text-to-video"]["available"] is False


def test_models_all_free_disabled_falls_back_to_native_3d() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, pollinations_enabled=False)
    client = TestClient(app)

    res = client.get("/api/v1/models")
    assert res.status_code == 200
    data = res.json()
    assert data["demo_mode"] is True
    assert data["configured_external_providers"] == 0
    assert [m["id"] for m in data["models"]] == ["studio3d-r3f-native"]


def test_models_paid_providers_stay_disabled_unless_explicitly_enabled() -> None:
    app = create_app()
    # Even when a Google key is present (for free Gemini text), paid Veo/Imagen remain disabled when enable_paid_providers=False
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        google_ai_api_key="test-key",
        cloudflare_account_id="cf-acc",
        cloudflare_api_token="cf-tok",
        enable_paid_providers=False,
    )
    client = TestClient(app)

    res = client.get("/api/v1/models?include_unconfigured=true")
    assert res.status_code == 200
    data = res.json()
    by_id = {m["id"]: m for m in data["models"]}
    assert by_id["cloudflare-flux-schnell"]["configured"] is True
    assert by_id["cloudflare-flux-schnell"]["availability_status"] == "available"
    assert by_id["cloudflare-flux-2-klein"]["configured"] is True
    assert by_id["google-veo-3"]["configured"] is False
    assert by_id["google-veo-3"]["disabled_by_policy"] is True
    assert by_id["google-veo-3"]["availability_status"] == "disabled"

    # When explicitly enabled, paid adapters become available
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        google_ai_api_key="test-key",
        enable_paid_providers=True,
    )
    res_paid = client.get("/api/v1/models?include_unconfigured=true")
    assert res_paid.status_code == 200
    by_id_paid = {m["id"]: m for m in res_paid.json()["models"]}
    assert by_id_paid["google-veo-3"]["configured"] is True
    assert by_id_paid["google-veo-3"]["availability_status"] == "available"
    assert by_id_paid["runway-gen"]["configured"] is False
    assert by_id_paid["runway-gen"]["availability_status"] == "unconfigured"


def test_stitch_plan_for_long_duration() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None)
    client = TestClient(app)

    res = client.get("/api/v1/generation/stitch-plan?model_id=google-veo-3&requested_duration_sec=20")
    assert res.status_code == 200
    data = res.json()
    assert data["requires_stitching"] is True
    assert data["max_native_duration_sec"] == 8
    assert [s["duration_sec"] for s in data["segments"]] == [8, 8, 4]
