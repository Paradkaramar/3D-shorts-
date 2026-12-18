"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  Film,
  FolderOpen,
  Languages,
  Layers,
  Loader2,
  Music,
  Plus,
  Redo2,
  RefreshCw,
  Replace,
  RotateCcw,
  Scissors,
  Sliders,
  Sparkles,
  Subtitles,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  XCircle,
  ZoomIn,
} from "lucide-react";
import {
  type AspectRatioExport,
  type AudioTrackClipSpec,
  clipEffectiveDuration,
  computeClipLayout,
  DEFAULT_PROJECT_STATE,
  type EditorProjectState,
  formatBytes,
  formatTimecode,
  type FormatExport,
  type FpsExport,
  type MediaAsset,
  type RenderJobStatus,
  type ResolutionExport,
  type SubtitleFontName,
  type SubtitlePosition,
  TRANSITION_OPTIONS,
  type TransitionType,
  type VideoClipSpec,
  type WatermarkPosition,
} from "@/lib/editor-types";
import { PreviewPlayer } from "@/components/video-editor/preview-player";

type RightTab = "clip" | "audio" | "overlays" | "export";
type LibraryTab = "all" | "imported" | "audio_wm";

interface SavedProjectOption {
  id: string;
  name: string;
  folder?: string;
}

export function EditorWorkspace() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  // Media library state
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>("all");
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  // Project + Undo / Redo stacks (project-scoped auto-save)
  const [savedProjects, setSavedProjects] = useState<SavedProjectOption[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("default");
  const [projectSelectorReady, setProjectSelectorReady] = useState(false);
  const [project, setProject] = useState<EditorProjectState>(DEFAULT_PROJECT_STATE);
  const [undoStack, setUndoStack] = useState<EditorProjectState[]>([]);
  const [redoStack, setRedoStack] = useState<EditorProjectState[]>([]);

  // Selection & timeline UI state
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("clip");
  const [timelineZoom, setTimelineZoom] = useState<number>(100);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [draggedClipId, setDraggedClipId] = useState<string | null>(null);

  // Subtitle script, STT & translation helpers
  const [subtitleScript, setSubtitleScript] = useState("");
  const [generatingSubs, setGeneratingSubs] = useState(false);
  const [transcribingSubs, setTranscribingSubs] = useState(false);
  const [translatingSubs, setTranslatingSubs] = useState(false);
  const [subTranslateLang, setSubTranslateLang] = useState("Hindi");
  const [subStatusNotice, setSubStatusNotice] = useState<string | null>(null);

  // Render job state
  const [activeJob, setActiveJob] = useState<RenderJobStatus | null>(null);
  const [renderJobs, setRenderJobs] = useState<RenderJobStatus[]>([]);
  const [renderErr, setRenderErr] = useState<string | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<string | null>(null);
  const [autosaveHydrated, setAutosaveHydrated] = useState(false);
  const skipFirstAutosaveRef = useRef(true);
  const autoImportedRef = useRef<string | null>(null);

  const commitProject = useCallback(
    (updater: (prev: EditorProjectState) => EditorProjectState) => {
      setProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setUndoStack((u) => [...u.slice(-39), prev]);
        setRedoStack([]);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setProject((curr) => {
        setRedoStack((r) => [...r, curr]);
        return previous;
      });
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setProject((curr) => {
        setUndoStack((u) => [...u, curr]);
        return next;
      });
      return r.slice(0, -1);
    });
  }, []);

  // Keyboard shortcuts Ctrl+Z / Ctrl+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleUndo, handleRedo]);

  const fetchMediaLibrary = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/editor/media`);
      if (res.ok) {
        const list: MediaAsset[] = await res.json();
        setAssets(list);
      }
    } catch {
      // backend offline handled gracefully
    }
  }, [apiBase]);

  const fetchRenderJobs = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/editor/render`);
      if (res.ok) {
        const jobs: RenderJobStatus[] = await res.json();
        setRenderJobs(jobs);
      }
    } catch {
      // ignore
    }
  }, [apiBase]);

  const fetchSavedProjects = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/projects`);
      if (res.ok) {
        const list: SavedProjectOption[] = await res.json();
        setSavedProjects(list);
      }
    } catch {
      // ignore
    }
  }, [apiBase]);

  // Resolve initial activeProjectId from URL ?projectId= or localStorage
  useEffect(() => {
    const paramId =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("projectId")
        : null;
    const storedId =
      typeof window !== "undefined"
        ? window.localStorage.getItem("studio3d-active-editor-project-id")
        : null;
    setActiveProjectId(paramId || storedId || "default");
    setProjectSelectorReady(true);
    fetchMediaLibrary();
    fetchRenderJobs();
    fetchSavedProjects();
  }, [fetchMediaLibrary, fetchRenderJobs, fetchSavedProjects]);

  // Hydrate project-scoped autosave snapshot whenever activeProjectId changes
  useEffect(() => {
    if (!projectSelectorReady) return;
    let cancelled = false;
    setAutosaveHydrated(false);
    skipFirstAutosaveRef.current = true;
    setUndoStack([]);
    setRedoStack([]);
    window.localStorage.setItem("studio3d-active-editor-project-id", activeProjectId);

    const workspaceKey = `editor:${activeProjectId}`;
    const localKey = `studio3d-editor-autosave:${activeProjectId}`;

    fetch(`${apiBase}/api/v1/autosave/${encodeURIComponent(workspaceKey)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((snap) => {
        if (cancelled) return;
        const localRaw = window.localStorage.getItem(localKey);
        const restored = snap?.state || (localRaw ? JSON.parse(localRaw) : null);
        if (restored && typeof restored === "object" && Array.isArray(restored.clips)) {
          setProject(restored);
          setSelectedClipId(restored.clips[0]?.id ?? null);
          setAutosaveStatus("Restored project timeline");
        } else {
          const matchedProj = savedProjects.find((p) => p.id === activeProjectId);
          setProject({
            ...DEFAULT_PROJECT_STATE,
            project_name: matchedProj?.name || DEFAULT_PROJECT_STATE.project_name,
          });
          setSelectedClipId(null);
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
  }, [activeProjectId, projectSelectorReady, apiBase]); // eslint-disable-line react-hooks/exhaustive-deps

  // Debounced Project-Scoped Auto-Save (Backend + localStorage)
  useEffect(() => {
    if (!autosaveHydrated || !projectSelectorReady) return;
    if (skipFirstAutosaveRef.current) {
      skipFirstAutosaveRef.current = false;
      return;
    }
    const workspaceKey = `editor:${activeProjectId}`;
    const localKey = `studio3d-editor-autosave:${activeProjectId}`;
    window.localStorage.setItem(localKey, JSON.stringify(project));
    setAutosaveStatus("Saving...");
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${apiBase}/api/v1/autosave/${encodeURIComponent(workspaceKey)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: activeProjectId === "default" ? null : activeProjectId,
            state: project,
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
  }, [project, autosaveHydrated, projectSelectorReady, activeProjectId, apiBase]);

  // Poll active render job while queued/running
  useEffect(() => {
    if (!activeJob || !["queued", "running"].includes(activeJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${apiBase}/api/v1/editor/render/${activeJob.job_id}`);
        if (!res.ok) return;
        const updated: RenderJobStatus = await res.json();
        setActiveJob(updated);
        if (updated.status === "completed") {
          fetchMediaLibrary();
          fetchRenderJobs();
        } else if (updated.status === "failed" || updated.status === "cancelled") {
          fetchRenderJobs();
        }
      } catch {
        // ignore transient poll errors
      }
    }, 650);
    return () => clearInterval(timer);
  }, [activeJob, apiBase, fetchMediaLibrary, fetchRenderJobs]);

  const assetsById = useMemo(() => {
    const map: Record<string, MediaAsset> = {};
    for (const a of assets) map[a.id] = a;
    return map;
  }, [assets]);

  const { slots, totalDurationSec } = useMemo(
    () => computeClipLayout(project.clips),
    [project.clips]
  );

  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? project.clips[0] ?? null,
    [project.clips, selectedClipId]
  );

  const handleUploadFiles = async (
    fileList: FileList | null,
    sourceType: "upload" | "project" = "upload"
  ) => {
    if (!fileList || fileList.length === 0) return;
    setUploadErr(null);
    setUploading(true);
    try {
      const form = new FormData();
      Array.from(fileList).forEach((f) => form.append("files", f));
      form.append("source_type", sourceType);
      const res = await fetch(`${apiBase}/api/v1/editor/media/upload`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Upload failed" }));
        throw new Error(err.detail || "Upload failed");
      }
      const created: MediaAsset[] = await res.json();
      setAssets((prev) => [...created, ...prev]);

      // Automatically append newly uploaded video clips if timeline is empty
      const firstVideo = created.find((a) => a.media_kind === "video");
      if (firstVideo && project.clips.length === 0) {
        addVideoAssetToTimeline(firstVideo);
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const addVideoAssetToTimeline = useCallback(
    (asset: MediaAsset) => {
      if (asset.media_kind !== "video") return;
      const newClip: VideoClipSpec = {
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        asset_id: asset.id,
        label: asset.filename.replace(/\.[^.]+$/, ""),
        trim_start_sec: 0,
        trim_end_sec: Math.max(0.5, asset.duration_sec || 3),
        speed: 1.0,
        volume: 1.0,
        muted: false,
        fade_in_sec: 0,
        fade_out_sec: 0,
        crop: { x: 0, y: 0, width: 1, height: 1 },
        color: { brightness: 0, contrast: 1, saturation: 1, gamma: 1 },
        transition_after: { type: "cut", duration_sec: 0.5 },
      };
      commitProject((prev) => ({ ...prev, clips: [...prev.clips, newClip] }));
      setSelectedClipId(newClip.id);
      setRightTab("clip");
    },
    [commitProject]
  );

  const replaceSelectedClipWithAsset = (asset: MediaAsset) => {
    if (!selectedClip || asset.media_kind !== "video") return;
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === selectedClip.id
          ? {
              ...c,
              asset_id: asset.id,
              label: asset.filename.replace(/\.[^.]+$/, ""),
              trim_start_sec: 0,
              trim_end_sec: Math.max(0.5, asset.duration_sec || 3),
            }
          : c
      ),
    }));
  };

  const addAudioAssetToTimeline = useCallback(
    (
      asset: MediaAsset,
      trackType: AudioTrackClipSpec["track_type"] = "music"
    ) => {
      const newTrack: AudioTrackClipSpec = {
        id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        asset_id: asset.id,
        label: asset.filename.replace(/\.[^.]+$/, ""),
        track_type: trackType,
        start_offset_sec: Number(currentTimeSec.toFixed(2)),
        trim_start_sec: 0,
        trim_end_sec: Math.max(0.5, asset.duration_sec || 5),
        volume: trackType === "music" ? 0.45 : 0.95,
        muted: false,
        fade_in_sec: 0.3,
        fade_out_sec: 0.5,
      };
      commitProject((prev) => ({
        ...prev,
        audio_tracks: [...prev.audio_tracks, newTrack],
      }));
      setRightTab("audio");
    },
    [commitProject, currentTimeSec]
  );

  // Auto-import video or voiceover audio if navigated with ?addAssetId= or ?addAudioId=
  useEffect(() => {
    if (!autosaveHydrated || typeof window === "undefined" || assets.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const targetVideoId = params.get("addAssetId");
    const targetAudioId = params.get("addAudioId");
    if (targetVideoId && autoImportedRef.current !== `vid:${targetVideoId}`) {
      const found = assets.find((a) => a.id === targetVideoId && a.media_kind === "video");
      if (found) {
        autoImportedRef.current = `vid:${targetVideoId}`;
        addVideoAssetToTimeline(found);
      }
    }
    if (targetAudioId && autoImportedRef.current !== `aud:${targetAudioId}`) {
      const foundAudio = assets.find((a) => a.id === targetAudioId && a.media_kind === "audio");
      if (foundAudio) {
        autoImportedRef.current = `aud:${targetAudioId}`;
        addAudioAssetToTimeline(foundAudio, "voiceover");
      }
    }
  }, [assets, autosaveHydrated, addVideoAssetToTimeline, addAudioAssetToTimeline]);

  // Auto-import subtitle cues & style if navigated with ?addSubtitlesJobId=<id> from Subtitles Studio
  useEffect(() => {
    if (!autosaveHydrated || typeof window === "undefined") return;
    const subJobId = new URLSearchParams(window.location.search).get("addSubtitlesJobId");
    if (!subJobId || autoImportedRef.current === `sub:${subJobId}`) return;
    autoImportedRef.current = `sub:${subJobId}`;
    fetch(`${apiBase}/api/v1/generations/${subJobId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((job) => {
        const cues = job?.settings?.cues;
        if (Array.isArray(cues) && cues.length > 0) {
          commitProject((prev) => ({
            ...prev,
            subtitles: cues,
            subtitle_style: job.settings?.subtitle_style || prev.subtitle_style,
            export_settings: { ...prev.export_settings, include_subtitles: true },
          }));
          setRightTab("overlays");
          setSubStatusNotice(`Imported ${cues.length} subtitle cues`);
        }
      })
      .catch(() => {});
  }, [autosaveHydrated, apiBase, commitProject]);

  const updateClip = (clipId: string, patch: Partial<VideoClipSpec>) => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
    }));
  };

  const duplicateClip = (clipId: string) => {
    commitProject((prev) => {
      const idx = prev.clips.findIndex((c) => c.id === clipId);
      if (idx === -1) return prev;
      const orig = prev.clips[idx];
      const copy: VideoClipSpec = {
        ...orig,
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: `${orig.label} (Copy)`,
      };
      const next = [...prev.clips];
      next.splice(idx + 1, 0, copy);
      return { ...prev, clips: next };
    });
  };

  const removeClip = (clipId: string) => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.id !== clipId),
    }));
    if (selectedClipId === clipId) setSelectedClipId(null);
  };

  const moveClip = (clipId: string, delta: -1 | 1) => {
    commitProject((prev) => {
      const idx = prev.clips.findIndex((c) => c.id === clipId);
      const target = idx + delta;
      if (idx === -1 || target < 0 || target >= prev.clips.length) return prev;
      const next = [...prev.clips];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, clips: next };
    });
  };

  const reorderClipsByDrag = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    commitProject((prev) => {
      const fromIdx = prev.clips.findIndex((c) => c.id === fromId);
      const toIdx = prev.clips.findIndex((c) => c.id === toId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev.clips];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, clips: next };
    });
  };

  const handleSplitAtPlayhead = () => {
    const slot =
      slots.find((s) => currentTimeSec > s.startSec + 0.15 && currentTimeSec < s.endSec - 0.15) ??
      null;
    if (!slot) return;

    const elapsedTimeline = currentTimeSec - slot.startSec;
    const splitMediaTime = Number(
      (slot.clip.trim_start_sec + elapsedTimeline * slot.clip.speed).toFixed(3)
    );
    if (
      splitMediaTime <= slot.clip.trim_start_sec + 0.1 ||
      splitMediaTime >= slot.clip.trim_end_sec - 0.1
    ) {
      return;
    }

    commitProject((prev) => {
      const idx = prev.clips.findIndex((c) => c.id === slot.clip.id);
      if (idx === -1) return prev;
      const firstHalf: VideoClipSpec = {
        ...slot.clip,
        trim_end_sec: splitMediaTime,
        transition_after: { type: "cut", duration_sec: 0.4 },
      };
      const secondHalf: VideoClipSpec = {
        ...slot.clip,
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: `${slot.clip.label} (Part 2)`,
        trim_start_sec: splitMediaTime,
      };
      const next = [...prev.clips];
      next.splice(idx, 1, firstHalf, secondHalf);
      return { ...prev, clips: next };
    });
  };

  const handleGenerateAutoSubtitles = async () => {
    if (project.clips.length === 0) return;
    setGeneratingSubs(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/editor/subtitles/auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          script_text: subtitleScript,
          clip_durations_sec: project.clips.map((c) => clipEffectiveDuration(c)),
          clip_labels: project.clips.map((c) => c.label),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        commitProject((prev) => ({ ...prev, subtitles: data.cues }));
      }
    } finally {
      setGeneratingSubs(false);
    }
  };

  const handleTranscribeMediaSubtitles = async () => {
    const targetAssetId =
      project.audio_tracks[0]?.asset_id ||
      selectedClip?.asset_id ||
      project.clips[0]?.asset_id;
    if (!targetAssetId) return;
    setTranscribingSubs(true);
    setSubStatusNotice("Submitting Groq Whisper STT...");
    try {
      const res = await fetch(`${apiBase}/api/v1/subtitles/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          asset_id: targetAssetId,
          model_id: "groq-whisper-large-v3-turbo",
          source_language: "Auto Detect",
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Speech-to-text failed" }));
        throw new Error(err.detail || "Speech-to-text failed");
      }
      let job = await res.json();
      const deadline = Date.now() + 90_000;
      while (["queued", "processing", "running"].includes(job.status) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 700));
        const pRes = await fetch(`${apiBase}/api/v1/generations/${job.id}`);
        if (pRes.ok) job = await pRes.json();
      }
      if (job.status === "completed" && Array.isArray(job.settings?.cues)) {
        commitProject((prev) => ({ ...prev, subtitles: job.settings.cues }));
        setSubStatusNotice(
          `Transcribed ${job.settings.cues.length} cues (${job.settings.detected_language || "auto"})`
        );
      } else {
        throw new Error(job.error || job.stage || "Transcription did not complete");
      }
    } catch (err) {
      setSubStatusNotice(err instanceof Error ? err.message : "Transcription failed");
    } finally {
      setTranscribingSubs(false);
    }
  };

  const handleTranslateEditorSubs = async () => {
    if (project.subtitles.length === 0) return;
    setTranslatingSubs(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/subtitles/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cues: project.subtitles,
          target_language: subTranslateLang,
          llm_provider: "auto",
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Translation failed" }));
        throw new Error(err.detail || "Translation failed");
      }
      const data = await res.json();
      commitProject((prev) => ({ ...prev, subtitles: data.cues }));
      setSubStatusNotice(`Translated to ${subTranslateLang} (${data.provider_used})`);
    } catch (err) {
      setSubStatusNotice(err instanceof Error ? err.message : "Translation failed");
    } finally {
      setTranslatingSubs(false);
    }
  };

  const handleDownloadEditorSubs = async (fmt: "srt" | "vtt" | "txt") => {
    if (project.subtitles.length === 0) return;
    const res = await fetch(`${apiBase}/api/v1/subtitles/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cues: project.subtitles, format: fmt }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fmt === "txt" ? "studio3d_transcript.txt" : `studio3d_subtitles.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleStartRender = async () => {
    if (project.clips.length === 0) return;
    setRenderErr(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/editor/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(project),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Render submission failed" }));
        throw new Error(err.detail || "Render submission failed");
      }
      const job: RenderJobStatus = await res.json();
      setActiveJob(job);
      setRightTab("export");
    } catch (err) {
      setRenderErr(err instanceof Error ? err.message : "Render failed to start");
    }
  };

  const handleCancelJob = async (jobId: string) => {
    const res = await fetch(`${apiBase}/api/v1/editor/render/${jobId}/cancel`, { method: "POST" });
    if (res.ok) {
      const job: RenderJobStatus = await res.json();
      setActiveJob(job);
      fetchRenderJobs();
    }
  };

  const handleRetryJob = async (jobId: string) => {
    const res = await fetch(`${apiBase}/api/v1/editor/render/${jobId}/retry`, { method: "POST" });
    if (res.ok) {
      const job: RenderJobStatus = await res.json();
      setActiveJob(job);
    }
  };

  const handleCreateEditorProject = async () => {
    const newName = `Edit Sequence ${savedProjects.length + 1}`;
    try {
      const res = await fetch(`${apiBase}/api/v1/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName, folder: "Video Merge" }),
      });
      if (res.ok) {
        const created: SavedProjectOption = await res.json();
        setSavedProjects((prev) => [created, ...prev]);
        setActiveProjectId(created.id);
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    const res = await fetch(`${apiBase}/api/v1/editor/media/${assetId}`, { method: "DELETE" });
    if (res.ok) {
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.filter((c) => c.asset_id !== assetId),
        audio_tracks: prev.audio_tracks.filter((a) => a.asset_id !== assetId),
      }));
    }
  };

  const filteredAssets = useMemo(() => {
    if (libraryTab === "imported") {
      return assets.filter((a) => a.source_type !== "upload");
    }
    if (libraryTab === "audio_wm") {
      return assets.filter((a) => a.media_kind === "audio" || a.media_kind === "image");
    }
    return assets;
  }, [assets, libraryTab]);

  const selectedAssetMeta = selectedClip ? assetsById[selectedClip.asset_id] : undefined;
  const maxSourceDuration = selectedAssetMeta?.duration_sec || selectedClip?.trim_end_sec || 10;
  const pxPerSec = Math.round(48 * (timelineZoom / 100));

  return (
    <div className="space-y-4">
      {/* Simple 4-Step Multi-Video Merge Guide */}
      <div className="glass-card rounded-2xl px-4 py-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        {[
          { step: "1. Upload / Import", active: assets.length === 0, done: assets.length > 0 },
          { step: "2. Arrange Clips", active: assets.length > 0 && project.clips.length === 0, done: project.clips.length > 0 },
          { step: "3. Preview & Mix", active: project.clips.length > 0 && !activeJob, done: Boolean(activeJob) },
          { step: "4. Merge & Export", active: activeJob?.status === "running", done: activeJob?.status === "completed" },
        ].map((item) => (
          <div
            key={item.step}
            className={`rounded-xl px-3 py-1.5 border flex items-center justify-between ${
              item.done
                ? "border-blue-500/40 bg-blue-500/10 text-blue-200"
                : item.active
                ? "border-violet-500/50 bg-violet-500/15 text-violet-200"
                : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
            }`}
          >
            <span className="font-medium truncate">{item.step}</span>
            {item.done && <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
          </div>
        ))}
      </div>

      {/* Top Studio Bar */}
      <div className="glass-panel rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <select
            value={activeProjectId}
            onChange={(e) => setActiveProjectId(e.target.value)}
            aria-label="Active Editor Project"
            className="rounded-xl border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs font-mono text-slate-200 max-w-[170px]"
          >
            <option value="default">Default Workspace</option>
            {savedProjects.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleCreateEditorProject}
            title="Create New Isolated Project Timeline"
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 px-2 py-1.5 text-[11px] hover:border-emerald-400/40"
          >
            <Plus className="w-3 h-3" /> Project
          </button>
          <input
            type="text"
            value={project.project_name}
            onChange={(e) =>
              commitProject((p) => ({ ...p, project_name: e.target.value }))
            }
            aria-label="Project Name"
            className="rounded-xl border border-white/10 bg-black/25 px-3 py-1.5 text-sm font-display font-semibold w-48 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
          />
          <div className="hidden md:flex items-center gap-2 text-xs font-mono text-slate-400">
            <span>{project.clips.length} Clips</span>
            <span>•</span>
            <span className="text-emerald-400">Total: {formatTimecode(totalDurationSec)}</span>
            {autosaveStatus && (
              <>
                <span>•</span>
                <span className="text-cyan-300">{autosaveStatus}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs border border-white/10 hover:border-cyan-400/40 disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" /> Undo
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs border border-white/10 hover:border-cyan-400/40 disabled:opacity-35"
          >
            <Redo2 className="w-3.5 h-3.5" /> Redo
          </button>
          <button
            type="button"
            disabled={project.clips.length === 0 || ["queued", "running"].includes(activeJob?.status ?? "")}
            onClick={handleStartRender}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-blue-600 hover:brightness-110 disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Merge & Export ({project.export_settings.format.toUpperCase()})
          </button>
        </div>
      </div>

      {/* Main 3-Column Editing Deck (Left Library | Center Preview | Right Inspector) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT PANEL: Asset Library */}
        <aside className="xl:col-span-3 glass-card rounded-2xl p-4 space-y-3 max-h-[600px] flex flex-col">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-semibold text-sm flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-emerald-400" />
              Media Library
            </h2>
            <button
              type="button"
              onClick={fetchMediaLibrary}
              title="Refresh media"
              className="p-1.5 rounded-lg border border-white/10 hover:border-emerald-400/40"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Multi-file Dropzone */}
          <label className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-emerald-400/40 bg-emerald-500/5 p-3 cursor-pointer hover:bg-emerald-500/10 transition-colors text-center">
            {uploading ? (
              <Loader2 className="w-5 h-5 text-emerald-400 animate-spin" />
            ) : (
              <Upload className="w-5 h-5 text-emerald-400" />
            )}
            <span className="text-xs font-medium">
              {uploading ? "Probing & Generating Thumbnails..." : "Upload Videos / Audio / Logos"}
            </span>
            <span className="text-[10px] text-slate-400">
              MP4, MOV, WebM • MP3, WAV • PNG, JPG
            </span>
            <input
              type="file"
              multiple
              accept=".mp4,.mov,.webm,.mp3,.wav,.aac,.m4a,.ogg,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => handleUploadFiles(e.target.files, "upload")}
            />
          </label>

          {uploadErr && (
            <div className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-400/30 rounded-lg p-2">
              {uploadErr}
            </div>
          )}

          {/* Source Filter Tabs */}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-black/25 p-1 border border-white/10 text-[11px]">
            <button
              type="button"
              onClick={() => setLibraryTab("all")}
              className={`py-1 rounded-lg font-medium ${
                libraryTab === "all" ? "bg-emerald-500/20 text-emerald-300" : "text-slate-400"
              }`}
            >
              All ({assets.length})
            </button>
            <button
              type="button"
              onClick={() => setLibraryTab("imported")}
              className={`py-1 rounded-lg font-medium ${
                libraryTab === "imported" ? "bg-violet-500/20 text-violet-300" : "text-slate-400"
              }`}
            >
              AI / Exports
            </button>
            <button
              type="button"
              onClick={() => setLibraryTab("audio_wm")}
              className={`py-1 rounded-lg font-medium ${
                libraryTab === "audio_wm" ? "bg-cyan-500/20 text-cyan-300" : "text-slate-400"
              }`}
            >
              Audio / Img
            </button>
          </div>

          {/* Asset List */}
          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
            {filteredAssets.length === 0 ? (
              <div className="text-center py-6 text-xs text-slate-400 space-y-1">
                <p>
                  {libraryTab === "imported"
                    ? "No AI history or exported project videos yet."
                    : "No uploaded media files yet."}
                </p>
                <p className="text-[11px] text-slate-500">
                  Upload local MP4/MOV/WebM videos above or export a sequence to populate AI / Project imports.
                </p>
              </div>
            ) : (
              filteredAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="rounded-xl border border-white/10 bg-black/25 p-2 space-y-2 hover:border-cyan-400/40 transition-colors"
                >
                  <div className="flex gap-2.5 items-center">
                    {asset.thumbnail_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`${apiBase}${asset.thumbnail_url}`}
                        alt={asset.filename}
                        className="w-16 h-11 rounded-lg object-cover bg-black shrink-0 border border-white/10"
                      />
                    ) : (
                      <div className="w-16 h-11 rounded-lg bg-violet-500/15 border border-violet-400/30 flex items-center justify-center shrink-0">
                        <Music className="w-4 h-4 text-violet-300" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate" title={asset.filename}>
                        {asset.filename}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {asset.media_kind === "video"
                          ? `${asset.width}x${asset.height} • ${asset.duration_sec.toFixed(1)}s • ${formatBytes(asset.file_size_bytes)}`
                          : asset.media_kind === "audio"
                          ? `Audio • ${asset.duration_sec.toFixed(1)}s • ${formatBytes(asset.file_size_bytes)}`
                          : `Image • ${asset.width}x${asset.height} • ${formatBytes(asset.file_size_bytes)}`}
                      </div>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className="text-[9px] font-mono uppercase px-1.5 py-0.2 rounded bg-white/5 text-cyan-300">
                          {asset.format}
                        </span>
                        {asset.source_type === "export" && (
                          <span className="text-[9px] font-mono px-1.5 rounded bg-violet-500/20 text-violet-300">
                            EXPORTED
                          </span>
                        )}
                        {asset.source_type === "ai_history" && (
                          <span className="text-[9px] font-mono px-1.5 rounded bg-emerald-500/20 text-emerald-300">
                            AI HISTORY
                          </span>
                        )}
                        {asset.source_type === "project" && (
                          <span className="text-[9px] font-mono px-1.5 rounded bg-blue-500/20 text-blue-300">
                            PROJECT
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {asset.media_kind === "video" && (
                      <>
                        <button
                          type="button"
                          onClick={() => addVideoAssetToTimeline(asset)}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg py-1 px-2 text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-500/25"
                        >
                          <Plus className="w-3 h-3" /> Add Clip
                        </button>
                        {selectedClip && (
                          <button
                            type="button"
                            onClick={() => replaceSelectedClipWithAsset(asset)}
                            title="Replace selected timeline clip"
                            aria-label="Replace selected clip"
                            className="inline-flex items-center gap-1 rounded-lg py-1 px-2 text-[11px] border border-white/10 hover:border-cyan-400/40"
                          >
                            <Replace className="w-3 h-3" />
                          </button>
                        )}
                      </>
                    )}
                    {(asset.media_kind === "audio" || asset.has_audio) && (
                      <button
                        type="button"
                        onClick={() => addAudioAssetToTimeline(asset, "music")}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg py-1 px-2 text-[11px] font-medium bg-violet-500/15 text-violet-300 border border-violet-400/30 hover:bg-violet-500/25"
                      >
                        <Music className="w-3 h-3" /> +Audio Track
                      </button>
                    )}
                    {asset.media_kind === "image" && (
                      <button
                        type="button"
                        onClick={() => {
                          commitProject((p) => ({
                            ...p,
                            watermark: {
                              ...p.watermark,
                              enabled: true,
                              mode: "image",
                              asset_id: asset.id,
                            },
                          }));
                          setRightTab("overlays");
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg py-1 px-2 text-[11px] bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                      >
                        Use Watermark
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset(asset.id)}
                      title="Delete asset"
                      className="p-1 rounded-lg border border-white/10 text-slate-400 hover:text-rose-400 hover:border-rose-400/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* CENTER PANEL: Real-Time Preview Player */}
        <section className="xl:col-span-5">
          <PreviewPlayer
            apiBase={apiBase}
            project={project}
            slots={slots}
            totalDurationSec={totalDurationSec}
            assetsById={assetsById}
            currentTimeSec={currentTimeSec}
            onTimeChange={setCurrentTimeSec}
            isPlaying={isPlaying}
            onPlayingChange={setIsPlaying}
            onSplitAtPlayhead={handleSplitAtPlayhead}
          />
        </section>

        {/* RIGHT PANEL: Editing & Export Controls */}
        <aside className="xl:col-span-4 glass-card rounded-2xl p-4 space-y-4 max-h-[600px] overflow-y-auto">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/25 p-1 border border-white/10 text-[11px]">
            {(
              [
                { id: "clip", label: "Clip & FX", icon: Sliders },
                { id: "audio", label: "Audio", icon: Volume2 },
                { id: "overlays", label: "Text/Sub", icon: Type },
                { id: "export", label: "Export", icon: Download },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRightTab(tab.id)}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded-lg font-medium transition-colors ${
                    rightTab === tab.id
                      ? "bg-gradient-to-r from-emerald-500/25 to-cyan-500/25 text-emerald-300 border border-emerald-400/30"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: CLIP, TRANSITION, SPEED, CROP, COLOR */}
          {rightTab === "clip" && (
            <div className="space-y-4 text-xs">
              {!selectedClip ? (
                <div className="text-center py-8 text-slate-400">
                  Select or add a video clip to edit trim, speed, transitions, crop, and color.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <div>
                      <div className="font-semibold text-sm truncate max-w-[200px]">
                        {selectedClip.label}
                      </div>
                      <div className="text-[10px] font-mono text-cyan-400">
                        Effective: {clipEffectiveDuration(selectedClip).toFixed(2)}s
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveClip(selectedClip.id, -1)}
                        title="Move left"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-cyan-400/40"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveClip(selectedClip.id, 1)}
                        title="Move right"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-cyan-400/40"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleSplitAtPlayhead}
                        title="Split / cut clip at playhead"
                        aria-label="Split clip at playhead"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-violet-400/40 text-violet-300"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => duplicateClip(selectedClip.id)}
                        title="Duplicate clip"
                        aria-label="Duplicate clip"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-emerald-400/40"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeClip(selectedClip.id)}
                        title="Delete clip"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-rose-400/40 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Trim Controls */}
                  <div className="space-y-2">
                    <div className="font-medium text-slate-300">Trim Clip (Seconds)</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-400">Start</label>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          max={Math.max(0, selectedClip.trim_end_sec - 0.2)}
                          aria-label="Clip Trim Start"
                          value={selectedClip.trim_start_sec}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              trim_start_sec: Math.max(
                                0,
                                Math.min(selectedClip.trim_end_sec - 0.2, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">
                          End (max {maxSourceDuration.toFixed(1)}s)
                        </label>
                        <input
                          type="number"
                          step={0.1}
                          min={selectedClip.trim_start_sec + 0.2}
                          max={maxSourceDuration}
                          aria-label="Clip Trim End"
                          value={selectedClip.trim_end_sec}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              trim_end_sec: Math.min(
                                maxSourceDuration,
                                Math.max(selectedClip.trim_start_sec + 0.2, Number(e.target.value) || 0.5)
                              ),
                            })
                          }
                          className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Transition After Clip */}
                  <div className="rounded-xl border border-violet-400/25 bg-violet-500/5 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-violet-300">Transition After Clip</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {selectedClip.transition_after.duration_sec}s
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {TRANSITION_OPTIONS.map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() =>
                            updateClip(selectedClip.id, {
                              transition_after: {
                                ...selectedClip.transition_after,
                                type: tr.id,
                              },
                            })
                          }
                          className={`py-1 px-1.5 rounded-lg text-[10px] border truncate ${
                            selectedClip.transition_after.type === tr.id
                              ? "border-violet-400 bg-violet-500/25 text-white"
                              : "border-white/10 text-slate-300"
                          }`}
                        >
                          {tr.label}
                        </button>
                      ))}
                    </div>
                    {selectedClip.transition_after.type !== "cut" && (
                      <input
                        type="range"
                        min={0.1}
                        max={3.0}
                        step={0.1}
                        value={selectedClip.transition_after.duration_sec}
                        onChange={(e) =>
                          updateClip(selectedClip.id, {
                            transition_after: {
                              ...selectedClip.transition_after,
                              duration_sec: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-violet-400"
                      />
                    )}
                  </div>

                  {/* Speed & Audio */}
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-slate-300">Playback Speed</span>
                      <span className="font-mono text-emerald-400">{selectedClip.speed}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={4.0}
                      step={0.05}
                      value={selectedClip.speed}
                      onChange={(e) =>
                        updateClip(selectedClip.id, { speed: Number(e.target.value) })
                      }
                      className="w-full accent-emerald-400"
                    />

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-slate-300">
                        Clip Audio ({Math.round(selectedClip.volume * 100)}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => updateClip(selectedClip.id, { muted: !selectedClip.muted })}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-white/10"
                      >
                        {selectedClip.muted ? (
                          <>
                            <VolumeX className="w-3 h-3 text-rose-400" /> Muted
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3 text-emerald-400" /> Active
                          </>
                        )}
                      </button>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={selectedClip.volume}
                      onChange={(e) =>
                        updateClip(selectedClip.id, { volume: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-400">Fade In (s)</label>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          step={0.1}
                          value={selectedClip.fade_in_sec}
                          onChange={(e) =>
                            updateClip(selectedClip.id, { fade_in_sec: Number(e.target.value) || 0 })
                          }
                          className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">Fade Out (s)</label>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          step={0.1}
                          value={selectedClip.fade_out_sec}
                          onChange={(e) =>
                            updateClip(selectedClip.id, { fade_out_sec: Number(e.target.value) || 0 })
                          }
                          className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1 font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Crop & Resize */}
                  <div className="rounded-xl border border-white/10 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-300">Crop & Resize</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateClip(selectedClip.id, {
                            crop: { x: 0, y: 0, width: 1, height: 1 },
                          })
                        }
                        className="text-[10px] text-cyan-400 hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(["x", "y", "width", "height"] as const).map((field) => (
                        <div key={field}>
                          <label className="text-[10px] text-slate-400 uppercase">
                            {field}: {Math.round(selectedClip.crop[field] * 100)}%
                          </label>
                          <input
                            type="range"
                            min={field === "width" || field === "height" ? 0.2 : 0}
                            max={field === "width" || field === "height" ? 1 : 0.7}
                            step={0.02}
                            value={selectedClip.crop[field]}
                            onChange={(e) =>
                              updateClip(selectedClip.id, {
                                crop: {
                                  ...selectedClip.crop,
                                  [field]: Number(e.target.value),
                                },
                              })
                            }
                            className="w-full accent-cyan-400"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Color Correction */}
                  <div className="rounded-xl border border-white/10 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-300">Color Correction</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateClip(selectedClip.id, {
                            color: { brightness: 0, contrast: 1, saturation: 1, gamma: 1 },
                          })
                        }
                        className="text-[10px] text-emerald-400 hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      <div>
                        <label className="text-[10px] text-slate-400">
                          Brightness ({selectedClip.color.brightness.toFixed(2)})
                        </label>
                        <input
                          type="range"
                          min={-0.5}
                          max={0.5}
                          step={0.02}
                          value={selectedClip.color.brightness}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              color: { ...selectedClip.color, brightness: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">
                          Contrast ({selectedClip.color.contrast.toFixed(2)})
                        </label>
                        <input
                          type="range"
                          min={0.5}
                          max={1.8}
                          step={0.05}
                          value={selectedClip.color.contrast}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              color: { ...selectedClip.color, contrast: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">
                          Saturation ({selectedClip.color.saturation.toFixed(2)})
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={2.2}
                          step={0.05}
                          value={selectedClip.color.saturation}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              color: { ...selectedClip.color, saturation: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-emerald-400"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: AUDIO MIXING */}
          {rightTab === "audio" && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Multi-Track Audio Mixer</span>
                <span className="text-[10px] text-slate-400">BGM / Voice-over / SFX</span>
              </div>

              {project.audio_tracks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/15 p-5 text-center text-slate-400 space-y-2">
                  <Music className="w-6 h-6 text-violet-400 mx-auto" />
                  <p>Upload MP3/WAV/AAC audio in the Media Library and click &quot;+Audio Track&quot; to mix background music or voice-over.</p>
                </div>
              ) : (
                project.audio_tracks.map((track) => (
                  <div key={track.id} className="rounded-xl border border-white/10 bg-black/25 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate">{track.label}</span>
                      <div className="flex items-center gap-1">
                        <select
                          value={track.track_type}
                          onChange={(e) =>
                            commitProject((p) => ({
                              ...p,
                              audio_tracks: p.audio_tracks.map((a) =>
                                a.id === track.id
                                  ? { ...a, track_type: e.target.value as AudioTrackClipSpec["track_type"] }
                                  : a
                              ),
                            }))
                          }
                          className="rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="music">Music</option>
                          <option value="voiceover">Voice-over</option>
                          <option value="sfx">SFX</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            commitProject((p) => ({
                              ...p,
                              audio_tracks: p.audio_tracks.filter((a) => a.id !== track.id),
                            }))
                          }
                          className="text-rose-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-400">Sync Offset (s)</label>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={track.start_offset_sec}
                          onChange={(e) =>
                            commitProject((p) => ({
                              ...p,
                              audio_tracks: p.audio_tracks.map((a) =>
                                a.id === track.id
                                  ? { ...a, start_offset_sec: Math.max(0, Number(e.target.value) || 0) }
                                  : a
                              ),
                            }))
                          }
                          className="w-full rounded border border-white/10 bg-black/30 px-2 py-1 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">
                          Volume ({Math.round(track.volume * 100)}%)
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="range"
                            min={0}
                            max={2}
                            step={0.05}
                            value={track.volume}
                            onChange={(e) =>
                              commitProject((p) => ({
                                ...p,
                                audio_tracks: p.audio_tracks.map((a) =>
                                  a.id === track.id ? { ...a, volume: Number(e.target.value) } : a
                                ),
                              }))
                            }
                            className="w-full accent-violet-400"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              commitProject((p) => ({
                                ...p,
                                audio_tracks: p.audio_tracks.map((a) =>
                                  a.id === track.id ? { ...a, muted: !a.muted } : a
                                ),
                              }))
                            }
                            className="p-1 rounded border border-white/10"
                          >
                            {track.muted ? (
                              <VolumeX className="w-3 h-3 text-rose-400" />
                            ) : (
                              <Volume2 className="w-3 h-3 text-emerald-400" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-400">Fade In (s)</label>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          step={0.1}
                          value={track.fade_in_sec}
                          onChange={(e) =>
                            commitProject((p) => ({
                              ...p,
                              audio_tracks: p.audio_tracks.map((a) =>
                                a.id === track.id
                                  ? { ...a, fade_in_sec: Number(e.target.value) || 0 }
                                  : a
                              ),
                            }))
                          }
                          className="w-full rounded border border-white/10 bg-black/30 px-2 py-1 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">Fade Out (s)</label>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          step={0.1}
                          value={track.fade_out_sec}
                          onChange={(e) =>
                            commitProject((p) => ({
                              ...p,
                              audio_tracks: p.audio_tracks.map((a) =>
                                a.id === track.id
                                  ? { ...a, fade_out_sec: Number(e.target.value) || 0 }
                                  : a
                              ),
                            }))
                          }
                          className="w-full rounded border border-white/10 bg-black/30 px-2 py-1 font-mono"
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 3: TEXT OVERLAYS, AUTO SUBTITLES, WATERMARK */}
          {rightTab === "overlays" && (
            <div className="space-y-4 text-xs">
              {/* Text Overlays */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Type className="w-3.5 h-3.5 text-cyan-400" /> Text Overlays
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      commitProject((p) => ({
                        ...p,
                        text_overlays: [
                          ...p.text_overlays,
                          {
                            id: `txt-${Date.now()}`,
                            text: "Studio3D Title",
                            start_sec: Number(currentTimeSec.toFixed(1)),
                            end_sec: Number((currentTimeSec + 2.5).toFixed(1)),
                            x_pct: 50,
                            y_pct: 20,
                            font_size: 42,
                            color: "#FFFFFF",
                            bg_color: "#000000",
                            opacity: 0.95,
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                  >
                    <Plus className="w-3 h-3" /> Add Text
                  </button>
                </div>

                {project.text_overlays.map((ov) => (
                  <div key={ov.id} className="rounded-xl border border-white/10 bg-black/25 p-2.5 space-y-2">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={ov.text}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            text_overlays: p.text_overlays.map((t) =>
                              t.id === ov.id ? { ...t, text: e.target.value } : t
                            ),
                          }))
                        }
                        className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          commitProject((p) => ({
                            ...p,
                            text_overlays: p.text_overlays.filter((t) => t.id !== ov.id),
                          }))
                        }
                        className="text-rose-400 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <input
                        type="number"
                        step={0.1}
                        value={ov.start_sec}
                        title="Start sec"
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            text_overlays: p.text_overlays.map((t) =>
                              t.id === ov.id ? { ...t, start_sec: Number(e.target.value) || 0 } : t
                            ),
                          }))
                        }
                        className="rounded border border-white/10 bg-black/30 px-1.5 py-1 font-mono"
                      />
                      <input
                        type="number"
                        step={0.1}
                        value={ov.end_sec}
                        title="End sec"
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            text_overlays: p.text_overlays.map((t) =>
                              t.id === ov.id ? { ...t, end_sec: Number(e.target.value) || 1 } : t
                            ),
                          }))
                        }
                        className="rounded border border-white/10 bg-black/30 px-1.5 py-1 font-mono"
                      />
                      <input
                        type="number"
                        min={14}
                        max={120}
                        value={ov.font_size}
                        title="Font size"
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            text_overlays: p.text_overlays.map((t) =>
                              t.id === ov.id ? { ...t, font_size: Number(e.target.value) || 32 } : t
                            ),
                          }))
                        }
                        className="rounded border border-white/10 bg-black/30 px-1.5 py-1 font-mono"
                      />
                      <input
                        type="color"
                        value={ov.color}
                        title="Text color"
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            text_overlays: p.text_overlays.map((t) =>
                              t.id === ov.id ? { ...t, color: e.target.value } : t
                            ),
                          }))
                        }
                        className="h-7 w-full rounded border border-white/10 bg-transparent"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Automatic Subtitles & Groq STT */}
              <div className="rounded-xl border border-white/10 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Subtitles className="w-3.5 h-3.5 text-emerald-400" />
                    Automatic Subtitles &amp; STT
                  </span>
                  <div className="flex gap-1">
                    {(["srt", "vtt", "txt"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={project.subtitles.length === 0}
                        onClick={() => handleDownloadEditorSubs(fmt)}
                        className="px-1.5 py-0.5 rounded border border-white/15 text-[10px] font-mono uppercase hover:border-cyan-400/50 disabled:opacity-40"
                      >
                        .{fmt}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={
                    (project.clips.length === 0 && project.audio_tracks.length === 0) ||
                    transcribingSubs
                  }
                  onClick={handleTranscribeMediaSubtitles}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 bg-cyan-500/20 text-cyan-200 border border-cyan-400/35 disabled:opacity-40"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {transcribingSubs
                    ? "Transcribing via Groq Whisper..."
                    : "Speech-to-Text (Groq Whisper Free)"}
                </button>

                <textarea
                  rows={2}
                  placeholder="Optional script lines (one cue per line), or leave blank to auto-cue by scene..."
                  value={subtitleScript}
                  onChange={(e) => setSubtitleScript(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/30 p-2 text-[11px]"
                />
                <button
                  type="button"
                  disabled={project.clips.length === 0 || generatingSubs}
                  onClick={handleGenerateAutoSubtitles}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 disabled:opacity-40"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {generatingSubs ? "Generating Cues..." : "Generate Cues from Script / Clips"}
                </button>

                {subStatusNotice && (
                  <p className="text-[10px] font-mono text-cyan-300">{subStatusNotice}</p>
                )}

                {project.subtitles.length > 0 && (
                  <>
                    <div className="flex items-center gap-1.5 pt-1">
                      <Languages className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                      <select
                        value={subTranslateLang}
                        onChange={(e) => setSubTranslateLang(e.target.value)}
                        className="flex-1 rounded border border-white/10 bg-black/40 px-2 py-1 text-[11px]"
                      >
                        <option value="English">English</option>
                        <option value="Hindi">Hindi</option>
                        <option value="Marathi">Marathi</option>
                        <option value="Hinglish">Hinglish</option>
                      </select>
                      <button
                        type="button"
                        disabled={translatingSubs}
                        onClick={handleTranslateEditorSubs}
                        className="px-2.5 py-1 rounded border border-violet-400/40 text-violet-200 text-[11px] hover:bg-violet-500/15 disabled:opacity-40"
                      >
                        {translatingSubs ? "..." : "Translate"}
                      </button>
                    </div>

                    {/* Subtitle Style Controls */}
                    <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
                      <select
                        value={project.subtitle_style?.font_name || "Nirmala UI"}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            subtitle_style: {
                              ...(p.subtitle_style || DEFAULT_PROJECT_STATE.subtitle_style!),
                              font_name: e.target.value as SubtitleFontName,
                            },
                          }))
                        }
                        className="rounded border border-white/10 bg-black/40 px-1.5 py-1"
                      >
                        <option value="Nirmala UI">Nirmala UI (Indic+Latin)</option>
                        <option value="Mangal">Mangal (Devanagari)</option>
                        <option value="Arial">Arial</option>
                        <option value="Segoe UI">Segoe UI</option>
                      </select>
                      <select
                        value={project.subtitle_style?.position || "bottom"}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            subtitle_style: {
                              ...(p.subtitle_style || DEFAULT_PROJECT_STATE.subtitle_style!),
                              position: e.target.value as SubtitlePosition,
                            },
                          }))
                        }
                        className="rounded border border-white/10 bg-black/40 px-1.5 py-1 capitalize"
                      >
                        <option value="bottom">Bottom</option>
                        <option value="middle">Middle</option>
                        <option value="top">Top</option>
                      </select>
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-400">Size</span>
                        <input
                          type="number"
                          min={12}
                          max={64}
                          value={project.subtitle_style?.font_size ?? 22}
                          onChange={(e) =>
                            commitProject((p) => ({
                              ...p,
                              subtitle_style: {
                                ...(p.subtitle_style || DEFAULT_PROJECT_STATE.subtitle_style!),
                                font_size: Math.min(64, Math.max(12, parseInt(e.target.value, 10) || 22)),
                              },
                            }))
                          }
                          className="w-14 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-400">Color</span>
                        <input
                          type="color"
                          value={project.subtitle_style?.primary_color || "#FFFFFF"}
                          onChange={(e) =>
                            commitProject((p) => ({
                              ...p,
                              subtitle_style: {
                                ...(p.subtitle_style || DEFAULT_PROJECT_STATE.subtitle_style!),
                                primary_color: e.target.value,
                              },
                            }))
                          }
                          className="h-6 w-8 rounded bg-transparent border border-white/15"
                        />
                      </div>
                    </div>

                    <div className="space-y-1 max-h-32 overflow-y-auto pt-1">
                      {project.subtitles.map((cue) => (
                        <div key={cue.id} className="flex items-center gap-1.5 text-[11px]">
                          <span className="font-mono text-slate-400 w-16 shrink-0">
                            {cue.start_sec.toFixed(1)}-{cue.end_sec.toFixed(1)}s
                          </span>
                          <input
                            type="text"
                            value={cue.text}
                            onChange={(e) =>
                              commitProject((p) => ({
                                ...p,
                                subtitles: p.subtitles.map((s) =>
                                  s.id === cue.id ? { ...s, text: e.target.value } : s
                                ),
                              }))
                            }
                            className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-0.5"
                          />
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Watermark Controls */}
              <div className="rounded-xl border border-white/10 p-3 space-y-2">
                <label className="flex items-center justify-between font-semibold cursor-pointer">
                  <span>Watermark Controls</span>
                  <input
                    type="checkbox"
                    checked={project.watermark.enabled}
                    onChange={(e) =>
                      commitProject((p) => ({
                        ...p,
                        watermark: { ...p.watermark, enabled: e.target.checked },
                      }))
                    }
                    className="accent-emerald-400"
                  />
                </label>

                {project.watermark.enabled && (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={project.watermark.mode}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            watermark: {
                              ...p.watermark,
                              mode: e.target.value as "text" | "image",
                            },
                          }))
                        }
                        className="rounded border border-white/10 bg-black/30 px-2 py-1"
                      >
                        <option value="text">Text Watermark</option>
                        <option value="image">Image Logo</option>
                      </select>
                      <select
                        value={project.watermark.position}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            watermark: {
                              ...p.watermark,
                              position: e.target.value as WatermarkPosition,
                            },
                          }))
                        }
                        className="rounded border border-white/10 bg-black/30 px-2 py-1"
                      >
                        <option value="bottom-right">Bottom Right</option>
                        <option value="bottom-left">Bottom Left</option>
                        <option value="top-right">Top Right</option>
                        <option value="top-left">Top Left</option>
                        <option value="center">Center</option>
                      </select>
                    </div>
                    {project.watermark.mode === "text" ? (
                      <input
                        type="text"
                        value={project.watermark.text}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            watermark: { ...p.watermark, text: e.target.value },
                          }))
                        }
                        className="w-full rounded border border-white/10 bg-black/30 px-2 py-1"
                      />
                    ) : (
                      <select
                        value={project.watermark.asset_id ?? ""}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            watermark: { ...p.watermark, asset_id: e.target.value || null },
                          }))
                        }
                        className="w-full rounded border border-white/10 bg-black/30 px-2 py-1"
                      >
                        <option value="">Select uploaded PNG/JPG logo...</option>
                        {assets
                          .filter((a) => a.media_kind === "image")
                          .map((img) => (
                            <option key={img.id} value={img.id}>
                              {img.filename}
                            </option>
                          ))}
                      </select>
                    )}
                    <div>
                      <label className="text-[10px] text-slate-400">
                        Opacity ({Math.round(project.watermark.opacity * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={project.watermark.opacity}
                        onChange={(e) =>
                          commitProject((p) => ({
                            ...p,
                            watermark: { ...p.watermark, opacity: Number(e.target.value) },
                          }))
                        }
                        className="w-full accent-cyan-400"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: EXPORT & RENDER ENGINE */}
          {rightTab === "export" && (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <label className="text-slate-400">Aspect Ratio</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(["16:9", "9:16", "1:1", "4:3"] as AspectRatioExport[]).map((ar) => (
                    <button
                      key={ar}
                      type="button"
                      onClick={() =>
                        commitProject((p) => ({
                          ...p,
                          export_settings: { ...p.export_settings, aspect_ratio: ar },
                        }))
                      }
                      className={`py-1.5 rounded-lg font-mono border ${
                        project.export_settings.aspect_ratio === ar
                          ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                          : "border-white/10"
                      }`}
                    >
                      {ar}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400">Resolution</label>
                  <select
                    aria-label="Export Resolution"
                    value={project.export_settings.resolution}
                    onChange={(e) =>
                      commitProject((p) => ({
                        ...p,
                        export_settings: {
                          ...p.export_settings,
                          resolution: e.target.value as ResolutionExport,
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono"
                  >
                    <option value="720p">720p</option>
                    <option value="1080p">1080p</option>
                    <option value="4K">4K</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-slate-400">Frame Rate</label>
                  <select
                    aria-label="Export Frame Rate"
                    value={project.export_settings.fps}
                    onChange={(e) =>
                      commitProject((p) => ({
                        ...p,
                        export_settings: {
                          ...p.export_settings,
                          fps: Number(e.target.value) as FpsExport,
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono"
                  >
                    <option value={24}>24 FPS</option>
                    <option value={30}>30 FPS</option>
                    <option value={60}>60 FPS</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-slate-400">Format</label>
                  <select
                    aria-label="Export Format"
                    value={project.export_settings.format}
                    onChange={(e) =>
                      commitProject((p) => ({
                        ...p,
                        export_settings: {
                          ...p.export_settings,
                          format: e.target.value as FormatExport,
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono uppercase"
                  >
                    <option value="mp4">MP4</option>
                    <option value="mov">MOV</option>
                    <option value="webm">WebM</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-300">Burn-in Subtitles</span>
                <input
                  type="checkbox"
                  checked={project.export_settings.include_subtitles}
                  onChange={(e) =>
                    commitProject((p) => ({
                      ...p,
                      export_settings: {
                        ...p.export_settings,
                        include_subtitles: e.target.checked,
                      },
                    }))
                  }
                  className="accent-emerald-400"
                />
              </label>

              <button
                type="button"
                disabled={project.clips.length === 0 || ["queued", "running"].includes(activeJob?.status ?? "")}
                onClick={handleStartRender}
                className="w-full rounded-xl py-2.5 font-semibold text-slate-950 bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-400 hover:brightness-110 disabled:opacity-40"
              >
                Start FFmpeg Render Job
              </button>

              {renderErr && (
                <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 p-2.5 text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{renderErr}</span>
                </div>
              )}

              {/* Live Render Job Progress Card */}
              {activeJob && (
                <div className="rounded-xl border border-white/15 bg-black/35 p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-cyan-300">
                      {activeJob.job_id}
                    </span>
                    <span className="font-mono uppercase text-[10px] px-2 py-0.5 rounded-full bg-white/10">
                      {activeJob.status}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-400 transition-all duration-300"
                      style={{ width: `${activeJob.progress_pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>{activeJob.current_stage}</span>
                    <span className="font-mono">{activeJob.progress_pct.toFixed(1)}%</span>
                  </div>

                  {activeJob.error && (
                    <pre className="text-[10px] text-rose-300 bg-rose-950/50 p-2 rounded overflow-x-auto">
                      {activeJob.error}
                    </pre>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {["queued", "running"].includes(activeJob.status) && (
                      <button
                        type="button"
                        onClick={() => handleCancelJob(activeJob.job_id)}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 border border-rose-400/40 text-rose-300"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Cancel
                      </button>
                    )}
                    {["failed", "cancelled", "completed"].includes(activeJob.status) && (
                      <button
                        type="button"
                        onClick={() => handleRetryJob(activeJob.job_id)}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 border border-white/15"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Retry
                      </button>
                    )}
                    {activeJob.status === "completed" && activeJob.output_url && (
                      <a
                        href={`${apiBase}${activeJob.output_url}`}
                        download
                        className="inline-flex items-center gap-1 rounded-lg px-3 py-1 bg-emerald-500 text-slate-950 font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" /> Download ({formatBytes(activeJob.output_size_bytes)})
                      </a>
                    )}
                  </div>
                </div>
              )}

              {renderJobs.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-white/10">
                  <div className="text-[11px] font-mono text-slate-400">Recent Render Jobs</div>
                  {renderJobs.slice(0, 4).map((job) => (
                    <div
                      key={job.job_id}
                      className="flex items-center justify-between text-[11px] rounded-lg bg-white/[0.03] px-2.5 py-1.5"
                    >
                      <span className="truncate flex items-center gap-1.5">
                        {job.status === "completed" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Film className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        {job.project_name} ({job.export_format.toUpperCase()})
                      </span>
                      {job.status === "completed" && job.output_url ? (
                        <a
                          href={`${apiBase}${job.output_url}`}
                          download
                          className="text-emerald-400 hover:underline font-mono"
                        >
                          Download
                        </a>
                      ) : (
                        <span className="font-mono text-slate-400">{job.status}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM PANEL: Multi-Track Interactive Timeline */}
      <section className="glass-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-2.5">
          <div className="flex items-center gap-2 text-xs">
            <Layers className="w-4 h-4 text-violet-400" />
            <span className="font-display font-semibold">Multi-Track Timeline</span>
            <span className="font-mono text-[11px] text-slate-400">
              Drag clips to reorder • Click ruler to scrub
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono">
            <ZoomIn className="w-3.5 h-3.5 text-cyan-400" />
            <span>{timelineZoom}%</span>
            <input
              type="range"
              min={50}
              max={250}
              value={timelineZoom}
              onChange={(e) => setTimelineZoom(Number(e.target.value))}
              className="w-24 accent-cyan-400"
            />
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div
            className="space-y-2 min-w-full"
            style={{ width: `${Math.max(760, Math.ceil((totalDurationSec + 2) * pxPerSec))}px` }}
          >
            {/* Interactive Time Ruler */}
            <div
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, e.clientX - rect.left - 110);
                setCurrentTimeSec(Math.min(totalDurationSec, x / pxPerSec));
              }}
              className="flex items-center h-6 rounded-lg bg-black/30 border border-white/10 cursor-pointer relative select-none"
            >
              <div className="w-[110px] shrink-0 px-2 text-[10px] font-mono text-slate-400 border-r border-white/10">
                TIMECODE
              </div>
              <div className="flex-1 relative h-full">
                {Array.from({ length: Math.max(5, Math.ceil(totalDurationSec) + 2) }).map((_, sec) => (
                  <span
                    key={sec}
                    className="absolute top-1 text-[9px] font-mono text-slate-500 border-l border-white/10 pl-1"
                    style={{ left: `${sec * pxPerSec}px` }}
                  >
                    {sec}s
                  </span>
                ))}
                {/* Playhead Needle */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 shadow-[0_0_8px_#10B981]"
                  style={{ left: `${currentTimeSec * pxPerSec}px` }}
                />
              </div>
            </div>

            {/* Track 1: Video Clips & Transitions */}
            <div className="flex items-stretch min-h-[68px] rounded-xl bg-black/25 border border-white/10">
              <div className="w-[110px] shrink-0 p-2 text-[11px] font-medium text-emerald-300 border-r border-white/10 flex flex-col justify-center">
                <span>Video Track</span>
                <span className="text-[10px] font-mono text-slate-400">{slots.length} clips</span>
              </div>
              <div className="flex-1 relative flex items-center gap-1 p-1.5">
                {slots.length === 0 ? (
                  <span className="text-xs text-slate-500 px-3">
                    Add video clips from the Media Library to begin editing...
                  </span>
                ) : (
                  slots.map((slot) => {
                    const asset = assetsById[slot.clip.asset_id];
                    const widthPx = Math.max(96, Math.round(slot.effectiveDuration * pxPerSec));
                    const isSelected = selectedClip?.id === slot.clip.id;
                    return (
                      <React.Fragment key={slot.clip.id}>
                        <div
                          draggable
                          data-clip-id={slot.clip.id}
                          onDragStart={(e) => {
                            e.dataTransfer.setData("text/plain", slot.clip.id);
                            e.dataTransfer.effectAllowed = "move";
                            setDraggedClipId(slot.clip.id);
                          }}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            const sourceId = e.dataTransfer.getData("text/plain") || draggedClipId;
                            if (sourceId) reorderClipsByDrag(sourceId, slot.clip.id);
                            setDraggedClipId(null);
                          }}
                          onClick={() => {
                            setSelectedClipId(slot.clip.id);
                            setRightTab("clip");
                            setCurrentTimeSec(slot.startSec);
                          }}
                          style={{ width: `${widthPx}px` }}
                          className={`shrink-0 h-14 rounded-xl border p-1.5 flex items-center gap-2 cursor-grab active:cursor-grabbing transition-all ${
                            isSelected
                              ? "border-emerald-400 bg-emerald-500/20 ring-1 ring-emerald-400/50"
                              : "border-white/15 bg-white/[0.04] hover:border-cyan-400/40"
                          }`}
                        >
                          {asset?.thumbnail_url && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={`${apiBase}${asset.thumbnail_url}`}
                              alt=""
                              className="w-10 h-10 rounded-lg object-cover shrink-0 pointer-events-none"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] font-semibold truncate">{slot.clip.label}</div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {slot.effectiveDuration.toFixed(1)}s • {slot.clip.speed}x
                            </div>
                          </div>
                        </div>

                        {slot.index < slots.length - 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedClipId(slot.clip.id);
                              setRightTab("clip");
                            }}
                            title="Edit transition"
                            className="shrink-0 rounded-lg px-2 py-1 text-[10px] font-mono border border-violet-400/40 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25"
                          >
                            {slot.clip.transition_after.type}
                          </button>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </div>
            </div>

            {/* Track 2: Audio (Music / Voice-over / SFX) */}
            <div className="flex items-center min-h-[42px] rounded-xl bg-black/25 border border-white/10">
              <div className="w-[110px] shrink-0 px-2 text-[11px] font-medium text-violet-300 border-r border-white/10">
                Audio Tracks
              </div>
              <div className="flex-1 relative h-9">
                {project.audio_tracks.map((tr) => {
                  const dur = Math.max(0.2, tr.trim_end_sec - tr.trim_start_sec);
                  return (
                    <div
                      key={tr.id}
                      onClick={() => setRightTab("audio")}
                      style={{
                        left: `${tr.start_offset_sec * pxPerSec}px`,
                        width: `${Math.max(70, dur * pxPerSec)}px`,
                      }}
                      className="absolute top-1 bottom-1 rounded-lg border border-violet-400/40 bg-violet-500/20 px-2 flex items-center text-[10px] font-mono text-violet-200 truncate cursor-pointer"
                    >
                      [{tr.track_type}] {tr.label}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Track 3: Text Overlays & Subtitles */}
            <div className="flex items-center min-h-[40px] rounded-xl bg-black/25 border border-white/10">
              <div className="w-[110px] shrink-0 px-2 text-[11px] font-medium text-cyan-300 border-r border-white/10">
                Text & Subs
              </div>
              <div className="flex-1 relative h-8">
                {project.text_overlays.map((ov) => (
                  <div
                    key={ov.id}
                    onClick={() => setRightTab("overlays")}
                    style={{
                      left: `${ov.start_sec * pxPerSec}px`,
                      width: `${Math.max(55, (ov.end_sec - ov.start_sec) * pxPerSec)}px`,
                    }}
                    className="absolute top-1 bottom-1 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-2 flex items-center text-[10px] text-cyan-200 truncate cursor-pointer"
                  >
                    T: {ov.text}
                  </div>
                ))}
                {project.subtitles.map((sub) => (
                  <div
                    key={sub.id}
                    onClick={() => setRightTab("overlays")}
                    style={{
                      left: `${sub.start_sec * pxPerSec}px`,
                      width: `${Math.max(45, (sub.end_sec - sub.start_sec) * pxPerSec)}px`,
                    }}
                    className="absolute top-1 bottom-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-1.5 flex items-center text-[10px] text-emerald-200 truncate cursor-pointer"
                  >
                    CC: {sub.text}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
