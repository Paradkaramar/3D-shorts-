from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.core.config import get_settings
from app.services.media_storage import BASE_STORAGE_DIR, ensure_storage_dirs

DB_PATH = BASE_STORAGE_DIR / "studio3d.db"
_DB_LOCK = threading.Lock()


def _resolve_db_path() -> Path:
    db_url = get_settings().database_url.strip()
    if db_url.startswith("sqlite+aiosqlite:///"):
        candidate = db_url.replace("sqlite+aiosqlite:///", "", 1)
        if candidate and candidate != "./studio3d.db":
            return Path(candidate)
    elif db_url.startswith("sqlite:///"):
        candidate = db_url.replace("sqlite:///", "", 1)
        if candidate and candidate != "./studio3d.db":
            return Path(candidate)
    return DB_PATH


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect() -> sqlite3.Connection:
    ensure_storage_dirs()
    target = _resolve_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_studio_db() -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    folder TEXT NOT NULL DEFAULT 'General',
                    asset_ids_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS characters (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    appearance TEXT NOT NULL DEFAULT '',
                    outfit TEXT NOT NULL DEFAULT '',
                    voice_language TEXT NOT NULL DEFAULT 'English',
                    voice_profile TEXT NOT NULL DEFAULT 'Studio Neutral',
                    voice_id TEXT NOT NULL DEFAULT 'piper-en-ljspeech',
                    voice_speed REAL NOT NULL DEFAULT 1.0,
                    voice_pitch_st REAL NOT NULL DEFAULT 0.0,
                    model_3d_preset TEXT NOT NULL DEFAULT 'stylized-hero',
                    glb_asset_id TEXT,
                    reference_asset_ids_json TEXT NOT NULL DEFAULT '[]',
                    expressions_json TEXT NOT NULL DEFAULT '["neutral","smile","surprised","determined"]',
                    animations_json TEXT NOT NULL DEFAULT '["idle","walk","wave","talk","hero_pose"]',
                    consistency_locked INTEGER NOT NULL DEFAULT 1,
                    version INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS generations (
                    id TEXT PRIMARY KEY,
                    project_id TEXT,
                    primary_mode TEXT NOT NULL,
                    sub_mode TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    negative_prompt TEXT NOT NULL DEFAULT '',
                    aspect_ratio TEXT NOT NULL DEFAULT '16:9',
                    resolution TEXT NOT NULL DEFAULT '1080p',
                    duration_sec INTEGER NOT NULL DEFAULT 5,
                    fps INTEGER NOT NULL DEFAULT 24,
                    thinking_level TEXT NOT NULL DEFAULT 'medium',
                    quantity INTEGER NOT NULL DEFAULT 1,
                    seed INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    progress_pct REAL NOT NULL DEFAULT 0.0,
                    stage TEXT NOT NULL DEFAULT 'Queued',
                    error TEXT,
                    output_asset_ids_json TEXT NOT NULL DEFAULT '[]',
                    stitch_plan_json TEXT NOT NULL DEFAULT '[]',
                    character_id TEXT,
                    settings_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS storyboards (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    topic TEXT NOT NULL,
                    language TEXT NOT NULL DEFAULT 'English',
                    script TEXT NOT NULL,
                    scenes_json TEXT NOT NULL DEFAULT '[]',
                    story_bible_json TEXT NOT NULL DEFAULT '{}',
                    provider_mode TEXT NOT NULL DEFAULT 'unconfigured_template',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS character_versions (
                    id TEXT PRIMARY KEY,
                    character_id TEXT NOT NULL,
                    version INTEGER NOT NULL,
                    snapshot_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS environments (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    mood TEXT NOT NULL DEFAULT '',
                    lighting TEXT NOT NULL DEFAULT '3-Point Studio',
                    atmosphere TEXT NOT NULL DEFAULT 'Clean',
                    palette TEXT NOT NULL DEFAULT 'Obsidian & Violet',
                    prompt_suffix TEXT NOT NULL DEFAULT '',
                    preset_3d TEXT NOT NULL DEFAULT 'cyber_grid',
                    reference_asset_id TEXT,
                    consistency_locked INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS workspace_snapshots (
                    workspace_key TEXT PRIMARY KEY,
                    project_id TEXT,
                    state_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS render_jobs (
                    job_id TEXT PRIMARY KEY,
                    project_name TEXT NOT NULL,
                    status TEXT NOT NULL,
                    progress_pct REAL NOT NULL DEFAULT 0.0,
                    current_stage TEXT NOT NULL DEFAULT 'Queued',
                    error TEXT,
                    output_url TEXT,
                    output_asset_id TEXT,
                    output_size_bytes INTEGER NOT NULL DEFAULT 0,
                    total_duration_sec REAL NOT NULL DEFAULT 0.0,
                    export_format TEXT NOT NULL DEFAULT 'mp4',
                    request_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS provider_usage_daily (
                    provider TEXT NOT NULL,
                    usage_date TEXT NOT NULL,
                    request_count INTEGER NOT NULL DEFAULT 0,
                    units_estimated INTEGER NOT NULL DEFAULT 0,
                    last_used_at TEXT NOT NULL,
                    PRIMARY KEY (provider, usage_date)
                );

                CREATE TABLE IF NOT EXISTS provider_cooldowns (
                    provider TEXT PRIMARY KEY,
                    status TEXT NOT NULL,
                    cooldown_until TEXT,
                    reason TEXT NOT NULL DEFAULT '',
                    remaining_hint TEXT,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS voice_library (
                    id TEXT PRIMARY KEY,
                    asset_id TEXT NOT NULL UNIQUE,
                    title TEXT NOT NULL,
                    source_mode TEXT NOT NULL DEFAULT 'upload',
                    character_id TEXT,
                    duration_sec REAL NOT NULL DEFAULT 0.0,
                    format TEXT NOT NULL DEFAULT 'wav',
                    waveform_peaks_json TEXT NOT NULL DEFAULT '[]',
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )

            # Safe additive column migrations for existing tables
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(projects)").fetchall()}
            if "editor_state_json" not in cols:
                conn.execute("ALTER TABLE projects ADD COLUMN editor_state_json TEXT")
            if "scene3d_json" not in cols:
                conn.execute("ALTER TABLE projects ADD COLUMN scene3d_json TEXT")

            gen_cols = {r["name"] for r in conn.execute("PRAGMA table_info(generations)").fetchall()}
            if "attempt" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1")
            if "max_attempts" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 2")
            if "idempotency_key" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN idempotency_key TEXT")
            if "dedupe_signature" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN dedupe_signature TEXT")
            if "external_job_id" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN external_job_id TEXT")
            if "gateway_request_id" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN gateway_request_id TEXT")
            if "actual_cost_usd" not in gen_cols:
                conn.execute("ALTER TABLE generations ADD COLUMN actual_cost_usd REAL")

            char_cols = {r["name"] for r in conn.execute("PRAGMA table_info(characters)").fetchall()}
            if "voice_id" not in char_cols:
                conn.execute("ALTER TABLE characters ADD COLUMN voice_id TEXT NOT NULL DEFAULT 'piper-en-ljspeech'")
            if "voice_speed" not in char_cols:
                conn.execute("ALTER TABLE characters ADD COLUMN voice_speed REAL NOT NULL DEFAULT 1.0")
            if "voice_pitch_st" not in char_cols:
                conn.execute("ALTER TABLE characters ADD COLUMN voice_pitch_st REAL NOT NULL DEFAULT 0.0")
            if "voice_clip_ids_json" not in char_cols:
                conn.execute("ALTER TABLE characters ADD COLUMN voice_clip_ids_json TEXT NOT NULL DEFAULT '[]'")

            # Seed starter environments if table is empty
            env_count = conn.execute("SELECT COUNT(*) AS cnt FROM environments").fetchone()["cnt"]
            if env_count == 0:
                now = _now_iso()
                starters = [
                    (
                        "ENV-FOUNDRY",
                        "Orbital Foundry Deck",
                        "Hard-surface Sci-Fi • Cyan Rim",
                        "Volumetric Horizon",
                        "Subtle Mist",
                        "Obsidian, Steel, Cyan",
                        "orbital foundry interior, brushed titanium deck, volumetric horizon rim light",
                        "foundry",
                    ),
                    (
                        "ENV-NEON",
                        "Monsoon Neon Alley",
                        "Cyberpunk • Rain Reflections",
                        "Wet Emissive Neon",
                        "Rain & Haze",
                        "Charcoal, Violet, Electric Blue",
                        "rain-slicked futuristic alley, wet asphalt neon reflections, violet and blue signage",
                        "cyber_grid",
                    ),
                    (
                        "ENV-OBSIDIAN",
                        "Obsidian Cyclorama",
                        "Minimal 3D Studio • Clean Key",
                        "3-Point Softbox",
                        "Crisp Studio",
                        "Deep Black, Charcoal, Soft Violet",
                        "minimalist obsidian infinity stage, crisp 3-point studio lighting, subtle violet rim",
                        "obsidian",
                    ),
                    (
                        "ENV-STAGE",
                        "Clean Charcoal Stage",
                        "Neutral Production Backdrop",
                        "Balanced Daylight",
                        "Clean",
                        "Charcoal & Slate",
                        "clean neutral studio cyclorama, balanced softbox lighting, crisp shadows",
                        "studio_clean",
                    ),
                ]
                for eid, name, mood, light, atmo, pal, suffix, p3d in starters:
                    conn.execute(
                        """
                        INSERT INTO environments (
                            id, name, mood, lighting, atmosphere, palette, prompt_suffix,
                            preset_3d, reference_asset_id, consistency_locked, created_at, updated_at
                        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                        """,
                        (eid, name, mood, light, atmo, pal, suffix, p3d, None, 1, now, now),
                    )
            conn.commit()
        finally:
            conn.close()


# ---- Projects ----
def create_project(name: str, description: str = "", folder: str = "General") -> dict[str, Any]:
    init_studio_db()
    pid = f"prj_{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "INSERT INTO projects (id, name, description, folder, asset_ids_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
                (pid, name, description, folder, "[]", now, now),
            )
            conn.commit()
        finally:
            conn.close()
    return get_project(pid)  # type: ignore[return-value]


def list_projects() -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM projects ORDER BY updated_at DESC").fetchall()
            return [_row_to_project(r) for r in rows]
        finally:
            conn.close()


def get_project(project_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            return _row_to_project(row) if row else None
        finally:
            conn.close()


def attach_asset_to_project(project_id: str, asset_id: str) -> dict[str, Any] | None:
    proj = get_project(project_id)
    if not proj:
        return None
    asset_ids = list(proj["asset_ids"])
    if asset_id not in asset_ids:
        asset_ids.append(asset_id)
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE projects SET asset_ids_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(asset_ids), now, project_id),
            )
            conn.commit()
        finally:
            conn.close()
    return get_project(project_id)


def delete_project(project_id: str) -> bool:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def _row_to_project(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "folder": row["folder"],
        "asset_ids": json.loads(row["asset_ids_json"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


# ---- Characters ----
def create_character(payload: dict[str, Any]) -> dict[str, Any]:
    init_studio_db()
    cid = f"CHR-{uuid.uuid4().hex[:6].upper()}"
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO characters (
                    id, name, appearance, outfit, voice_language, voice_profile,
                    voice_id, voice_speed, voice_pitch_st,
                    model_3d_preset, glb_asset_id, reference_asset_ids_json,
                    expressions_json, animations_json, consistency_locked, version,
                    created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    cid,
                    payload["name"],
                    payload.get("appearance", ""),
                    payload.get("outfit", ""),
                    payload.get("voice_language", "English"),
                    payload.get("voice_profile", "Studio Neutral"),
                    payload.get("voice_id", "piper-en-ljspeech"),
                    float(payload.get("voice_speed", 1.0)),
                    float(payload.get("voice_pitch_st", 0.0)),
                    payload.get("model_3d_preset", "stylized-hero"),
                    payload.get("glb_asset_id"),
                    json.dumps(payload.get("reference_asset_ids", [])),
                    json.dumps(payload.get("expressions", ["neutral", "smile", "surprised", "determined"])),
                    json.dumps(payload.get("animations", ["idle", "walk", "wave", "talk", "hero_pose"])),
                    1 if payload.get("consistency_locked", True) else 0,
                    1,
                    now,
                    now,
                ),
            )
            conn.execute(
                """
                INSERT INTO character_versions (id, character_id, version, snapshot_json, created_at)
                VALUES (?,?,?,?,?)
                """,
                (
                    f"cv_{uuid.uuid4().hex[:10]}",
                    cid,
                    1,
                    json.dumps(
                        {
                            "id": cid,
                            "name": payload["name"],
                            "appearance": payload.get("appearance", ""),
                            "outfit": payload.get("outfit", ""),
                            "voice_language": payload.get("voice_language", "English"),
                            "voice_profile": payload.get("voice_profile", "Studio Neutral"),
                            "voice_id": payload.get("voice_id", "piper-en-ljspeech"),
                            "voice_speed": float(payload.get("voice_speed", 1.0)),
                            "voice_pitch_st": float(payload.get("voice_pitch_st", 0.0)),
                            "model_3d_preset": payload.get("model_3d_preset", "stylized-hero"),
                            "glb_asset_id": payload.get("glb_asset_id"),
                            "reference_asset_ids": payload.get("reference_asset_ids", []),
                            "consistency_locked": bool(payload.get("consistency_locked", True)),
                            "version": 1,
                        }
                    ),
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_character(cid)  # type: ignore[return-value]


def list_characters() -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM characters ORDER BY updated_at DESC").fetchall()
            return [_row_to_character(r) for r in rows]
        finally:
            conn.close()


def get_character(char_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
            return _row_to_character(row) if row else None
        finally:
            conn.close()


def update_character(char_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    existing = get_character(char_id)
    if not existing:
        return None
    merged = {**existing, **{k: v for k, v in patch.items() if v is not None}}
    now = _now_iso()
    new_ver = existing["version"] + 1
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE characters SET
                    name = ?, appearance = ?, outfit = ?, voice_language = ?,
                    voice_profile = ?, voice_id = ?, voice_speed = ?, voice_pitch_st = ?,
                    model_3d_preset = ?, glb_asset_id = ?,
                    reference_asset_ids_json = ?, expressions_json = ?,
                    animations_json = ?, consistency_locked = ?, version = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    merged["name"],
                    merged["appearance"],
                    merged["outfit"],
                    merged["voice_language"],
                    merged["voice_profile"],
                    merged.get("voice_id", "piper-en-ljspeech"),
                    float(merged.get("voice_speed", 1.0)),
                    float(merged.get("voice_pitch_st", 0.0)),
                    merged["model_3d_preset"],
                    merged.get("glb_asset_id"),
                    json.dumps(merged["reference_asset_ids"]),
                    json.dumps(merged["expressions"]),
                    json.dumps(merged["animations"]),
                    1 if merged["consistency_locked"] else 0,
                    new_ver,
                    now,
                    char_id,
                ),
            )
            conn.execute(
                """
                INSERT INTO character_versions (id, character_id, version, snapshot_json, created_at)
                VALUES (?,?,?,?,?)
                """,
                (
                    f"cv_{uuid.uuid4().hex[:10]}",
                    char_id,
                    new_ver,
                    json.dumps(
                        {
                            "id": char_id,
                            "name": merged["name"],
                            "appearance": merged["appearance"],
                            "outfit": merged["outfit"],
                            "voice_language": merged["voice_language"],
                            "voice_profile": merged["voice_profile"],
                            "voice_id": merged.get("voice_id", "piper-en-ljspeech"),
                            "voice_speed": float(merged.get("voice_speed", 1.0)),
                            "voice_pitch_st": float(merged.get("voice_pitch_st", 0.0)),
                            "model_3d_preset": merged["model_3d_preset"],
                            "glb_asset_id": merged.get("glb_asset_id"),
                            "reference_asset_ids": merged["reference_asset_ids"],
                            "consistency_locked": bool(merged["consistency_locked"]),
                            "version": new_ver,
                        }
                    ),
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_character(char_id)


def list_character_versions(char_id: str) -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM character_versions WHERE character_id = ? ORDER BY version DESC",
                (char_id,),
            ).fetchall()
            return [
                {
                    "id": r["id"],
                    "character_id": r["character_id"],
                    "version": r["version"],
                    "snapshot": json.loads(r["snapshot_json"]),
                    "created_at": r["created_at"],
                }
                for r in rows
            ]
        finally:
            conn.close()


def delete_character(char_id: str) -> bool:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM characters WHERE id = ?", (char_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def _row_to_character(row: sqlite3.Row) -> dict[str, Any]:
    keys = row.keys()
    return {
        "id": row["id"],
        "name": row["name"],
        "appearance": row["appearance"],
        "outfit": row["outfit"],
        "voice_language": row["voice_language"],
        "voice_profile": row["voice_profile"],
        "voice_id": row["voice_id"] if "voice_id" in keys and row["voice_id"] else "piper-en-ljspeech",
        "voice_speed": float(row["voice_speed"]) if "voice_speed" in keys and row["voice_speed"] is not None else 1.0,
        "voice_pitch_st": float(row["voice_pitch_st"]) if "voice_pitch_st" in keys and row["voice_pitch_st"] is not None else 0.0,
        "voice_clip_ids": json.loads(row["voice_clip_ids_json"]) if "voice_clip_ids_json" in keys and row["voice_clip_ids_json"] else [],
        "model_3d_preset": row["model_3d_preset"],
        "glb_asset_id": row["glb_asset_id"],
        "reference_asset_ids": json.loads(row["reference_asset_ids_json"]),
        "expressions": json.loads(row["expressions_json"]),
        "animations": json.loads(row["animations_json"]),
        "consistency_locked": bool(row["consistency_locked"]),
        "version": row["version"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


# ---- Generations ----
def insert_generation(record: dict[str, Any]) -> dict[str, Any]:
    init_studio_db()
    now = _now_iso()
    pct_raw = record.get("progress_pct")
    pct_db = -1.0 if pct_raw is None else float(pct_raw)
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO generations (
                    id, project_id, primary_mode, sub_mode, model_id, provider,
                    prompt, negative_prompt, aspect_ratio, resolution, duration_sec,
                    fps, thinking_level, quantity, seed, status, progress_pct, stage,
                    error, output_asset_ids_json, stitch_plan_json, character_id,
                    settings_json, attempt, max_attempts, idempotency_key,
                    dedupe_signature, created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    record["id"],
                    record.get("project_id"),
                    record["primary_mode"],
                    record["sub_mode"],
                    record["model_id"],
                    record["provider"],
                    record["prompt"],
                    record.get("negative_prompt", ""),
                    record.get("aspect_ratio", "16:9"),
                    record.get("resolution", "1080p"),
                    record.get("duration_sec", 5),
                    record.get("fps", 24),
                    record.get("thinking_level", "medium"),
                    record.get("quantity", 1),
                    record.get("seed", 0),
                    record["status"],
                    pct_db,
                    record.get("stage", "Queued"),
                    record.get("error"),
                    json.dumps(record.get("output_asset_ids", [])),
                    json.dumps(record.get("stitch_plan", [])),
                    record.get("character_id"),
                    json.dumps(record.get("settings", {})),
                    int(record.get("attempt", 1)),
                    int(record.get("max_attempts", 2)),
                    record.get("idempotency_key"),
                    record.get("dedupe_signature"),
                    now,
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_generation(record["id"])  # type: ignore[return-value]


def update_generation(gen_id: str, **updates: Any) -> dict[str, Any] | None:
    init_studio_db()
    fields: list[str] = []
    values: list[Any] = []
    for key, val in updates.items():
        if key == "output_asset_ids":
            fields.append("output_asset_ids_json = ?")
            values.append(json.dumps(val))
        elif key == "stitch_plan":
            fields.append("stitch_plan_json = ?")
            values.append(json.dumps(val))
        elif key == "settings":
            fields.append("settings_json = ?")
            values.append(json.dumps(val))
        elif key == "progress_pct":
            fields.append("progress_pct = ?")
            values.append(-1.0 if val is None else float(val))
        else:
            fields.append(f"{key} = ?")
            values.append(val)
    fields.append("updated_at = ?")
    values.append(_now_iso())
    values.append(gen_id)

    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(f"UPDATE generations SET {', '.join(fields)} WHERE id = ?", values)
            conn.commit()
        finally:
            conn.close()
    return get_generation(gen_id)


def list_generations() -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM generations ORDER BY created_at DESC").fetchall()
            return [_row_to_generation(r) for r in rows]
        finally:
            conn.close()


def get_generation(gen_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM generations WHERE id = ?", (gen_id,)).fetchone()
            return _row_to_generation(row) if row else None
        finally:
            conn.close()


def delete_generation(gen_id: str) -> bool:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM generations WHERE id = ?", (gen_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def _row_to_generation(row: sqlite3.Row) -> dict[str, Any]:
    pct_val = row["progress_pct"]
    pct_clean: float | None = (
        None if (pct_val is None or float(pct_val) < 0.0) else float(pct_val)
    )
    keys = row.keys()
    return {
        "id": row["id"],
        "project_id": row["project_id"],
        "primary_mode": row["primary_mode"],
        "sub_mode": row["sub_mode"],
        "model_id": row["model_id"],
        "provider": row["provider"],
        "prompt": row["prompt"],
        "negative_prompt": row["negative_prompt"],
        "aspect_ratio": row["aspect_ratio"],
        "resolution": row["resolution"],
        "duration_sec": row["duration_sec"],
        "fps": row["fps"],
        "thinking_level": row["thinking_level"],
        "quantity": row["quantity"],
        "seed": row["seed"],
        "status": row["status"],
        "progress_pct": pct_clean,
        "stage": row["stage"],
        "error": row["error"],
        "output_asset_ids": json.loads(row["output_asset_ids_json"]),
        "stitch_plan": json.loads(row["stitch_plan_json"]),
        "character_id": row["character_id"],
        "settings": json.loads(row["settings_json"]),
        "attempt": row["attempt"] if "attempt" in keys else 1,
        "max_attempts": row["max_attempts"] if "max_attempts" in keys else 2,
        "idempotency_key": row["idempotency_key"] if "idempotency_key" in keys else None,
        "dedupe_signature": row["dedupe_signature"] if "dedupe_signature" in keys else None,
        "external_job_id": row["external_job_id"] if "external_job_id" in keys else None,
        "gateway_request_id": row["gateway_request_id"] if "gateway_request_id" in keys else None,
        "actual_cost_usd": (
            float(row["actual_cost_usd"])
            if "actual_cost_usd" in keys and row["actual_cost_usd"] is not None
            else None
        ),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def find_generation_by_idempotency_key(idempotency_key: str) -> dict[str, Any] | None:
    if not idempotency_key:
        return None
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                """
                SELECT * FROM generations
                WHERE idempotency_key = ? AND status NOT IN ('cancelled', 'failed')
                ORDER BY created_at DESC LIMIT 1
                """,
                (idempotency_key,),
            ).fetchone()
            return _row_to_generation(row) if row else None
        finally:
            conn.close()


def find_active_duplicate_generation(dedupe_signature: str) -> dict[str, Any] | None:
    if not dedupe_signature:
        return None
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                """
                SELECT * FROM generations
                WHERE dedupe_signature = ? AND status IN ('queued', 'processing', 'running')
                ORDER BY created_at DESC LIMIT 1
                """,
                (dedupe_signature,),
            ).fetchone()
            return _row_to_generation(row) if row else None
        finally:
            conn.close()


def mark_stale_generations_failed() -> list[str]:
    """Reconcile interrupted generation jobs on startup: mark running/processing as failed and return queued IDs."""
    init_studio_db()
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE generations
                SET status = 'failed',
                    progress_pct = -1.0,
                    stage = 'Interrupted by server restart',
                    error = COALESCE(error, 'Generation interrupted during backend restart. Click Retry to run again.'),
                    updated_at = ?
                WHERE status IN ('running', 'processing')
                """,
                (now,),
            )
            queued_rows = conn.execute(
                "SELECT id FROM generations WHERE status = 'queued' ORDER BY created_at ASC"
            ).fetchall()
            conn.commit()
            return [r["id"] for r in queued_rows]
        finally:
            conn.close()


# ---- Storyboards ----
def save_storyboard(record: dict[str, Any]) -> dict[str, Any]:
    init_studio_db()
    sid = record.get("id") or f"st_{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT OR REPLACE INTO storyboards (
                    id, title, topic, language, script, scenes_json,
                    story_bible_json, provider_mode, created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    sid,
                    record["title"],
                    record["topic"],
                    record.get("language", "English"),
                    record["script"],
                    json.dumps(record.get("scenes", [])),
                    json.dumps(record.get("story_bible", {})),
                    record.get("provider_mode", "unconfigured_template"),
                    record.get("created_at", now),
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_storyboard(sid)  # type: ignore[return-value]


def list_storyboards() -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM storyboards ORDER BY updated_at DESC").fetchall()
            return [_row_to_storyboard(r) for r in rows]
        finally:
            conn.close()


def get_storyboard(story_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM storyboards WHERE id = ?", (story_id,)).fetchone()
            return _row_to_storyboard(row) if row else None
        finally:
            conn.close()


def _row_to_storyboard(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "title": row["title"],
        "topic": row["topic"],
        "language": row["language"],
        "script": row["script"],
        "scenes": json.loads(row["scenes_json"]),
        "story_bible": json.loads(row["story_bible_json"]),
        "provider_mode": row["provider_mode"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


# ---- Environments ----
def create_environment(payload: dict[str, Any]) -> dict[str, Any]:
    init_studio_db()
    eid = f"ENV-{uuid.uuid4().hex[:6].upper()}"
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO environments (
                    id, name, mood, lighting, atmosphere, palette, prompt_suffix,
                    preset_3d, reference_asset_id, consistency_locked, created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    eid,
                    payload["name"],
                    payload.get("mood", ""),
                    payload.get("lighting", "3-Point Studio"),
                    payload.get("atmosphere", "Clean"),
                    payload.get("palette", "Obsidian & Violet"),
                    payload.get("prompt_suffix", ""),
                    payload.get("preset_3d", "cyber_grid"),
                    payload.get("reference_asset_id"),
                    1 if payload.get("consistency_locked", True) else 0,
                    now,
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_environment(eid)  # type: ignore[return-value]


def list_environments() -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM environments ORDER BY updated_at DESC").fetchall()
            return [_row_to_environment(r) for r in rows]
        finally:
            conn.close()


def get_environment(env_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM environments WHERE id = ?", (env_id,)).fetchone()
            return _row_to_environment(row) if row else None
        finally:
            conn.close()


def update_environment(env_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    existing = get_environment(env_id)
    if not existing:
        return None
    merged = {**existing, **{k: v for k, v in patch.items() if v is not None}}
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE environments SET
                    name = ?, mood = ?, lighting = ?, atmosphere = ?, palette = ?,
                    prompt_suffix = ?, preset_3d = ?, reference_asset_id = ?,
                    consistency_locked = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    merged["name"],
                    merged["mood"],
                    merged["lighting"],
                    merged["atmosphere"],
                    merged["palette"],
                    merged["prompt_suffix"],
                    merged["preset_3d"],
                    merged.get("reference_asset_id"),
                    1 if merged["consistency_locked"] else 0,
                    now,
                    env_id,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_environment(env_id)


def delete_environment(env_id: str) -> bool:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM environments WHERE id = ?", (env_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def _row_to_environment(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "mood": row["mood"],
        "lighting": row["lighting"],
        "atmosphere": row["atmosphere"],
        "palette": row["palette"],
        "prompt_suffix": row["prompt_suffix"],
        "preset_3d": row["preset_3d"],
        "reference_asset_id": row["reference_asset_id"],
        "consistency_locked": bool(row["consistency_locked"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


# ---- Workspace Auto-Save Snapshots ----
def save_workspace_snapshot(
    workspace_key: str,
    state: dict[str, Any],
    project_id: str | None = None,
) -> dict[str, Any]:
    init_studio_db()
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT OR REPLACE INTO workspace_snapshots (
                    workspace_key, project_id, state_json, updated_at
                ) VALUES (?,?,?,?)
                """,
                (workspace_key, project_id, json.dumps(state), now),
            )
            conn.commit()
        finally:
            conn.close()
    return {
        "workspace_key": workspace_key,
        "project_id": project_id,
        "state": state,
        "updated_at": now,
    }


def get_workspace_snapshot(workspace_key: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM workspace_snapshots WHERE workspace_key = ?",
                (workspace_key,),
            ).fetchone()
            if not row:
                return None
            return {
                "workspace_key": row["workspace_key"],
                "project_id": row["project_id"],
                "state": json.loads(row["state_json"]),
                "updated_at": row["updated_at"],
            }
        finally:
            conn.close()


def delete_workspace_snapshot(workspace_key: str) -> bool:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = conn.execute(
                "DELETE FROM workspace_snapshots WHERE workspace_key = ?",
                (workspace_key,),
            )
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


# ---- Persistent Video Render Jobs ----
def upsert_render_job(status_obj: dict[str, Any], request_dict: dict[str, Any]) -> None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT OR REPLACE INTO render_jobs (
                    job_id, project_name, status, progress_pct, current_stage, error,
                    output_url, output_asset_id, output_size_bytes, total_duration_sec,
                    export_format, request_json, created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    status_obj["job_id"],
                    status_obj["project_name"],
                    status_obj["status"],
                    float(status_obj.get("progress_pct", 0.0)),
                    status_obj.get("current_stage", "Queued"),
                    status_obj.get("error"),
                    status_obj.get("output_url"),
                    status_obj.get("output_asset_id"),
                    int(status_obj.get("output_size_bytes", 0)),
                    float(status_obj.get("total_duration_sec", 0.0)),
                    status_obj.get("export_format", "mp4"),
                    json.dumps(request_dict),
                    status_obj["created_at"],
                    status_obj["updated_at"],
                ),
            )
            conn.commit()
        finally:
            conn.close()


def _row_to_render_entry(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "status_obj": {
            "job_id": row["job_id"],
            "project_name": row["project_name"],
            "status": row["status"],
            "progress_pct": float(row["progress_pct"]),
            "current_stage": row["current_stage"],
            "error": row["error"],
            "output_url": row["output_url"],
            "output_asset_id": row["output_asset_id"],
            "output_size_bytes": int(row["output_size_bytes"]),
            "total_duration_sec": float(row["total_duration_sec"]),
            "export_format": row["export_format"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        },
        "request": json.loads(row["request_json"]),
    }


def get_render_job_row(job_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM render_jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
            return _row_to_render_entry(row) if row else None
        finally:
            conn.close()


def list_render_job_rows(limit: int = 50) -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM render_jobs ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
            return [_row_to_render_entry(r) for r in rows]
        finally:
            conn.close()


def mark_stale_render_jobs_failed() -> None:
    init_studio_db()
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE render_jobs
                SET status = 'failed',
                    current_stage = 'Interrupted by server restart',
                    error = COALESCE(error, 'Render worker stopped during server restart. Click Retry to re-run.'),
                    updated_at = ?
                WHERE status IN ('queued', 'running', 'processing')
                """,
                (now,),
            )
            conn.commit()
        finally:
            conn.close()


# ---- Free API Quota Usage & Cooldown Persistence ----
def _today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def record_provider_usage(provider: str, requests: int = 1, units_estimated: int = 0) -> None:
    init_studio_db()
    today = _today_utc()
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO provider_usage_daily (
                    provider, usage_date, request_count, units_estimated, last_used_at
                ) VALUES (?,?,?,?,?)
                ON CONFLICT(provider, usage_date) DO UPDATE SET
                    request_count = request_count + excluded.request_count,
                    units_estimated = units_estimated + excluded.units_estimated,
                    last_used_at = excluded.last_used_at
                """,
                (provider, today, requests, units_estimated, now),
            )
            conn.commit()
        finally:
            conn.close()


def get_provider_usage_today(provider: str) -> dict[str, Any]:
    init_studio_db()
    today = _today_utc()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM provider_usage_daily WHERE provider = ? AND usage_date = ?",
                (provider, today),
            ).fetchone()
            if not row:
                return {
                    "provider": provider,
                    "usage_date": today,
                    "request_count": 0,
                    "units_estimated": 0,
                    "last_used_at": None,
                }
            return {
                "provider": row["provider"],
                "usage_date": row["usage_date"],
                "request_count": int(row["request_count"]),
                "units_estimated": int(row["units_estimated"]),
                "last_used_at": row["last_used_at"],
            }
        finally:
            conn.close()


def set_provider_cooldown(
    provider: str,
    status: str,
    cooldown_until: str | None,
    reason: str,
    remaining_hint: str | None = None,
) -> None:
    init_studio_db()
    now = _now_iso()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT OR REPLACE INTO provider_cooldowns (
                    provider, status, cooldown_until, reason, remaining_hint, updated_at
                ) VALUES (?,?,?,?,?,?)
                """,
                (provider, status, cooldown_until, reason, remaining_hint, now),
            )
            conn.commit()
        finally:
            conn.close()


def get_provider_cooldown(provider: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM provider_cooldowns WHERE provider = ?", (provider,)
            ).fetchone()
            if not row:
                return None
            return {
                "provider": row["provider"],
                "status": row["status"],
                "cooldown_until": row["cooldown_until"],
                "reason": row["reason"],
                "remaining_hint": row["remaining_hint"],
                "updated_at": row["updated_at"],
            }
        finally:
            conn.close()


def clear_provider_cooldown(provider: str) -> None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("DELETE FROM provider_cooldowns WHERE provider = ?", (provider,))
            conn.commit()
        finally:
            conn.close()


# ---- Voice Library ----
def _row_to_voice_clip(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "asset_id": row["asset_id"],
        "title": row["title"],
        "source_mode": row["source_mode"],
        "character_id": row["character_id"],
        "duration_sec": float(row["duration_sec"] or 0.0),
        "format": row["format"],
        "waveform_peaks": json.loads(row["waveform_peaks_json"] or "[]"),
        "notes": row["notes"] or "",
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _sync_character_clip_membership(conn: sqlite3.Connection, asset_id: str, char_id: str | None) -> None:
    rows = conn.execute("SELECT id, voice_clip_ids_json FROM characters").fetchall()
    for r in rows:
        cid = r["id"]
        clips: list[str] = json.loads(r["voice_clip_ids_json"] or "[]")
        changed = False
        if char_id and cid == char_id:
            if asset_id not in clips:
                clips.append(asset_id)
                changed = True
        else:
            if asset_id in clips:
                clips = [x for x in clips if x != asset_id]
                changed = True
        if changed:
            conn.execute(
                "UPDATE characters SET voice_clip_ids_json = ? WHERE id = ?",
                (json.dumps(clips), cid),
            )


def upsert_voice_library_item(payload: dict[str, Any]) -> dict[str, Any]:
    init_studio_db()
    now = _now_iso()
    asset_id = payload["asset_id"]
    with _DB_LOCK:
        conn = _connect()
        try:
            existing = conn.execute(
                "SELECT * FROM voice_library WHERE asset_id = ?", (asset_id,)
            ).fetchone()
            if existing:
                clip_id = existing["id"]
                conn.execute(
                    """
                    UPDATE voice_library SET
                        title = ?, source_mode = ?, character_id = ?,
                        duration_sec = ?, format = ?, waveform_peaks_json = ?,
                        notes = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        payload.get("title", existing["title"]),
                        payload.get("source_mode", existing["source_mode"]),
                        payload.get("character_id", existing["character_id"]),
                        float(payload.get("duration_sec", existing["duration_sec"])),
                        payload.get("format", existing["format"]),
                        json.dumps(payload.get("waveform_peaks", json.loads(existing["waveform_peaks_json"] or "[]"))),
                        payload.get("notes", existing["notes"]),
                        now,
                        clip_id,
                    ),
                )
                char_id = payload.get("character_id", existing["character_id"])
            else:
                clip_id = f"vcl_{uuid.uuid4().hex[:10]}"
                char_id = payload.get("character_id")
                conn.execute(
                    """
                    INSERT INTO voice_library (
                        id, asset_id, title, source_mode, character_id,
                        duration_sec, format, waveform_peaks_json, notes,
                        created_at, updated_at
                    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
                    """,
                    (
                        clip_id,
                        asset_id,
                        payload.get("title", f"Voice Clip {asset_id[:6]}"),
                        payload.get("source_mode", "upload"),
                        char_id,
                        float(payload.get("duration_sec", 0.0)),
                        payload.get("format", "wav"),
                        json.dumps(payload.get("waveform_peaks", [])),
                        payload.get("notes", ""),
                        now,
                        now,
                    ),
                )
            if char_id is not None:
                _sync_character_clip_membership(conn, asset_id, char_id)
            conn.commit()
            row = conn.execute("SELECT * FROM voice_library WHERE id = ?", (clip_id,)).fetchone()
            return _row_to_voice_clip(row)
        finally:
            conn.close()


def list_voice_library_items(character_id: str | None = None) -> list[dict[str, Any]]:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            if character_id:
                rows = conn.execute(
                    "SELECT * FROM voice_library WHERE character_id = ? ORDER BY created_at DESC",
                    (character_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM voice_library ORDER BY created_at DESC"
                ).fetchall()
            return [_row_to_voice_clip(r) for r in rows]
        finally:
            conn.close()


def get_voice_library_item(clip_id: str) -> dict[str, Any] | None:
    init_studio_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM voice_library WHERE id = ? OR asset_id = ?", (clip_id, clip_id)
            ).fetchone()
            return _row_to_voice_clip(row) if row else None
        finally:
            conn.close()


def update_voice_library_item(clip_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    existing = get_voice_library_item(clip_id)
    if not existing:
        return None
    now = _now_iso()
    new_title = patch["title"] if patch.get("title") is not None else existing["title"]
    has_char_patch = "character_id" in patch
    new_char_id = patch["character_id"] if has_char_patch else existing["character_id"]
    if new_char_id == "":
        new_char_id = None
    new_notes = patch["notes"] if patch.get("notes") is not None else existing["notes"]
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE voice_library SET title = ?, character_id = ?, notes = ?, updated_at = ? WHERE id = ?",
                (new_title, new_char_id, new_notes, now, existing["id"]),
            )
            if has_char_patch:
                _sync_character_clip_membership(conn, existing["asset_id"], new_char_id)
            conn.commit()
            row = conn.execute("SELECT * FROM voice_library WHERE id = ?", (existing["id"],)).fetchone()
            return _row_to_voice_clip(row) if row else None
        finally:
            conn.close()


def delete_voice_library_item(clip_id: str) -> dict[str, Any] | None:
    existing = get_voice_library_item(clip_id)
    if not existing:
        return None
    with _DB_LOCK:
        conn = _connect()
        try:
            _sync_character_clip_membership(conn, existing["asset_id"], None)
            conn.execute("DELETE FROM voice_library WHERE id = ?", (existing["id"],))
            conn.commit()
            return existing
        finally:
            conn.close()
