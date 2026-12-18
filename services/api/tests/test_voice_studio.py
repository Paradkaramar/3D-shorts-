from __future__ import annotations

import math
import struct
import time
import wave
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.media_storage import (
    UPLOADS_DIR,
    delete_media_asset,
    ensure_storage_dirs,
    probe_media_file,
    register_media_file,
)
from app.services.studio_db import (
    clear_provider_cooldown,
    delete_generation,
    get_generation,
)
from app.services.tts_providers import (
    _ffmpeg_shape_and_transcode,
    convert_audio_asset_format,
    normalize_hinglish_text,
)


def _write_test_sine_wav(path: Path, duration_sec: float = 0.8, freq_hz: float = 440.0) -> None:
    sample_rate = 22050
    num_samples = int(sample_rate * duration_sec)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(num_samples):
            val = int(14000 * math.sin(2 * math.pi * freq_hz * (i / sample_rate)))
            frames.extend(struct.pack("<h", val))
        wf.writeframes(bytes(frames))


def test_voice_catalog_languages_and_licenses() -> None:
    app = create_app()
    client = TestClient(app)

    resp = client.get("/api/v1/voice/voices")
    assert resp.status_code == 200
    data = resp.json()
    assert data["supported_languages"] == ["English", "Hindi", "Marathi", "Hinglish"]
    voices = {v["id"]: v for v in data["voices"]}

    assert "piper-en-ljspeech" in voices
    assert voices["piper-en-ljspeech"]["commercial_ok"] is True
    assert "piper-mr-female" in voices
    assert voices["piper-mr-female"]["commercial_ok"] is True
    assert "piper-hi-priyamvada" in voices
    assert voices["piper-hi-priyamvada"]["commercial_ok"] is False
    assert voices["piper-hi-priyamvada"]["supports_hinglish"] is True
    assert "cf-aura2-luna" in voices
    assert voices["cf-aura2-luna"]["commercial_ok"] is True


def test_character_voice_profile_persistence() -> None:
    app = create_app()
    client = TestClient(app)

    cr = client.post(
        "/api/v1/characters",
        json={
            "name": "Meera Voice Test",
            "appearance": "Animated host",
            "outfit": "Cyan jacket",
            "voice_language": "Marathi",
            "voice_profile": "Piper Marathi Female (Speaker #0)",
            "voice_id": "piper-mr-female",
            "voice_speed": 1.15,
            "voice_pitch_st": 1.5,
        },
    )
    assert cr.status_code == 200
    c = cr.json()
    assert c["voice_id"] == "piper-mr-female"
    assert c["voice_speed"] == pytest.approx(1.15)
    assert c["voice_pitch_st"] == pytest.approx(1.5)

    up = client.patch(
        f"/api/v1/characters/{c['id']}",
        json={"voice_speed": 0.9, "voice_pitch_st": -2.0},
    )
    assert up.status_code == 200
    assert up.json()["version"] == 2
    assert up.json()["voice_speed"] == pytest.approx(0.9)

    vers = client.get(f"/api/v1/characters/{c['id']}/versions").json()
    assert len(vers) == 2
    assert vers[0]["snapshot"]["voice_pitch_st"] == pytest.approx(-2.0)
    assert vers[1]["snapshot"]["voice_speed"] == pytest.approx(1.15)

    assert client.delete(f"/api/v1/characters/{c['id']}").status_code == 200


def test_ffmpeg_speed_pitch_and_wav_mp3_conversion(tmp_path: Path) -> None:
    ensure_storage_dirs()
    src_wav = tmp_path / "src_sine.wav"
    _write_test_sine_wav(src_wav, duration_sec=0.8)

    shaped_wav = UPLOADS_DIR / "test_voice_shaped.wav"
    _ffmpeg_shape_and_transcode(
        input_path=src_wav,
        output_path=shaped_wav,
        output_format="wav",
        speed=1.25,
        pitch_st=2.0,
        apply_speed_in_ffmpeg=True,
    )
    assert shaped_wav.exists()
    probed = probe_media_file(shaped_wav)
    assert probed["has_audio"] is True
    assert 0.50 <= probed["duration_sec"] <= 0.78

    asset = register_media_file(
        file_path=shaped_wav,
        original_filename="test_voice_shaped.wav",
        media_kind="audio",
        source_type="ai_history",
        asset_id="test_voice_shaped",
    )
    mp3_path, mime, filename = convert_audio_asset_format(asset.id, "mp3")
    try:
        assert mp3_path.exists()
        assert mime == "audio/mpeg"
        assert filename.endswith(".mp3")
        mp3_probe = probe_media_file(mp3_path)
        assert mp3_probe["has_audio"] is True
        assert mp3_probe["duration_sec"] > 0.4
    finally:
        mp3_path.unlink(missing_ok=True)
        delete_media_asset(asset.id)


def test_voice_queue_job_and_cloudflare_429_quota_handling(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    app = create_app()
    client = TestClient(app)
    ensure_storage_dirs()

    # 1. Mock local Piper execution inside queue to validate full /api/v1/voice/generate -> /api/v1/queue flow offline
    def fake_piper_tts(gen, voice, text, speed, pitch_st, output_format):
        out = UPLOADS_DIR / f"mock_piper_{gen['id']}.{output_format}"
        raw = tmp_path / "mock_raw.wav"
        _write_test_sine_wav(raw, duration_sec=0.5)
        if output_format == "mp3":
            _ffmpeg_shape_and_transcode(raw, out, "mp3")
        else:
            out.write_bytes(raw.read_bytes())
        return out

    monkeypatch.setattr("app.services.tts_providers._run_piper_tts", fake_piper_tts)

    r = client.post(
        "/api/v1/voice/generate",
        json={
            "text": "Queue integration check line.",
            "voice_id": "piper-en-ljspeech",
            "language": "English",
            "speed": 1.0,
            "pitch_st": 0.0,
            "output_format": "wav",
        },
    )
    assert r.status_code == 200
    job = r.json()
    gid = job["id"]

    # Poll until queue worker finishes
    deadline = time.time() + 10
    final = job
    while time.time() < deadline:
        cur = get_generation(gid)
        assert cur is not None
        final = cur
        if cur["status"] in ("completed", "failed", "cancelled", "quota_exhausted"):
            break
        time.sleep(0.1)

    assert final["status"] == "completed"
    assert len(final["output_asset_ids"]) == 1
    aid = final["output_asset_ids"][0]

    # Verify /download endpoint converts to MP3 cleanly
    dl_mp3 = client.get(f"/api/v1/voice/assets/{aid}/download?format=mp3")
    assert dl_mp3.status_code == 200
    assert dl_mp3.headers["content-type"] == "audio/mpeg"
    assert len(dl_mp3.content) > 500

    # Verify it appears in /api/v1/queue with primary_mode == audio and thumbnail_url == None
    q_items = client.get("/api/v1/queue").json()
    matched = [j for j in q_items if j["job_id"] == gid]
    assert len(matched) == 1
    assert matched[0]["primary_mode"] == "audio"
    assert matched[0]["thumbnail_url"] is None
    assert matched[0]["output_url"] is not None

    # Clean up temporary exported cache + asset + record
    (UPLOADS_DIR / f"{aid}_export.mp3").unlink(missing_ok=True)
    delete_media_asset(aid)
    delete_generation(gid)

    # 2. Safe mocked HTTP 429 test for Cloudflare Aura-2 quota handling
    from app.api.v1 import voice_routes
    from app.core.config import get_settings

    class FakeResp:
        status_code = 429
        text = "Rate limit / Neurons exhausted"
        headers = httpx.Headers({"Retry-After": "12"})

        def raise_for_status(self) -> None:
            raise httpx.HTTPStatusError(
                "429 Too Many Requests",
                request=httpx.Request("POST", "https://api.cloudflare.com/test"),
                response=self,  # type: ignore[arg-type]
            )

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            return FakeResp()

    monkeypatch.setattr("app.services.tts_providers.httpx.Client", FakeClient)
    test_settings = Settings(
        cloudflare_account_id="test_acct",
        cloudflare_api_token="test_tok",
        enable_paid_providers=False,
    )
    app.dependency_overrides[get_settings] = lambda: test_settings
    try:
        r429 = client.post(
            "/api/v1/voice/generate",
            json={
                "text": "Quota error probe",
                "voice_id": "cf-aura2-luna",
                "language": "English",
                "output_format": "mp3",
            },
        )
        assert r429.status_code == 200
        q_gid = r429.json()["id"]
        deadline = time.time() + 10
        while time.time() < deadline:
            cur = get_generation(q_gid)
            if cur and cur["status"] in ("quota_exhausted", "failed", "completed"):
                break
            time.sleep(0.1)
        cur = get_generation(q_gid)
        assert cur is not None
        assert cur["status"] == "quota_exhausted"
        delete_generation(q_gid)
    finally:
        app.dependency_overrides.clear()
        clear_provider_cooldown("Cloudflare Workers AI")
        _ = voice_routes


def test_hinglish_normalize_fallback_and_mock_llm(monkeypatch: pytest.MonkeyPatch) -> None:
    empty_settings = Settings(groq_api_key="", google_ai_api_key="")
    res_local = normalize_hinglish_text("Namaste yaar, Studio3D awesome hai", empty_settings)
    assert res_local["provider_used"] == "local_passthrough"
    assert "Studio3D" in res_local["normalized_text"]

    groq_settings = Settings(groq_api_key="fake_groq", google_ai_api_key="")
    monkeypatch.setattr(
        "app.services.ai_providers._call_groq_chat",
        lambda *args, **kwargs: "नमस्ते यार, Studio3D awesome है",
    )
    res_groq = normalize_hinglish_text(
        "Namaste yaar, Studio3D awesome hai", groq_settings, llm_provider="groq"
    )
    assert res_groq["provider_used"] == "groq_free"
    assert "नमस्ते" in res_groq["normalized_text"]


def test_voice_upload_trim_cut_denoise_character_assignment_and_export(tmp_path: Path) -> None:
    app = create_app()
    client = TestClient(app)

    # Create target character
    char_res = client.post(
        "/api/v1/characters",
        json={
            "name": "Voice Clip Test Char",
            "appearance": "Sci-fi narrator",
            "outfit": "Obsidian coat",
        },
    )
    assert char_res.status_code == 200
    cid = char_res.json()["id"]

    wav_src = tmp_path / "sample_upload.wav"
    _write_test_sine_wav(wav_src, duration_sec=2.4, freq_hz=440.0)

    uploaded_clip_id = None
    trimmed_clip_id = None
    cut_clip_id = None
    try:
        # 1. Upload WAV via /api/v1/voice/upload
        with wav_src.open("rb") as fh:
            up = client.post(
                "/api/v1/voice/upload",
                data={"title": "Uploaded Intro", "source_mode": "upload", "character_id": cid},
                files={"file": ("sample_upload.wav", fh, "audio/wav")},
            )
        assert up.status_code == 200
        up_data = up.json()
        uploaded_clip_id = up_data["clip"]["id"]
        src_aid = up_data["asset"]["id"]
        assert up_data["clip"]["source_mode"] == "upload"
        assert len(up_data["clip"]["waveform_peaks"]) > 20
        assert up_data["clip"]["character_id"] == cid

        # Character has voice_clip_ids linked
        ch_after = client.get(f"/api/v1/characters").json()
        matched_ch = [c for c in ch_after if c["id"] == cid][0]
        assert src_aid in matched_ch["voice_clip_ids"]

        # 2. Trim + Speed + Pitch + FFmpeg Noise Reduction -> MP3
        tr = client.post(
            "/api/v1/voice/process",
            json={
                "asset_id": src_aid,
                "edit_mode": "trim",
                "trim_start_sec": 0.4,
                "trim_end_sec": 2.0,
                "volume": 1.2,
                "speed": 1.2,
                "pitch_st": 1.5,
                "noise_reduction": True,
                "noise_reduction_strength": "medium",
                "output_format": "mp3",
                "title": "Trimmed Denoised Take",
            },
        )
        assert tr.status_code == 200, tr.text
        tr_data = tr.json()
        trimmed_clip_id = tr_data["clip"]["id"]
        trimmed_aid = tr_data["asset"]["id"]
        assert tr_data["asset"]["format"] == "mp3"
        assert 1.0 <= tr_data["asset"]["duration_sec"] <= 1.6

        # Export WAV & MP3 downloads both succeed
        assert client.get(f"/api/v1/voice/assets/{trimmed_aid}/download?format=wav").status_code == 200
        assert client.get(f"/api/v1/voice/assets/{trimmed_aid}/download?format=mp3").status_code == 200

        # 3. Cut middle section -> WAV
        cut = client.post(
            "/api/v1/voice/process",
            json={
                "asset_id": src_aid,
                "edit_mode": "cut",
                "cut_start_sec": 0.6,
                "cut_end_sec": 1.6,
                "volume": 1.0,
                "speed": 1.0,
                "pitch_st": 0.0,
                "noise_reduction": False,
                "output_format": "wav",
                "title": "Cut Spliced Take",
            },
        )
        assert cut.status_code == 200, cut.text
        cut_data = cut.json()
        cut_clip_id = cut_data["clip"]["id"]
        assert 1.1 <= cut_data["asset"]["duration_sec"] <= 1.7

        # 4. Verify My Voice Library filter by character
        lib = client.get(f"/api/v1/voice/library?character_id={cid}").json()["clips"]
        assert any(c["id"] == uploaded_clip_id for c in lib)
    finally:
        for cid_del in (cut_clip_id, trimmed_clip_id, uploaded_clip_id):
            if cid_del:
                client.delete(f"/api/v1/voice/library/{cid_del}")
        client.delete(f"/api/v1/characters/{cid}")


def test_voice_upload_validation_rejects_bad_formats_and_corrupt_files() -> None:
    app = create_app()
    client = TestClient(app)

    bad_ext = client.post(
        "/api/v1/voice/upload",
        files={"file": ("script.txt", b"hello world", "text/plain")},
    )
    assert bad_ext.status_code == 400

    corrupt_mp3 = client.post(
        "/api/v1/voice/upload",
        files={"file": ("broken.mp3", b"not real audio bytes", "audio/mpeg")},
    )
    assert corrupt_mp3.status_code == 400
