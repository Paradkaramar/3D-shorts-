from __future__ import annotations

import subprocess
import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.editor import SubtitleCueSpec
from app.services.media_storage import (
    UPLOADS_DIR,
    delete_media_asset,
    ensure_storage_dirs,
    get_ffmpeg_executable,
    probe_media_file,
    register_media_file,
)
from app.services.studio_db import (
    clear_provider_cooldown,
    delete_generation,
    get_generation,
)
from app.services.subtitle_service import translate_subtitles_with_ai


def _make_dummy_mp4_with_audio(dest: Path, duration_sec: float = 1.6) -> None:
    ff = get_ffmpeg_executable()
    proc = subprocess.run(
        [
            ff,
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c=black:s=640x360:d={duration_sec}",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:duration={duration_sec}",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
            str(dest),
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0 and dest.exists()


def test_stt_engines_and_export_formats() -> None:
    app = create_app()
    client = TestClient(app)

    r = client.get("/api/v1/subtitles/engines")
    assert r.status_code == 200
    data = r.json()
    engine_ids = {e["id"] for e in data["engines"]}
    assert "groq-whisper-large-v3-turbo" in engine_ids
    assert "groq-whisper-large-v3" in engine_ids
    assert "local-whisper-fallback" in engine_ids
    assert "Nirmala UI" in data["available_fonts"]

    cues = [
        {"id": "sub-1", "start_sec": 0.0, "end_sec": 1.4, "text": "Hello Studio3D"},
        {"id": "sub-2", "start_sec": 1.5, "end_sec": 3.0, "text": "नमस्ते मराठी"},
    ]
    srt = client.post("/api/v1/subtitles/export", json={"cues": cues, "format": "srt"})
    assert srt.status_code == 200
    assert "00:00:00,000 --> 00:00:01,400" in srt.text
    assert "नमस्ते मराठी" in srt.text

    vtt = client.post("/api/v1/subtitles/export", json={"cues": cues, "format": "vtt"})
    assert vtt.status_code == 200
    assert vtt.text.startswith("WEBVTT")
    assert "00:00:01.500 --> 00:00:03.000" in vtt.text

    txt = client.post("/api/v1/subtitles/export", json={"cues": cues, "format": "txt"})
    assert txt.status_code == 200
    assert txt.text.splitlines() == ["Hello Studio3D", "नमस्ते मराठी"]


def test_stt_queue_edit_download_and_429_quota(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    app = create_app()
    client = TestClient(app)
    ensure_storage_dirs()

    vid_path = UPLOADS_DIR / "test_stt_src.mp4"
    _make_dummy_mp4_with_audio(vid_path, duration_sec=1.5)
    asset = register_media_file(
        file_path=vid_path,
        original_filename="test_stt_src.mp4",
        media_kind="video",
        source_type="upload",
        asset_id="test_stt_src",
    )

    test_settings = Settings(groq_api_key="fake_groq_key", enable_paid_providers=False)
    app.dependency_overrides[get_settings] = lambda: test_settings

    class FakeGroqSttResp:
        status_code = 200
        headers = httpx.Headers({})

        def raise_for_status(self) -> None:
            pass

        def json(self):
            return {
                "language": "hindi",
                "text": "नमस्ते क्रिएटर्स",
                "segments": [
                    {"start": 0.0, "end": 1.3, "text": "नमस्ते क्रिएटर्स"},
                ],
            }

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            return FakeGroqSttResp()

    monkeypatch.setattr("app.services.subtitle_service.httpx.Client", FakeClient)

    gid = None
    try:
        tr = client.post(
            "/api/v1/subtitles/transcribe",
            json={
                "asset_id": asset.id,
                "model_id": "groq-whisper-large-v3-turbo",
                "source_language": "Auto Detect",
            },
        )
        assert tr.status_code == 200
        gid = tr.json()["id"]

        deadline = time.time() + 15
        final = tr.json()
        while time.time() < deadline:
            cur = get_generation(gid)
            assert cur is not None
            final = cur
            if cur["status"] in ("completed", "failed", "quota_exhausted"):
                break
            time.sleep(0.1)

        assert final["status"] == "completed"
        assert final["settings"]["detected_language"] == "hindi"
        assert len(final["settings"]["cues"]) == 1

        # Edit cues and styling
        ed = client.put(
            f"/api/v1/subtitles/jobs/{gid}/cues",
            json={
                "cues": [
                    {"id": "sub-1", "start_sec": 0.1, "end_sec": 1.4, "text": "नमस्ते क्रिएटर्स (Edited)"}
                ],
                "subtitle_style": {
                    "font_name": "Nirmala UI",
                    "font_size": 26,
                    "primary_color": "#FFFF00",
                    "outline_color": "#000000",
                    "position": "top",
                },
            },
        )
        assert ed.status_code == 200
        assert ed.json()["settings"]["cues"][0]["text"] == "नमस्ते क्रिएटर्स (Edited)"

        # Verify unified queue exposes SRT download
        q_items = [j for j in client.get("/api/v1/queue").json() if j["job_id"] == gid]
        assert len(q_items) == 1
        assert q_items[0]["primary_mode"] == "subtitle"
        assert q_items[0]["output_url"] == f"/api/v1/subtitles/jobs/{gid}/download?format=srt"

        dl = client.get(q_items[0]["output_url"])
        assert dl.status_code == 200
        assert "नमस्ते क्रिएटर्स (Edited)" in dl.text

        # Test HTTP 429 quota handling cleanly
        class Fake429Resp:
            status_code = 429
            text = "Rate limit reached"
            headers = httpx.Headers({"Retry-After": "15"})

            def raise_for_status(self) -> None:
                raise httpx.HTTPStatusError(
                    "429 Too Many Requests",
                    request=httpx.Request("POST", "https://api.groq.com/test"),
                    response=self,  # type: ignore[arg-type]
                )

        class Fake429Client(FakeClient):
            def post(self, *args, **kwargs):
                return Fake429Resp()

        monkeypatch.setattr("app.services.subtitle_service.httpx.Client", Fake429Client)
        tr429 = client.post(
            "/api/v1/subtitles/transcribe",
            json={
                "asset_id": asset.id,
                "model_id": "groq-whisper-large-v3",
                "source_language": "English",
            },
        )
        assert tr429.status_code == 200
        q429_id = tr429.json()["id"]
        deadline = time.time() + 10
        while time.time() < deadline:
            cur = get_generation(q429_id)
            if cur and cur["status"] in ("quota_exhausted", "failed", "completed"):
                break
            time.sleep(0.1)
        cur = get_generation(q429_id)
        assert cur is not None
        assert cur["status"] == "quota_exhausted"
        delete_generation(q429_id)
    finally:
        app.dependency_overrides.clear()
        clear_provider_cooldown("Groq Free LLM")
        if gid:
            delete_generation(gid)
        delete_media_asset(asset.id)


def test_subtitle_translation_preserves_timestamps(monkeypatch: pytest.MonkeyPatch) -> None:
    s = Settings(groq_api_key="fake_groq", google_ai_api_key="")
    cues = [
        SubtitleCueSpec(id="c1", start_sec=0.5, end_sec=2.1, text="Hello creators"),
        SubtitleCueSpec(id="c2", start_sec=2.2, end_sec=4.0, text="Let us render"),
    ]
    monkeypatch.setattr(
        "app.services.ai_providers._call_groq_chat",
        lambda *args, **kwargs: '{"cues": [{"id": "c1", "text": "नमस्कार निर्माते"}, {"id": "c2", "text": "चला रेंडर करूया"}]}',
    )
    out = translate_subtitles_with_ai(cues, "Marathi", s, llm_provider="groq")
    assert out["provider_used"] == "groq_free"
    assert out["cues"][0]["start_sec"] == 0.5
    assert out["cues"][0]["end_sec"] == 2.1
    assert out["cues"][0]["text"] == "नमस्कार निर्माते"
    assert out["cues"][1]["text"] == "चला रेंडर करूया"


def test_ffmpeg_embed_hindi_and_marathi_subtitles(tmp_path: Path) -> None:
    app = create_app()
    client = TestClient(app)
    ensure_storage_dirs()

    vid_path = UPLOADS_DIR / "test_burn_devanagari.mp4"
    _make_dummy_mp4_with_audio(vid_path, duration_sec=1.6)
    asset = register_media_file(
        file_path=vid_path,
        original_filename="test_burn_devanagari.mp4",
        media_kind="video",
        source_type="upload",
        asset_id="test_burn_devanagari",
    )

    out_asset_id = None
    try:
        res = client.post(
            "/api/v1/subtitles/embed",
            json={
                "video_asset_id": asset.id,
                "project_name": "Devanagari Burn Test",
                "cues": [
                    {
                        "id": "sub-1",
                        "start_sec": 0.1,
                        "end_sec": 1.4,
                        "text": "नमस्ते Hello मराठी चाचणी",
                    }
                ],
                "subtitle_style": {
                    "font_name": "Nirmala UI",
                    "font_size": 30,
                    "primary_color": "#FFFF00",
                    "outline_color": "#000000",
                    "position": "bottom",
                },
                "resolution": "720p",
                "fps": 24,
                "format": "mp4",
            },
        )
        assert res.status_code == 200
        job = res.json()
        jid = job["job_id"]

        deadline = time.time() + 45
        while time.time() < deadline:
            cur = client.get(f"/api/v1/editor/render/{jid}").json()
            job = cur
            if cur["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.25)

        assert job["status"] == "completed", job.get("error")
        out_asset_id = job["output_asset_id"]
        assert out_asset_id

        dl = client.get(f"/api/v1/editor/render/{jid}/download")
        assert dl.status_code == 200
        out_file = tmp_path / "embedded.mp4"
        out_file.write_bytes(dl.content)

        probed = probe_media_file(out_file)
        assert probed["width"] == 1280 and probed["height"] == 720
        assert probed["has_audio"] is True
        assert probed["duration_sec"] >= 1.2

        # Extract frame at 0.7s and verify Devanagari subtitle glyphs rendered non-black pixels
        ppm = tmp_path / "frame.ppm"
        ff = get_ffmpeg_executable()
        subprocess.run(
            [ff, "-y", "-i", str(out_file), "-ss", "0.7", "-vframes", "1", str(ppm)],
            capture_output=True,
            check=True,
        )
        raw_pixels = ppm.read_bytes().split(b"\n", 3)[-1]
        nonblack = sum(1 for b in raw_pixels[::3] if b > 25)
        assert nonblack > 350
    finally:
        if out_asset_id:
            delete_media_asset(out_asset_id)
        delete_media_asset(asset.id)
