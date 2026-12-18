"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Box,
  Camera,
  Copy,
  Download,
  Film,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Smile,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { CAMERA_PRESETS } from "@/lib/studio-data";
import type {
  BodyAnimationId,
  EnvironmentPresetId,
  FacialExpressionId,
  Scene3DConfig,
} from "@/components/three-d/studio-3d-viewport";

const Studio3DViewport = dynamic(
  () => import("@/components/three-d/studio-3d-viewport").then((m) => m.Studio3DViewport),
  {
    ssr: false,
    loading: () => (
      <div className="h-[460px] w-full rounded-2xl border border-[var(--border-subtle)] bg-[#07080d] flex items-center justify-center text-xs font-mono text-slate-400">
        Loading Real-Time 3D Engine...
      </div>
    ),
  }
);

interface SavedChar {
  id: string;
  name: string;
  model_3d_preset: string;
  glb_asset_id?: string | null;
}

interface SavedEnv {
  id: string;
  name: string;
  preset_3d: string;
}

interface SavedProject3DOption {
  id: string;
  name: string;
}

const DEFAULT_SCENES: Scene3DConfig[] = [
  {
    id: "sc-1",
    name: "Scene 1 — Intro",
    durationSec: 4,
    characterPreset: "stylized-hero",
    characterColor: "#7c3aed",
    glbUrl: null,
    animation: "wave",
    expression: "smile",
    environment: "cyber_grid",
    cameraId: "dolly-in",
    keyLightIntensity: 1.8,
    rimColor: "#8b5cf6",
    posX: 0,
    posY: 0,
    rotY: 0,
    scale: 1,
  },
  {
    id: "sc-2",
    name: "Scene 2 — Dialogue",
    durationSec: 4,
    characterPreset: "stylized-hero",
    characterColor: "#7c3aed",
    glbUrl: null,
    animation: "talk",
    expression: "speak",
    environment: "cyber_grid",
    cameraId: "close-up",
    keyLightIntensity: 1.9,
    rimColor: "#3b82f6",
    posX: 0,
    posY: 0,
    rotY: 0.2,
    scale: 1,
  },
];

export function Studio3DWorkspace() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [studioMode, setStudioMode] = useState<"beginner" | "advanced">("beginner");
  const [scenes, setScenes] = useState<Scene3DConfig[]>(DEFAULT_SCENES);
  const [activeSceneId, setActiveSceneId] = useState<string>(DEFAULT_SCENES[0].id);
  const [savedCharacters, setSavedCharacters] = useState<SavedChar[]>([]);
  const [savedEnvironments, setSavedEnvironments] = useState<SavedEnv[]>([]);
  const [savedProjects, setSavedProjects] = useState<SavedProject3DOption[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("default");
  const [projectReady, setProjectReady] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<string | null>(null);
  const [autosaveHydrated, setAutosaveHydrated] = useState(false);
  const skipFirstAutosaveRef = useRef(true);

  // Timeline playback
  const [isPlaying, setIsPlaying] = useState(true);
  const [timelineTimeSec, setTimelineTimeSec] = useState(0);

  // GLB upload & WebM render
  const [uploadingGlb, setUploadingGlb] = useState(false);
  const [renderingVideo, setRenderingVideo] = useState(false);
  const [renderedVideoUrl, setRenderedVideoUrl] = useState<string | null>(null);
  const [renderedBlob, setRenderedBlob] = useState<Blob | null>(null);
  const [sentToEditorMsg, setSentToEditorMsg] = useState<string | null>(null);

  useEffect(() => {
    const paramId =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("projectId")
        : null;
    const storedId =
      typeof window !== "undefined"
        ? window.localStorage.getItem("studio3d-active-3d-project-id")
        : null;
    setActiveProjectId(paramId || storedId || "default");
    setProjectReady(true);

    fetch(`${apiBase}/api/v1/characters`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data)) setSavedCharacters(data);
      })
      .catch(() => {});

    fetch(`${apiBase}/api/v1/environments`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data)) setSavedEnvironments(data);
      })
      .catch(() => {});

    fetch(`${apiBase}/api/v1/projects`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data)) setSavedProjects(data);
      })
      .catch(() => {});
  }, [apiBase]);

  // Project-scoped 3D Studio autosave hydration
  useEffect(() => {
    if (!projectReady) return;
    let cancelled = false;
    setAutosaveHydrated(false);
    skipFirstAutosaveRef.current = true;
    window.localStorage.setItem("studio3d-active-3d-project-id", activeProjectId);

    const workspaceKey = `studio3d:${activeProjectId}`;
    const localKey = `studio3d-3d-autosave:${activeProjectId}`;

    fetch(`${apiBase}/api/v1/autosave/${encodeURIComponent(workspaceKey)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((snap) => {
        if (cancelled) return;
        const localRaw = window.localStorage.getItem(localKey);
        const parsedLocal = localRaw ? JSON.parse(localRaw) : null;
        const restored = snap?.state?.scenes || parsedLocal?.scenes || null;
        const restoredActiveId = snap?.state?.activeSceneId || parsedLocal?.activeSceneId || null;
        if (Array.isArray(restored) && restored.length > 0) {
          setScenes(restored);
          setActiveSceneId(
            restoredActiveId && restored.some((s: Scene3DConfig) => s.id === restoredActiveId)
              ? restoredActiveId
              : restored[0].id
          );
          setIsPlaying(false);
          setAutosaveStatus("Restored saved 3D scenes");
        } else {
          setScenes(DEFAULT_SCENES);
          setActiveSceneId(DEFAULT_SCENES[0].id);
          setAutosaveStatus(null);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAutosaveHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, projectReady, apiBase]);

  // Debounced Project-Scoped 3D Studio Auto-Save
  useEffect(() => {
    if (!autosaveHydrated || !projectReady) return;
    if (skipFirstAutosaveRef.current) {
      skipFirstAutosaveRef.current = false;
      return;
    }
    const workspaceKey = `studio3d:${activeProjectId}`;
    const localKey = `studio3d-3d-autosave:${activeProjectId}`;
    const payload = { scenes, activeSceneId };
    window.localStorage.setItem(localKey, JSON.stringify(payload));
    setAutosaveStatus("Saving...");
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${apiBase}/api/v1/autosave/${encodeURIComponent(workspaceKey)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: activeProjectId === "default" ? null : activeProjectId,
            state: payload,
          }),
        });
        if (res.ok) {
          const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          setAutosaveStatus(`Auto-saved ${t}`);
        }
      } catch {
        setAutosaveStatus("Saved locally");
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [scenes, activeSceneId, autosaveHydrated, projectReady, activeProjectId, apiBase]);

  const totalDurationSec = useMemo(
    () => scenes.reduce((acc, s) => acc + Math.max(1, s.durationSec), 0),
    [scenes]
  );

  // Resolve active scene from timelineTimeSec during sequence playback
  const activeScene = useMemo(() => {
    return scenes.find((s) => s.id === activeSceneId) ?? scenes[0];
  }, [scenes, activeSceneId]);

  useEffect(() => {
    if (!isPlaying || totalDurationSec <= 0) return;
    let raf = 0;
    let last = performance.now();
    let t = timelineTimeSec;

    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      t = (t + dt) % totalDurationSec;
      setTimelineTimeSec(t);

      // Sync active scene with playhead
      let acc = 0;
      for (const sc of scenes) {
        acc += sc.durationSec;
        if (t <= acc) {
          setActiveSceneId(sc.id);
          break;
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, totalDurationSec, scenes]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateActiveScene = (patch: Partial<Scene3DConfig>) => {
    setIsPlaying(false);
    setScenes((prev) =>
      prev.map((s) => (s.id === activeScene.id ? { ...s, ...patch } : s))
    );
  };

  const handleGlbUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadingGlb(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${apiBase}/api/v1/3d/models/upload`, {
        method: "POST",
        body: form,
      });
      if (res.ok) {
        const data = await res.json();
        updateActiveScene({ glbUrl: `${apiBase}${data.url}` });
      } else {
        // Fallback local blob URL if API offline
        updateActiveScene({ glbUrl: URL.createObjectURL(file) });
      }
    } catch {
      updateActiveScene({ glbUrl: URL.createObjectURL(file) });
    } finally {
      setUploadingGlb(false);
    }
  };

  const handleAddScene = () => {
    const idx = scenes.length + 1;
    const next: Scene3DConfig = {
      ...activeScene,
      id: `sc-${Date.now()}`,
      name: `Scene ${idx}`,
    };
    setScenes((prev) => [...prev, next]);
    setActiveSceneId(next.id);
  };

  const handleRenderVideo = () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof MediaRecorder === "undefined") return;

    setRenderingVideo(true);
    setRenderedVideoUrl(null);
    setSentToEditorMsg(null);
    setTimelineTimeSec(0);
    setIsPlaying(true);

    const stream = canvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";
    const recorder = new MediaRecorder(stream, { mimeType: mime });
    const chunks: Blob[] = [];

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: "video/webm" });
      setRenderedBlob(blob);
      setRenderedVideoUrl(URL.createObjectURL(blob));
      setRenderingVideo(false);
    };

    recorder.start();
    const recordMs = Math.min(20000, Math.max(2000, totalDurationSec * 1000));
    setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, recordMs);
  };

  const handleSendToEditor = async () => {
    if (!renderedBlob) return;
    const form = new FormData();
    form.append("files", new File([renderedBlob], `studio3d_render_${Date.now()}.webm`, { type: "video/webm" }));
    form.append("source_type", "project");
    form.append("project_name", "3D Animation Studio");
    const res = await fetch(`${apiBase}/api/v1/editor/media/upload`, {
      method: "POST",
      body: form,
    });
    if (res.ok) {
      setSentToEditorMsg("Saved to Media Library! Open Merge Videos to combine with other clips.");
    }
  };

  const handleCreate3DProject = async () => {
    const res = await fetch(`${apiBase}/api/v1/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `3D Scene Project ${savedProjects.length + 1}`,
        folder: "3D Studio",
      }),
    });
    if (res.ok) {
      const created: SavedProject3DOption = await res.json();
      setSavedProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Mode Toggle & Render Bar */}
      <div className="glass-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl p-1 bg-black/40 border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setStudioMode("beginner")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                studioMode === "beginner"
                  ? "bg-violet-600 text-white"
                  : "text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              Beginner Mode
            </button>
            <button
              type="button"
              onClick={() => setStudioMode("advanced")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                studioMode === "advanced"
                  ? "bg-blue-600 text-white"
                  : "text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              Advanced Mode
            </button>
          </div>
          <select
            value={activeProjectId}
            onChange={(e) => setActiveProjectId(e.target.value)}
            aria-label="Active 3D Project"
            className="rounded-xl border border-[var(--border-subtle)] bg-black/40 px-2.5 py-1.5 text-xs font-mono max-w-[175px]"
          >
            <option value="default">Default 3D Workspace</option>
            {savedProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleCreate3DProject}
            title="Create new isolated 3D project"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] hover:border-violet-400/50"
          >
            <Plus className="w-3 h-3" /> Project
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {autosaveStatus && (
            <span className="text-[11px] font-mono text-cyan-300 px-2">{autosaveStatus}</span>
          )}
          <label className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-violet-400" />
            <span>{uploadingGlb ? "Uploading..." : "Import GLB / GLTF"}</span>
            <input
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={(e) => handleGlbUpload(e.target.files?.[0])}
            />
          </label>

          <button
            type="button"
            disabled={renderingVideo}
            onClick={handleRenderVideo}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-blue-600 hover:brightness-110 disabled:opacity-45"
          >
            {renderingVideo ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{renderingVideo ? "Rendering WebM..." : "Render 3D Video"}</span>
          </button>
        </div>
      </div>

      {/* Main 3D Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Character, Environment & Scene List */}
        <aside className="xl:col-span-3 glass-card rounded-2xl p-4 space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <Users className="w-4 h-4 text-violet-400" />
              Character Library
            </div>
            <select
              value={activeScene.glbUrl ? "custom-glb" : activeScene.characterPreset}
              onChange={(e) => {
                if (e.target.value !== "custom-glb") {
                  updateActiveScene({
                    characterPreset: e.target.value as Scene3DConfig["characterPreset"],
                    glbUrl: null,
                  });
                }
              }}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            >
              <option value="stylized-hero">Stylized Hero Rig</option>
              <option value="cyber-bot">Cyber Bot Rig</option>
              <option value="companion-orb">Companion Bot Orb</option>
              {activeScene.glbUrl && <option value="custom-glb">Imported GLB/GLTF Model</option>}
            </select>

            {savedCharacters.length > 0 && (
              <select
                onChange={(e) => {
                  const ch = savedCharacters.find((c) => c.id === e.target.value);
                  if (ch) {
                    updateActiveScene({
                      characterPreset: (ch.model_3d_preset as Scene3DConfig["characterPreset"]) || "stylized-hero",
                      glbUrl: ch.glb_asset_id ? `${apiBase}/api/v1/3d/models/${ch.glb_asset_id}.glb` : null,
                    });
                  }
                }}
                defaultValue=""
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
              >
                <option value="" disabled>
                  Load Saved Character ID...
                </option>
                {savedCharacters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.id})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <Box className="w-4 h-4 text-blue-400" />
              Environment Stage
            </div>
            <select
              value={activeScene.environment}
              onChange={(e) =>
                updateActiveScene({ environment: e.target.value as EnvironmentPresetId })
              }
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            >
              <option value="cyber_grid">Cyber Grid Stage</option>
              <option value="obsidian">Obsidian Black</option>
              <option value="foundry">Foundry Deck</option>
              <option value="studio_clean">Clean Charcoal Cyclorama</option>
            </select>
            {savedEnvironments.length > 0 && (
              <select
                defaultValue=""
                onChange={(e) => {
                  const env = savedEnvironments.find((x) => x.id === e.target.value);
                  if (env) {
                    updateActiveScene({ environment: (env.preset_3d as EnvironmentPresetId) || "cyber_grid" });
                  }
                }}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
              >
                <option value="" disabled>
                  Load Saved Environment...
                </option>
                {savedEnvironments.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name} ({env.id})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Scene-by-Scene List */}
          <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-violet-400" />
                Scenes ({scenes.length})
              </span>
              <button
                type="button"
                onClick={handleAddScene}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] bg-violet-500/15 text-violet-300 border border-violet-400/30"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {scenes.map((sc) => (
                <div
                  key={sc.id}
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveSceneId(sc.id);
                  }}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-xl border text-xs cursor-pointer ${
                    sc.id === activeScene.id
                      ? "border-violet-500 bg-violet-500/15 text-white"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  <span className="truncate">{sc.name} ({sc.durationSec}s)</span>
                  {scenes.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setScenes((prev) => prev.filter((x) => x.id !== sc.id));
                      }}
                      className="text-rose-400 p-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Center: Viewport + Timeline */}
        <div className="xl:col-span-6 space-y-4">
          <Studio3DViewport
            scene={activeScene}
            isPlaying={isPlaying}
            timelineTimeSec={timelineTimeSec}
            canvasRef={canvasRef}
          />

          {/* Timeline Transport */}
          <div className="glass-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold bg-violet-600 text-white"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isPlaying ? "Pause" : "Play"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setTimelineTimeSec(0);
                    setActiveSceneId(scenes[0].id);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs border border-[var(--border-subtle)]"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </button>
              </div>
              <span className="font-mono text-xs text-blue-300">
                {timelineTimeSec.toFixed(1)}s / {totalDurationSec}s
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={totalDurationSec}
              step={0.1}
              value={timelineTimeSec}
              onChange={(e) => {
                setIsPlaying(false);
                setTimelineTimeSec(Number(e.target.value));
              }}
              className="w-full accent-violet-500"
            />
          </div>

          {/* Rendered Video Output */}
          {renderedVideoUrl && (
            <div className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-300">
                  Rendered 3D Sequence (WebM)
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={renderedVideoUrl}
                    download="studio3d_animation.webm"
                    className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs bg-violet-600 text-white"
                  >
                    <Download className="w-3.5 h-3.5" /> Download WebM
                  </a>
                  <button
                    type="button"
                    onClick={handleSendToEditor}
                    className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs border border-blue-400/40 text-blue-300"
                  >
                    <Film className="w-3.5 h-3.5" /> Save to Merge Studio
                  </button>
                </div>
              </div>
              <video src={renderedVideoUrl} controls className="w-full rounded-xl max-h-60 bg-black" />
              {sentToEditorMsg && (
                <div className="text-xs text-blue-300 flex items-center justify-between">
                  <span>{sentToEditorMsg}</span>
                  <Link href="/studio/editor" className="underline">
                    Open Merge Studio →
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Beginner / Advanced Controls */}
        <aside className="xl:col-span-3 glass-card rounded-2xl p-4 space-y-4 text-xs">
          <div className="space-y-2">
            <label className="font-semibold flex items-center gap-1.5">
              <Copy className="w-3.5 h-3.5 text-violet-400" />
              Body Animation
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "idle", label: "Idle" },
                  { id: "walk", label: "Walk" },
                  { id: "wave", label: "Wave" },
                  { id: "talk", label: "Talk" },
                  { id: "hero_pose", label: "Hero Pose" },
                ] as { id: BodyAnimationId; label: string }[]
              ).map((anim) => (
                <button
                  key={anim.id}
                  type="button"
                  onClick={() => updateActiveScene({ animation: anim.id })}
                  className={`py-1.5 rounded-lg border text-xs ${
                    activeScene.animation === anim.id
                      ? "border-violet-500 bg-violet-500/20 text-white"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  {anim.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="font-semibold flex items-center gap-1.5">
              <Smile className="w-3.5 h-3.5 text-blue-400" />
              Facial Expression
            </label>
            <select
              value={activeScene.expression}
              onChange={(e) =>
                updateActiveScene({ expression: e.target.value as FacialExpressionId })
              }
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2"
            >
              <option value="neutral">Neutral</option>
              <option value="smile">Smile</option>
              <option value="speak">Speaking</option>
              <option value="surprised">Surprised</option>
              <option value="determined">Determined</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="font-semibold flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-violet-400" />
              Camera Control
            </label>
            <select
              value={activeScene.cameraId}
              onChange={(e) => updateActiveScene({ cameraId: e.target.value })}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2"
            >
              {CAMERA_PRESETS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label className="font-semibold flex items-center gap-1.5">
              <Sun className="w-3.5 h-3.5 text-blue-400" />
              Lighting & Accent
            </label>
            <div>
              <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                <span>Key Intensity</span>
                <span className="font-mono">{activeScene.keyLightIntensity}</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={3.5}
                step={0.1}
                value={activeScene.keyLightIntensity}
                onChange={(e) =>
                  updateActiveScene({ keyLightIntensity: Number(e.target.value) })
                }
                className="w-full accent-blue-500"
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--text-secondary)]">Rim Light Color</span>
              <input
                type="color"
                value={activeScene.rimColor}
                onChange={(e) => updateActiveScene({ rimColor: e.target.value })}
                className="h-7 w-12 rounded border border-[var(--border-subtle)] bg-transparent"
              />
            </div>
          </div>

          {studioMode === "advanced" && (
            <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
              <div className="font-semibold text-blue-300">Advanced Transform & Scene</div>
              <div>
                <label className="text-[11px] text-[var(--text-secondary)]">Scene Name</label>
                <input
                  type="text"
                  value={activeScene.name}
                  onChange={(e) => updateActiveScene({ name: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 mt-1"
                />
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-secondary)]">Duration (sec)</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={activeScene.durationSec}
                  onChange={(e) =>
                    updateActiveScene({ durationSec: Math.max(1, Number(e.target.value) || 2) })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 mt-1 font-mono"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Position X</span>
                  <span className="font-mono">{activeScene.posX}</span>
                </div>
                <input
                  type="range"
                  min={-2.5}
                  max={2.5}
                  step={0.1}
                  value={activeScene.posX}
                  onChange={(e) => updateActiveScene({ posX: Number(e.target.value) })}
                  className="w-full accent-violet-500"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Rotation Y</span>
                  <span className="font-mono">{activeScene.rotY.toFixed(1)} rad</span>
                </div>
                <input
                  type="range"
                  min={-3.14}
                  max={3.14}
                  step={0.1}
                  value={activeScene.rotY}
                  onChange={(e) => updateActiveScene({ rotY: Number(e.target.value) })}
                  className="w-full accent-violet-500"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Scale</span>
                  <span className="font-mono">{activeScene.scale}x</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={activeScene.scale}
                  onChange={(e) => updateActiveScene({ scale: Number(e.target.value) })}
                  className="w-full accent-violet-500"
                />
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
