from __future__ import annotations

import subprocess
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.media_storage import get_ffmpeg_executable, probe_media_file


def _make_sample_video(path: Path, size: str, fps: int, dur: float, with_audio: bool, color: str) -> None:
    ffmpeg = get_ffmpeg_executable()
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"color=c={color}:s={size}:r={fps}:d={dur}",
    ]
    if with_audio:
        cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=440:sample_rate=44100:duration={dur}"])
    if path.suffix == ".webm":
        cmd.extend(["-c:v", "libvpx", "-b:v", "300k"])
        if with_audio:
            cmd.extend(["-c:a", "libopus"])
    else:
        cmd.extend(["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"])
        if with_audio:
            cmd.extend(["-c:a", "aac"])
    cmd.append(str(path))
    proc = subprocess.run(cmd, capture_output=True, text=True)
    assert proc.returncode == 0, proc.stderr


def _make_sample_audio(path: Path, dur: float) -> None:
    ffmpeg = get_ffmpeg_executable()
    proc = subprocess.run(
        [
            ffmpeg,
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=660:sample_rate=48000:duration={dur}",
            str(path),
        ],
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, proc.stderr


def test_full_upload_merge_transitions_audio_and_export(tmp_path: Path) -> None:
    app = create_app()
    client = TestClient(app)

    clip_a = tmp_path / "clip_a.mp4"
    clip_b = tmp_path / "clip_b.webm"
    bgm_wav = tmp_path / "bgm.wav"

    # Mixed resolution, mixed fps, mixed codec, audio vs silent
    _make_sample_video(clip_a, "640x360", 24, 2.0, with_audio=True, color="0x10B981")
    _make_sample_video(clip_b, "480x480", 30, 2.0, with_audio=False, color="0x8B5CF6")
    _make_sample_audio(bgm_wav, 3.0)

    uploaded_ids: list[str] = []
    try:
        with clip_a.open("rb") as fa, clip_b.open("rb") as fb, bgm_wav.open("rb") as fc:
            up_res = client.post(
                "/api/v1/editor/media/upload",
                files=[
                    ("files", ("clip_a.mp4", fa, "video/mp4")),
                    ("files", ("clip_b.webm", fb, "video/webm")),
                    ("files", ("bgm.wav", fc, "audio/wav")),
                ],
                data={"source_type": "upload"},
            )
        assert up_res.status_code == 200, up_res.text
        assets = up_res.json()
        assert len(assets) == 3
        uploaded_ids = [a["id"] for a in assets]

        vid_a, vid_b, aud_c = assets
        assert vid_a["width"] == 640 and vid_a["height"] == 360 and vid_a["has_audio"] is True
        assert vid_b["width"] == 480 and vid_b["height"] == 480 and vid_b["has_audio"] is False
        assert vid_a["thumbnail_url"] is not None

        thumb_res = client.get(vid_a["thumbnail_url"])
        assert thumb_res.status_code == 200
        assert len(thumb_res.content) > 100

        # Auto subtitles endpoint
        sub_res = client.post(
            "/api/v1/editor/subtitles/auto",
            json={"script_text": "Opening shot\nSecond scene", "clip_durations_sec": [1.8, 1.5]},
        )
        assert sub_res.status_code == 200
        cues = sub_res.json()["cues"]
        assert len(cues) == 2

        # Submit multi-video merge with cross_dissolve transition, speed, crop, color, text overlay, subtitles & watermark
        render_req = {
            "project_name": "Integration Merge Test",
            "clips": [
                {
                    "id": "c1",
                    "asset_id": vid_a["id"],
                    "label": "Clip A",
                    "trim_start_sec": 0.0,
                    "trim_end_sec": 1.8,
                    "speed": 1.0,
                    "volume": 0.9,
                    "muted": False,
                    "fade_in_sec": 0.2,
                    "fade_out_sec": 0.0,
                    "crop": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
                    "color": {"brightness": 0.05, "contrast": 1.1, "saturation": 1.15, "gamma": 1.0},
                    "transition_after": {"type": "cross_dissolve", "duration_sec": 0.5},
                },
                {
                    "id": "c2",
                    "asset_id": vid_b["id"],
                    "label": "Clip B",
                    "trim_start_sec": 0.0,
                    "trim_end_sec": 1.8,
                    "speed": 1.2,
                    "volume": 1.0,
                    "muted": False,
                    "fade_in_sec": 0.0,
                    "fade_out_sec": 0.2,
                    "crop": {"x": 0.05, "y": 0.05, "width": 0.9, "height": 0.9},
                    "color": {"brightness": 0.0, "contrast": 1.0, "saturation": 1.0, "gamma": 1.0},
                    "transition_after": {"type": "cut", "duration_sec": 0.0},
                },
            ],
            "audio_tracks": [
                {
                    "id": "a1",
                    "asset_id": aud_c["id"],
                    "track_type": "music",
                    "start_offset_sec": 0.0,
                    "trim_start_sec": 0.0,
                    "trim_end_sec": 2.5,
                    "volume": 0.4,
                    "muted": False,
                    "fade_in_sec": 0.2,
                    "fade_out_sec": 0.3,
                }
            ],
            "text_overlays": [
                {
                    "id": "t1",
                    "text": "Studio3D AI",
                    "start_sec": 0.2,
                    "end_sec": 1.5,
                    "x_pct": 50.0,
                    "y_pct": 20.0,
                    "font_size": 32,
                    "color": "#FFFFFF",
                    "bg_color": "#000000",
                    "opacity": 0.9,
                }
            ],
            "subtitles": cues,
            "watermark": {
                "enabled": True,
                "mode": "text",
                "text": "STUDIO3D",
                "position": "bottom-right",
                "opacity": 0.7,
                "scale": 0.15,
            },
            "export_settings": {
                "aspect_ratio": "9:16",
                "resolution": "720p",
                "fps": 30,
                "format": "mp4",
                "include_subtitles": True,
            },
        }

        start_res = client.post("/api/v1/editor/render", json=render_req)
        assert start_res.status_code == 200, start_res.text
        job_id = start_res.json()["job_id"]

        deadline = time.time() + 60
        final_job = None
        while time.time() < deadline:
            poll = client.get(f"/api/v1/editor/render/{job_id}")
            assert poll.status_code == 200
            final_job = poll.json()
            if final_job["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.4)

        assert final_job is not None
        assert final_job["status"] == "completed", final_job.get("error")
        assert final_job["progress_pct"] == 100.0
        assert final_job["output_asset_id"]
        uploaded_ids.append(final_job["output_asset_id"])

        dl_res = client.get(f"/api/v1/editor/render/{job_id}/download")
        assert dl_res.status_code == 200
        exported_file = tmp_path / "exported.mp4"
        exported_file.write_bytes(dl_res.content)
        probed = probe_media_file(exported_file)
        assert probed["width"] == 720
        assert probed["height"] == 1280
        assert probed["has_audio"] is True
        assert probed["duration_sec"] >= 2.3

        # Retry endpoint verification
        retry_res = client.post(f"/api/v1/editor/render/{job_id}/retry")
        assert retry_res.status_code == 200
        retry_id = retry_res.json()["job_id"]
        assert retry_id != job_id
        time.sleep(0.3)
        cancel_res = client.post(f"/api/v1/editor/render/{retry_id}/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "cancelled"

        # Also verify MOV & WebM export format commands build & render cleanly on a single clip
        for fmt in ("mov", "webm"):
            fmt_req = {
                "project_name": f"Format {fmt}",
                "clips": [render_req["clips"][0]],
                "export_settings": {
                    "aspect_ratio": "1:1",
                    "resolution": "720p",
                    "fps": 24,
                    "format": fmt,
                    "include_subtitles": False,
                },
            }
            r = client.post("/api/v1/editor/render", json=fmt_req)
            assert r.status_code == 200
            jid = r.json()["job_id"]
            dl = time.time() + 45
            st = None
            while time.time() < dl:
                st = client.get(f"/api/v1/editor/render/{jid}").json()
                if st["status"] in ("completed", "failed", "cancelled"):
                    break
                time.sleep(0.3)
            assert st and st["status"] == "completed", st
            uploaded_ids.append(st["output_asset_id"])
            out_dl = client.get(f"/api/v1/editor/render/{jid}/download")
            assert out_dl.status_code == 200 and len(out_dl.content) > 500
    finally:
        time.sleep(0.2)
        for aid in uploaded_ids:
            client.delete(f"/api/v1/editor/media/{aid}")


def test_phase2b_validation_three_clip_1080p_vertical_timeout_and_resource_limits(
    tmp_path: Path, monkeypatch
) -> None:
    from app.core.config import Settings
    from app.services import ffmpeg_renderer

    app = create_app()
    client = TestClient(app)

    # 1. Corrupt upload rejection
    bad_file = tmp_path / "corrupt.mp4"
    bad_file.write_bytes(b"NOT_A_REAL_VIDEO_STREAM_DATA_123456")
    with bad_file.open("rb") as bf:
        bad_res = client.post(
            "/api/v1/editor/media/upload",
            files=[("files", ("corrupt.mp4", bf, "video/mp4"))],
            data={"source_type": "upload"},
        )
    assert bad_res.status_code == 400

    # 2. Upload 3 mixed videos (1280x720@24 audio, 480x480@30 silent WebM, 640x360@60 MOV audio)
    v1 = tmp_path / "scene1.mp4"
    v2 = tmp_path / "scene2.webm"
    v3 = tmp_path / "scene3.mov"
    _make_sample_video(v1, "1280x720", 24, 2.0, with_audio=True, color="0x10B981")
    _make_sample_video(v2, "480x480", 30, 1.8, with_audio=False, color="0x8B5CF6")
    _make_sample_video(v3, "640x360", 60, 2.2, with_audio=True, color="0x06B6D4")

    uploaded_ids: list[str] = []
    try:
        with v1.open("rb") as f1, v2.open("rb") as f2, v3.open("rb") as f3:
            up = client.post(
                "/api/v1/editor/media/upload",
                files=[
                    ("files", ("scene1.mp4", f1, "video/mp4")),
                    ("files", ("scene2.webm", f2, "video/webm")),
                    ("files", ("scene3.mov", f3, "video/quicktime")),
                ],
            )
        assert up.status_code == 200, up.text
        assets = up.json()
        assert len(assets) == 3
        uploaded_ids.extend([a["id"] for a in assets])

        # Verify /probe endpoint works
        pr = client.get(f"/api/v1/editor/media/{assets[0]['id']}/probe")
        assert pr.status_code == 200
        assert pr.json()["probe"]["width"] == 1280

        # 3. 1080p Vertical 9:16 merge of all 3 heterogeneous clips with fade + cross_dissolve
        req_1080 = {
            "project_name": "Phase2B Vertical Merge",
            "clips": [
                {
                    "id": "c1",
                    "asset_id": assets[0]["id"],
                    "label": "Scene 1",
                    "trim_start_sec": 0.0,
                    "trim_end_sec": 1.6,
                    "speed": 1.0,
                    "transition_after": {"type": "fade", "duration_sec": 0.4},
                },
                {
                    "id": "c2",
                    "asset_id": assets[1]["id"],
                    "label": "Scene 2",
                    "trim_start_sec": 0.0,
                    "trim_end_sec": 1.6,
                    "speed": 1.25,
                    "transition_after": {"type": "cross_dissolve", "duration_sec": 0.4},
                },
                {
                    "id": "c3",
                    "asset_id": assets[2]["id"],
                    "label": "Scene 3",
                    "trim_start_sec": 0.2,
                    "trim_end_sec": 2.0,
                    "speed": 1.0,
                    "transition_after": {"type": "cut", "duration_sec": 0.0},
                },
            ],
            "export_settings": {
                "aspect_ratio": "9:16",
                "resolution": "1080p",
                "fps": 30,
                "format": "mp4",
                "include_subtitles": False,
            },
        }
        r = client.post("/api/v1/editor/render", json=req_1080)
        assert r.status_code == 200, r.text
        jid = r.json()["job_id"]

        deadline = time.time() + 60
        final = None
        while time.time() < deadline:
            final = client.get(f"/api/v1/editor/render/{jid}").json()
            if final["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.35)
        assert final and final["status"] == "completed", final
        uploaded_ids.append(final["output_asset_id"])

        dl = client.get(f"/api/v1/editor/render/{jid}/download")
        assert dl.status_code == 200
        out_mp4 = tmp_path / "vertical_1080p.mp4"
        out_mp4.write_bytes(dl.content)
        probed = probe_media_file(out_mp4)
        assert probed["width"] == 1080
        assert probed["height"] == 1920
        assert probed["has_audio"] is True
        assert 3.4 <= probed["duration_sec"] <= 4.3

        # Originals preserved untouched
        for orig_id in [assets[0]["id"], assets[1]["id"], assets[2]["id"]]:
            assert client.get(f"/api/v1/editor/media/{orig_id}/probe").status_code == 200

        # 4. No arbitrary clip-count limit: build command for 14 clips cleanly
        many_clips = [
            {
                "id": f"mc_{i}",
                "asset_id": assets[i % 3]["id"],
                "label": f"Clip {i}",
                "trim_start_sec": 0.0,
                "trim_end_sec": 1.0,
                "speed": 1.0,
                "transition_after": {"type": "cut", "duration_sec": 0.0},
            }
            for i in range(14)
        ]
        cmd, dur_14 = ffmpeg_renderer.build_ffmpeg_command(
            ffmpeg_renderer.RenderProjectRequest(
                project_name="No Arbitrary Limit",
                clips=many_clips,
            ),
            tmp_path / "unused.mp4",
            tmp_path,
        )
        assert len(cmd) > 10 and abs(dur_14 - 14.0) < 0.1

        # Resource-based timeline limit enforcement (> 1800s rejected with HTTP 400)
        monkeypatch.setattr(
            ffmpeg_renderer,
            "get_settings",
            lambda: Settings(max_timeline_duration_sec=3.0),
        )
        over_res = client.post("/api/v1/editor/render", json=req_1080)
        assert over_res.status_code == 400

        # 5. Timeout handling cleans partial output and records failed job
        monkeypatch.setattr(
            ffmpeg_renderer,
            "get_settings",
            lambda: Settings(render_timeout_sec=1, max_timeline_duration_sec=1800.0),
        )
        # Wait/spin 1s+ in subprocess won't fail immediately unless render > 1s; force slow 4K 20-sec speed=0.25 clip
        slow_req = {
            "project_name": "Timeout Check",
            "clips": [
                {
                    "id": "slow1",
                    "asset_id": assets[0]["id"],
                    "trim_start_sec": 0.0,
                    "trim_end_sec": 2.0,
                    "speed": 0.25,
                }
            ]
            * 4,
            "export_settings": {
                "aspect_ratio": "16:9",
                "resolution": "4K",
                "fps": 60,
                "format": "webm",
                "include_subtitles": False,
            },
        }
        to_res = client.post("/api/v1/editor/render", json=slow_req)
        assert to_res.status_code == 200
        to_id = to_res.json()["job_id"]
        to_dl = time.time() + 20
        to_st = None
        while time.time() < to_dl:
            to_st = client.get(f"/api/v1/editor/render/{to_id}").json()
            if to_st["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.25)
        assert to_st and to_st["status"] == "failed"
        assert "timed out" in (to_st.get("error") or "").lower()
    finally:
        time.sleep(0.2)
        for aid in uploaded_ids:
            client.delete(f"/api/v1/editor/media/{aid}")
