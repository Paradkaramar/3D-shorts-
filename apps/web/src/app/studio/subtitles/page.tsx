"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileAudio,
  Film,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Subtitles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import {
  type MediaAsset,
  type RenderJobStatus,
  type SubtitleCueSpec,
  type SubtitleFontName,
  type SubtitlePosition,
  type SubtitleStyleSpec,
} from "@/lib/editor-types";

interface SttEngine {
  id: string;
  name: string;
  provider: string;
  pricing_tier: string;
  configured: boolean;
  availability_status: string;
  configuration_hint: string;
}

interface SttJobRecord {
  id: string;
  primary_mode: string;
  sub_mode: string;
  model_id: string;
  provider: string;
  prompt: string;
  status: string;
  progress_pct: number | null;
  stage: string;
  error?: string | null;
  settings?: {
    source_asset_id?: string;
    source_filename?: string;
    source_media_kind?: string;
    source_language?: string;
    detected_language?: string;
    full_text?: string;
    cues?: SubtitleCueSpec[];
    subtitle_style?: SubtitleStyleSpec;
  };
  created_at: string;
}

const DEFAULT_SUB_STYLE: SubtitleStyleSpec = {
  font_name: "Nirmala UI",
  font_size: 24,
  primary_color: "#FFFFFF",
  outline_color: "#000000",
  position: "bottom",
};

export default function SubtitlesStudioPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  const [engines, setEngines] = useState<SttEngine[]>([]);
  const [sourceLangs, setSourceLangs] = useState<string[]>([
    "Auto Detect",
    "English",
    "Hindi",
    "Marathi",
    "Hinglish",
  ]);
  const [targetLangs, setTargetLangs] = useState<string[]>([
    "English",
    "Hindi",
    "Marathi",
    "Hinglish",
  ]);
  const [fonts, setFonts] = useState<SubtitleFontName[]>([
    "Nirmala UI",
    "Mangal",
    "Arial",
    "Segoe UI",
  ]);

  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [sttHistory, setSttHistory] = useState<SttJobRecord[]>([]);

  const [selectedAssetId, setSelectedAssetId] = useState<string>("");
  const [selectedEngineId, setSelectedEngineId] = useState<string>("groq-whisper-large-v3-turbo");
  const [sourceLanguage, setSourceLanguage] = useState<string>("Auto Detect");

  const [uploading, setUploading] = useState(false);
  const [activeSttJob, setActiveSttJob] = useState<SttJobRecord | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [sttError, setSttError] = useState<string | null>(null);

  // Editable cues & style
  const [cues, setCues] = useState<SubtitleCueSpec[]>([]);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [subStyle, setSubStyle] = useState<SubtitleStyleSpec>(DEFAULT_SUB_STYLE);
  const [savingCues, setSavingCues] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Translation
  const [translateTarget, setTranslateTarget] = useState<string>("Hindi");
  const [llmProvider, setLlmProvider] = useState<"auto" | "gemini" | "groq">("auto");
  const [translating, setTranslating] = useState(false);
  const [translateInfo, setTranslateInfo] = useState<string | null>(null);

  // FFmpeg Burn-in job
  const [burnVideoId, setBurnVideoId] = useState<string>("");
  const [burnJob, setBurnJob] = useState<RenderJobStatus | null>(null);
  const [burning, setBurning] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [eRes, mRes, gRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/subtitles/engines`),
        fetch(`${apiBase}/api/v1/editor/media`),
        fetch(`${apiBase}/api/v1/generations`),
      ]);
      if (eRes.ok) {
        const eData = await eRes.json();
        setEngines(eData.engines || []);
        if (Array.isArray(eData.supported_source_languages)) {
          setSourceLangs(eData.supported_source_languages);
        }
        if (Array.isArray(eData.supported_target_languages)) {
          setTargetLangs(eData.supported_target_languages);
        }
        if (Array.isArray(eData.available_fonts)) setFonts(eData.available_fonts);
      }
      if (mRes.ok) {
        const allMedia: MediaAsset[] = await mRes.json();
        const audioCapable = allMedia.filter(
          (a) => (a.media_kind === "audio" || a.media_kind === "video") && a.has_audio
        );
        setMediaAssets(audioCapable);
        const queryAssetId =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("assetId")
            : null;
        if (queryAssetId && audioCapable.some((a) => a.id === queryAssetId)) {
          setSelectedAssetId(queryAssetId);
        } else if (audioCapable[0]) {
          setSelectedAssetId((prev) => prev || audioCapable[0].id);
        }
        const firstVideo = allMedia.find((a) => a.media_kind === "video");
        if (firstVideo) {
          setBurnVideoId((prev) => prev || firstVideo.id);
        }
      }
      if (gRes.ok) {
        const gens: SttJobRecord[] = await gRes.json();
        setSttHistory(gens.filter((g) => g.primary_mode === "subtitle"));
      }
    } catch {
      // ignore transient error
    }
  }, [apiBase]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Poll active transcription job
  useEffect(() => {
    if (!activeSttJob || !["queued", "processing", "running"].includes(activeSttJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${apiBase}/api/v1/generations/${activeSttJob.id}`);
        if (!res.ok) return;
        const updated: SttJobRecord = await res.json();
        setActiveSttJob(updated);
        if (updated.status === "completed") {
          setCues(updated.settings?.cues || []);
          setDetectedLang(updated.settings?.detected_language || null);
          if (updated.settings?.subtitle_style) {
            setSubStyle(updated.settings.subtitle_style);
          }
          loadData();
        } else if (["failed", "cancelled", "quota_exhausted"].includes(updated.status)) {
          loadData();
        }
      } catch {
        // ignore transient poll errors
      }
    }, 650);
    return () => clearInterval(timer);
  }, [activeSttJob, apiBase, loadData]);

  // Poll FFmpeg burn-in job
  useEffect(() => {
    if (!burnJob || !["queued", "running"].includes(burnJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${apiBase}/api/v1/editor/render/${burnJob.job_id}`);
        if (!res.ok) return;
        const updated: RenderJobStatus = await res.json();
        setBurnJob(updated);
        if (["completed", "failed", "cancelled"].includes(updated.status)) {
          setBurning(false);
          loadData();
        }
      } catch {
        // ignore
      }
    }, 650);
    return () => clearInterval(timer);
  }, [burnJob, apiBase, loadData]);

  const selectedAsset = useMemo(
    () => mediaAssets.find((a) => a.id === selectedAssetId) ?? null,
    [mediaAssets, selectedAssetId]
  );

  const selectedEngine = useMemo(
    () => engines.find((e) => e.id === selectedEngineId) ?? engines[0] ?? null,
    [engines, selectedEngineId]
  );

  const handleUploadMedia = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setSttError(null);
    try {
      const form = new FormData();
      Array.from(files).forEach((f) => form.append("files", f));
      form.append("source_type", "upload");
      const res = await fetch(`${apiBase}/api/v1/editor/media/upload`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Upload failed" }));
        throw new Error(err.detail || "Upload failed");
      }
      const created: MediaAsset[] = await res.json();
      await loadData();
      if (created[0]) {
        setSelectedAssetId(created[0].id);
        if (created[0].media_kind === "video") {
          setBurnVideoId(created[0].id);
        }
      }
    } catch (err) {
      setSttError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleTranscribe = async () => {
    if (!selectedAssetId || !selectedEngine?.configured) return;
    setTranscribing(true);
    setSttError(null);
    setSaveNotice(null);
    setTranslateInfo(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/subtitles/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          asset_id: selectedAssetId,
          model_id: selectedEngine.id,
          source_language: sourceLanguage,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Transcription request failed" }));
        throw new Error(err.detail || "Transcription failed");
      }
      const job: SttJobRecord = await res.json();
      setActiveSttJob(job);
      if (job.status === "completed") {
        setCues(job.settings?.cues || []);
        setDetectedLang(job.settings?.detected_language || null);
      }
      loadData();
    } catch (err) {
      setSttError(err instanceof Error ? err.message : "Transcription failed");
    } finally {
      setTranscribing(false);
    }
  };

  const handleCancelStt = async () => {
    if (!activeSttJob) return;
    const res = await fetch(`${apiBase}/api/v1/generations/${activeSttJob.id}/cancel`, {
      method: "POST",
    });
    if (res.ok) {
      setActiveSttJob(await res.json());
      loadData();
    }
  };

  const handleTranslate = async () => {
    if (cues.length === 0) return;
    setTranslating(true);
    setSttError(null);
    setTranslateInfo(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/subtitles/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cues,
          target_language: translateTarget,
          llm_provider: llmProvider,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Translation failed" }));
        throw new Error(err.detail || "Translation failed");
      }
      const data = await res.json();
      setCues(data.cues);
      setTranslateInfo(`Translated to ${data.target_language} via ${data.provider_used}`);
    } catch (err) {
      setSttError(err instanceof Error ? err.message : "Translation failed");
    } finally {
      setTranslating(false);
    }
  };

  const handleSaveCuesToJob = async () => {
    if (!activeSttJob) return;
    setSavingCues(true);
    setSaveNotice(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/subtitles/jobs/${activeSttJob.id}/cues`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cues, subtitle_style: subStyle }),
      });
      if (res.ok) {
        const updated: SttJobRecord = await res.json();
        setActiveSttJob(updated);
        setSaveNotice("Saved cues & styling");
        loadData();
      }
    } finally {
      setSavingCues(false);
    }
  };

  const handleDownloadSubs = async (format: "srt" | "vtt" | "txt") => {
    if (cues.length === 0) return;
    const res = await fetch(`${apiBase}/api/v1/subtitles/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cues, format }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = format === "txt" ? "studio3d_transcript.txt" : `studio3d_subtitles.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleEmbedIntoVideo = async () => {
    if (!burnVideoId || cues.length === 0) return;
    setBurning(true);
    setSttError(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/subtitles/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_asset_id: burnVideoId,
          project_name: `Subtitled_${selectedAsset?.filename?.slice(0, 24) || "Video"}`,
          cues,
          subtitle_style: subStyle,
          resolution: "720p",
          fps: 30,
          format: "mp4",
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Subtitle burn-in failed" }));
        throw new Error(err.detail || "Subtitle burn-in failed");
      }
      setBurnJob(await res.json());
    } catch (err) {
      setSttError(err instanceof Error ? err.message : "Subtitle burn-in failed");
      setBurning(false);
    }
  };

  const loadPastJob = (job: SttJobRecord) => {
    setActiveSttJob(job);
    setCues(job.settings?.cues || []);
    setDetectedLang(job.settings?.detected_language || null);
    if (job.settings?.subtitle_style) setSubStyle(job.settings.subtitle_style);
    if (job.settings?.source_asset_id) setSelectedAssetId(job.settings.source_asset_id);
  };

  const isRunningStt =
    activeSttJob !== null && ["queued", "processing", "running"].includes(activeSttJob.status);

  const videoAssets = useMemo(
    () => mediaAssets.filter((a) => a.media_kind === "video"),
    [mediaAssets]
  );

  return (
    <StudioShell
      title="Subtitles & Speech-to-Text"
      subtitle="Free Groq Whisper Multilingual STT (Hindi, Marathi, English, Hinglish) • AI Translation • Styled FFmpeg Burn-in"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Source, Transcription Engine & Cue Editor */}
        <div className="lg:col-span-7 space-y-5">
          {/* Source Media & Engine Controls */}
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-sm flex items-center gap-2">
                <Subtitles className="w-4 h-4 text-cyan-400" />
                1. Audio / Video Source & STT Engine
              </h2>

              <label className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs border border-cyan-400/40 text-cyan-200 hover:bg-cyan-500/10 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {uploading ? "Uploading..." : "Upload Audio / Video"}
                <input
                  type="file"
                  accept="audio/*,video/*,.mp3,.wav,.mp4,.mov,.webm,.m4a"
                  className="hidden"
                  onChange={(e) => handleUploadMedia(e.target.files)}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Select Media With Audio Track
                </label>
                <select
                  value={selectedAssetId}
                  onChange={(e) => setSelectedAssetId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/40 px-3 py-2 text-xs"
                >
                  {mediaAssets.length === 0 && <option value="">Upload audio/video above</option>}
                  {mediaAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.media_kind.toUpperCase()}] {a.filename} ({a.duration_sec.toFixed(1)}s)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Source Speech Language
                </label>
                <select
                  value={sourceLanguage}
                  onChange={(e) => setSourceLanguage(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/40 px-3 py-2 text-xs"
                >
                  {sourceLangs.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Source Preview */}
            {selectedAsset && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-black/35 p-3">
                {selectedAsset.media_kind === "video" ? (
                  <video
                    src={`${apiBase}${selectedAsset.media_url}`}
                    controls
                    className="w-full max-h-48 rounded-lg bg-black"
                  />
                ) : (
                  <audio
                    src={`${apiBase}${selectedAsset.media_url}`}
                    controls
                    className="w-full"
                  />
                )}
              </div>
            )}

            {/* Engine Picker */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {engines.map((eng) => {
                const active = eng.id === selectedEngineId;
                return (
                  <button
                    key={eng.id}
                    type="button"
                    disabled={!eng.configured}
                    onClick={() => setSelectedEngineId(eng.id)}
                    title={eng.configuration_hint}
                    className={`text-left rounded-xl p-2.5 border transition-all space-y-1 ${
                      active
                        ? "border-violet-400/70 bg-violet-600/15"
                        : "border-[var(--border-subtle)] bg-black/25 hover:border-white/25"
                    } ${!eng.configured ? "opacity-45 cursor-not-allowed" : ""}`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">{eng.name}</div>
                    <div className="text-[10px] font-mono text-cyan-300">{eng.provider}</div>
                    <div className="text-[10px] text-[var(--text-secondary)] line-clamp-2">
                      {eng.configured ? "Ready (Free)" : eng.configuration_hint}
                    </div>
                  </button>
                );
              })}
            </div>

            {sttError && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {sttError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!selectedAssetId || !selectedEngine?.configured || isRunningStt || transcribing}
                onClick={handleTranscribe}
                className="studio-btn-primary flex-1 py-2.5 px-4 text-xs"
              >
                {isRunningStt || transcribing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {activeSttJob?.stage || "Transcribing..."}
                  </>
                ) : (
                  <>
                    <FileAudio className="w-4 h-4" />
                    Transcribe Audio / Video
                  </>
                )}
              </button>

              {isRunningStt && (
                <button
                  type="button"
                  onClick={handleCancelStt}
                  className="inline-flex items-center gap-1 rounded-xl px-3.5 py-2.5 text-xs border border-rose-400/40 text-rose-300"
                >
                  <XCircle className="w-3.5 h-3.5" /> Cancel
                </button>
              )}
            </div>

            {activeSttJob && (
              <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5 text-cyan-300">
                    {activeSttJob.status === "completed" ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    {activeSttJob.stage}
                  </span>
                  <span>
                    {detectedLang ? `Detected language: ${detectedLang}` : `Job ${activeSttJob.id}`}
                  </span>
                </div>
                {activeSttJob.error && (
                  <p className="text-xs text-rose-300">{activeSttJob.error}</p>
                )}
              </div>
            )}
          </div>

          {/* 2. Editable Timestamped Subtitles & Translation */}
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-sm">
                2. Timestamped Subtitle Editor ({cues.length} cues)
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCues((prev) => {
                      const lastEnd = prev[prev.length - 1]?.end_sec ?? 0;
                      return [
                        ...prev,
                        {
                          id: `sub-${Date.now()}`,
                          start_sec: Number(lastEnd.toFixed(2)),
                          end_sec: Number((lastEnd + 2.5).toFixed(2)),
                          text: "New subtitle cue",
                        },
                      ];
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-[var(--border-subtle)] hover:border-cyan-400/50"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Cue
                </button>
                {activeSttJob?.status === "completed" && (
                  <button
                    type="button"
                    disabled={savingCues}
                    onClick={handleSaveCuesToJob}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-violet-400/40 text-violet-200 hover:bg-violet-500/15"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingCues ? "Saving..." : "Save Edits"}
                  </button>
                )}
              </div>
            </div>

            {saveNotice && <p className="text-xs text-emerald-300">{saveNotice}</p>}

            {/* Translation Row */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3">
              <Languages className="w-4 h-4 text-violet-400 shrink-0" />
              <select
                value={translateTarget}
                onChange={(e) => setTranslateTarget(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-black/40 px-2.5 py-1.5 text-xs"
              >
                {targetLangs.map((lang) => (
                  <option key={lang} value={lang}>
                    Translate to {lang}
                  </option>
                ))}
              </select>
              <select
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value as "auto" | "gemini" | "groq")}
                className="rounded-lg border border-[var(--border-subtle)] bg-black/40 px-2.5 py-1.5 text-xs"
              >
                <option value="auto">LLM: Auto (Gemini/Groq)</option>
                <option value="gemini">Gemini Free</option>
                <option value="groq">Groq Free</option>
              </select>
              <button
                type="button"
                disabled={cues.length === 0 || translating}
                onClick={handleTranslate}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-violet-600/25 border border-violet-400/45 text-violet-100 hover:bg-violet-600/35 disabled:opacity-45"
              >
                {translating ? "Translating..." : "Translate Subtitles"}
              </button>
              {translateInfo && (
                <span className="text-[11px] font-mono text-emerald-300">{translateInfo}</span>
              )}
            </div>

            {cues.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-6 text-center">
                Transcribe an audio or video file above, or click &quot;Add Cue&quot; to write timed subtitles manually.
              </p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {cues.map((cue, idx) => (
                  <div
                    key={cue.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-black/30 p-2.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className="text-slate-400 w-7">#{idx + 1}</span>
                      <label className="flex items-center gap-1">
                        <span className="text-[var(--text-secondary)]">Start</span>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={cue.start_sec}
                          onChange={(e) => {
                            const val = Math.max(0, parseFloat(e.target.value) || 0);
                            setCues((prev) =>
                              prev.map((c) => (c.id === cue.id ? { ...c, start_sec: val } : c))
                            );
                          }}
                          className="w-16 rounded border border-[var(--border-subtle)] bg-black/40 px-1.5 py-0.5 text-cyan-300"
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        <span className="text-[var(--text-secondary)]">End</span>
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          value={cue.end_sec}
                          onChange={(e) => {
                            const val = Math.max(cue.start_sec + 0.2, parseFloat(e.target.value) || 0.2);
                            setCues((prev) =>
                              prev.map((c) => (c.id === cue.id ? { ...c, end_sec: val } : c))
                            );
                          }}
                          className="w-16 rounded border border-[var(--border-subtle)] bg-black/40 px-1.5 py-0.5 text-violet-300"
                        />
                      </label>
                      <button
                        type="button"
                        aria-label="Delete subtitle cue"
                        onClick={() => setCues((prev) => prev.filter((c) => c.id !== cue.id))}
                        className="ml-auto p-1 text-rose-400 hover:bg-rose-500/10 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={cue.text}
                      onChange={(e) =>
                        setCues((prev) =>
                          prev.map((c) => (c.id === cue.id ? { ...c, text: e.target.value } : c))
                        )
                      }
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-black/45 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Style, Export (.SRT/.VTT/.TXT), FFmpeg Video Burn-in & History */}
        <div className="lg:col-span-5 space-y-5">
          {/* Style & Preview */}
          <div className="glass-card rounded-2xl p-5 space-y-3.5">
            <h2 className="font-display font-semibold text-sm">
              3. Subtitle Appearance (Font, Color, Size, Position)
            </h2>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Font (Devanagari &amp; Latin)
                </label>
                <select
                  value={subStyle.font_name}
                  onChange={(e) =>
                    setSubStyle((s) => ({ ...s, font_name: e.target.value as SubtitleFontName }))
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-black/40 px-2.5 py-1.5 text-xs"
                >
                  {fonts.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-[var(--text-secondary)]">Font Size</span>
                  <span className="font-mono text-cyan-300">{subStyle.font_size}px</span>
                </div>
                <input
                  type="range"
                  min={14}
                  max={48}
                  value={subStyle.font_size}
                  onChange={(e) =>
                    setSubStyle((s) => ({ ...s, font_size: parseInt(e.target.value, 10) }))
                  }
                  className="w-full accent-violet-500 mt-1"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Text Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={subStyle.primary_color}
                    onChange={(e) => setSubStyle((s) => ({ ...s, primary_color: e.target.value }))}
                    className="h-8 w-10 rounded bg-transparent border border-[var(--border-subtle)]"
                  />
                  <span className="font-mono text-[11px]">{subStyle.primary_color}</span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Outline Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={subStyle.outline_color}
                    onChange={(e) => setSubStyle((s) => ({ ...s, outline_color: e.target.value }))}
                    className="h-8 w-10 rounded bg-transparent border border-[var(--border-subtle)]"
                  />
                  <span className="font-mono text-[11px]">{subStyle.outline_color}</span>
                </div>
              </div>
            </div>

            <div>
              <div className="text-[11px] text-[var(--text-secondary)] mb-1">Screen Position</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(["bottom", "middle", "top"] as SubtitlePosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => setSubStyle((s) => ({ ...s, position: pos }))}
                    className={`rounded-lg py-1.5 text-xs capitalize border ${
                      subStyle.position === pos
                        ? "bg-blue-600/25 border-blue-400/50 text-white"
                        : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
            </div>

            {/* Visual Style Preview */}
            <div
              className={`relative h-24 rounded-xl border border-white/10 bg-gradient-to-br from-slate-900 via-black to-slate-900 flex justify-center px-3 ${
                subStyle.position === "top"
                  ? "items-start pt-2.5"
                  : subStyle.position === "middle"
                  ? "items-center"
                  : "items-end pb-2.5"
              }`}
            >
              <span
                style={{
                  fontFamily: subStyle.font_name,
                  fontSize: `${Math.min(26, Math.max(12, Math.round(subStyle.font_size * 0.72)))}px`,
                  color: subStyle.primary_color,
                  textShadow: `0 0 4px ${subStyle.outline_color}, 1px 1px 2px ${subStyle.outline_color}`,
                }}
                className="font-semibold text-center leading-snug"
              >
                {cues[0]?.text || "नमस्ते Studio3D • Marathi मराठी Subtitle Preview"}
              </span>
            </div>
          </div>

          {/* 4. Downloads, FFmpeg Embed & Video Editor Sync */}
          <div className="glass-card rounded-2xl p-5 space-y-3.5">
            <h2 className="font-display font-semibold text-sm">
              4. Export Subtitles &amp; Burn Into Video
            </h2>

            <div className="grid grid-cols-3 gap-2">
              {(["srt", "vtt", "txt"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={cues.length === 0}
                  onClick={() => handleDownloadSubs(fmt)}
                  className="inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-mono uppercase border border-[var(--border-subtle)] hover:border-cyan-400/50 disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" /> .{fmt}
                </button>
              ))}
            </div>

            {activeSttJob?.status === "completed" && (
              <Link
                href={`/studio/editor?addSubtitlesJobId=${activeSttJob.id}`}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold border border-violet-400/45 bg-violet-600/15 text-violet-100 hover:bg-violet-600/25"
              >
                <Film className="w-3.5 h-3.5" /> Open Subtitles in Video Merge Editor
              </Link>
            )}

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
              <label className="block text-[11px] text-[var(--text-secondary)]">
                Embed Styled Subtitles Into Video (FFmpeg MP4 Export)
              </label>
              <select
                value={burnVideoId}
                onChange={(e) => setBurnVideoId(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/40 px-3 py-2 text-xs"
              >
                {videoAssets.length === 0 && <option value="">Upload a video to embed subtitles</option>}
                {videoAssets.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.filename} ({v.width}x{v.height})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!burnVideoId || cues.length === 0 || burning}
                onClick={handleEmbedIntoVideo}
                className="studio-btn-primary w-full py-2.5 text-xs"
              >
                {burning ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {burnJob?.current_stage || "Burning subtitles..."}
                  </>
                ) : (
                  <>
                    <Film className="w-3.5 h-3.5" />
                    Render Playable Video With Embedded Subtitles
                  </>
                )}
              </button>

              {burnJob && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-black/35 p-3 space-y-2">
                  <div className="flex justify-between text-[11px] font-mono">
                    <span className="text-cyan-300">{burnJob.current_stage}</span>
                    <span>{burnJob.progress_pct.toFixed(0)}%</span>
                  </div>
                  {burnJob.error && <p className="text-xs text-rose-300">{burnJob.error}</p>}
                  {burnJob.status === "completed" && burnJob.output_url && (
                    <>
                      <video
                        controls
                        src={`${apiBase}${burnJob.output_url}`}
                        className="w-full max-h-48 rounded-lg bg-black"
                      />
                      <a
                        href={`${apiBase}/api/v1/editor/render/${burnJob.job_id}/download`}
                        download
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold bg-emerald-600/25 border border-emerald-400/45 text-emerald-200"
                      >
                        <Download className="w-3.5 h-3.5" /> Download Subtitled MP4
                      </a>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Recent STT Jobs */}
          <div className="glass-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-semibold text-sm">Recent Transcriptions</h2>
              <button
                type="button"
                onClick={loadData}
                className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>
            {sttHistory.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] text-center py-3">
                No transcription jobs yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {sttHistory.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => loadPastJob(item)}
                    className="w-full text-left rounded-xl border border-[var(--border-subtle)] bg-black/25 hover:border-cyan-400/40 p-2.5 space-y-1"
                  >
                    <div className="flex justify-between text-[10px] font-mono">
                      <span className="text-violet-300">{item.provider}</span>
                      <span className="text-[var(--text-secondary)]">{item.status}</span>
                    </div>
                    <div className="text-xs truncate">{item.prompt}</div>
                    {item.settings?.detected_language && (
                      <div className="text-[10px] font-mono text-cyan-300">
                        Lang: {item.settings.detected_language} •{" "}
                        {item.settings.cues?.length ?? 0} cues
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </StudioShell>
  );
}
