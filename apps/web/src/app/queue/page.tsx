"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Expand,
  Film,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Subtitles,
  Volume2,
  X,
  XCircle,
} from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import { formatBytes } from "@/lib/editor-types";

interface UnifiedQueueJob {
  job_id: string;
  source: "ai_generation" | "ffmpeg_render";
  job_type: string;
  primary_mode: string;
  title: string;
  provider: string;
  model_id: string;
  project_id?: string | null;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled" | "quota_exhausted" | "configuration_required";
  progress_pct: number | null;
  stage: string;
  error?: string | null;
  attempt: number;
  max_attempts: number;
  thumbnail_url?: string | null;
  output_asset_ids: string[];
  output_url?: string | null;
  output_size_bytes: number;
  created_at: string;
  updated_at: string;
}

interface ProviderQuotaSummary {
  id: string;
  provider: string;
  tier: string;
  configured: boolean;
  status: "ready" | "unconfigured" | "quota_exhausted";
  requests_today: number;
  units_estimated_today: number;
  usage_is_estimated: boolean;
  daily_limit_estimated?: number | null;
  remaining_quota_reliable?: string | null;
  cooldown_until?: string | null;
  cooldown_reason?: string | null;
  quota_label: string;
}

function statusPillClass(status: UnifiedQueueJob["status"]): string {
  switch (status) {
    case "completed":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-400/30";
    case "processing":
      return "bg-blue-500/15 text-blue-300 border-blue-400/30";
    case "queued":
      return "bg-violet-500/15 text-violet-300 border-violet-400/30";
    case "quota_exhausted":
      return "bg-amber-500/15 text-amber-300 border-amber-400/30";
    case "failed":
    case "configuration_required":
      return "bg-rose-500/15 text-rose-300 border-rose-400/30";
    case "cancelled":
    default:
      return "bg-white/5 text-slate-300 border-white/15";
  }
}

export default function RenderQueuePage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [jobs, setJobs] = useState<UnifiedQueueJob[]>([]);
  const [quotas, setQuotas] = useState<ProviderQuotaSummary[]>([]);
  const [filter, setFilter] = useState<"all" | "active" | "completed" | "failed">("all");
  const [previewJob, setPreviewJob] = useState<UnifiedQueueJob | null>(null);

  const loadQueue = useCallback(async () => {
    try {
      const [qRes, limRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/queue`),
        fetch(`${apiBase}/api/v1/quotas`),
      ]);
      if (qRes.ok) setJobs(await qRes.json());
      if (limRes.ok) setQuotas(await limRes.json());
    } catch {
      // ignore offline
    }
  }, [apiBase]);

  useEffect(() => {
    loadQueue();
    const timer = setInterval(loadQueue, 2000);
    return () => clearInterval(timer);
  }, [loadQueue]);

  const cancelJob = async (jobId: string) => {
    await fetch(`${apiBase}/api/v1/queue/${jobId}/cancel`, { method: "POST" });
    loadQueue();
  };

  const retryJob = async (jobId: string) => {
    await fetch(`${apiBase}/api/v1/queue/${jobId}/retry`, { method: "POST" });
    loadQueue();
  };

  const visibleJobs = jobs.filter((j) => {
    if (filter === "active") return j.status === "queued" || j.status === "processing";
    if (filter === "completed") return j.status === "completed";
    if (filter === "failed") {
      return j.status === "failed" || j.status === "quota_exhausted" || j.status === "cancelled";
    }
    return true;
  });

  return (
    <StudioShell
      title="Unified Generation Queue"
      subtitle="Persistent queue for AI Image, Video, FFmpeg multi-video merges & free API quota tracking"
    >
      <div className="space-y-6">
        {/* Free API Quota & Usage Strip */}
        {quotas.length > 0 && (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {quotas.map((q) => (
              <div
                key={q.id}
                className="glass-card rounded-2xl p-3.5 space-y-1.5 border border-[var(--border-subtle)]"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold truncate">{q.provider}</span>
                  <span
                    className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
                      q.status === "ready"
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                        : q.status === "quota_exhausted"
                        ? "bg-amber-500/15 text-amber-300 border-amber-400/30"
                        : "bg-white/5 text-slate-400 border-white/10"
                    }`}
                  >
                    {q.status.replace("_", " ")}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">{q.tier}</div>
                <div className="text-[11px] font-mono text-cyan-300">
                  Today: {q.requests_today} reqs
                  {q.daily_limit_estimated
                    ? ` (~${q.units_estimated_today}/${q.daily_limit_estimated} est. Neurons)`
                    : " (Estimated locally)"}
                </div>
                <div className="text-[10px] text-slate-400 truncate" title={q.quota_label}>
                  {q.remaining_quota_reliable
                    ? `Remaining: ${q.remaining_quota_reliable}`
                    : q.cooldown_until
                    ? `Cooldown until ${new Date(q.cooldown_until).toLocaleTimeString()}`
                    : "Remaining balance: verify in provider dashboard"}
                </div>
              </div>
            ))}
          </section>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "all", label: `All (${jobs.length})` },
                { id: "active", label: "Active" },
                { id: "completed", label: "Completed" },
                { id: "failed", label: "Failed / Quota / Cancelled" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  filter === tab.id
                    ? "border-violet-500 bg-violet-500/20 text-white"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadQueue}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs border border-[var(--border-subtle)] hover:border-cyan-400/50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh Queue
          </button>
        </div>

        {/* Queue List */}
        {visibleJobs.length === 0 ? (
          <div className="glass-card rounded-2xl p-10 text-center space-y-2">
            <Cpu className="w-8 h-8 text-blue-400 mx-auto" />
            <h2 className="font-display font-semibold text-base">Queue Idle (0 Jobs)</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Submit an AI Image generation or an FFmpeg Video Merge export to track persistent jobs here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {visibleJobs.map((job) => {
              const isActive = job.status === "queued" || job.status === "processing";
              const canRetry = ["failed", "cancelled", "quota_exhausted", "completed"].includes(
                job.status
              );
              const resolvedThumb = job.thumbnail_url ? `${apiBase}${job.thumbnail_url}` : null;
              const resolvedOutput = job.output_url ? `${apiBase}${job.output_url}` : null;

              return (
                <div key={job.job_id} className="glass-card rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {resolvedThumb ? (
                        <button
                          type="button"
                          onClick={() => job.status === "completed" && setPreviewJob(job)}
                          className="w-16 h-12 rounded-xl overflow-hidden border border-white/15 bg-black shrink-0"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={resolvedThumb}
                            alt={job.title}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-16 h-12 rounded-xl border border-white/10 bg-black/30 flex items-center justify-center shrink-0">
                          {job.source === "ffmpeg_render" || job.primary_mode === "video" ? (
                            <Film className="w-5 h-5 text-cyan-400" />
                          ) : job.primary_mode === "audio" ? (
                            <Volume2 className="w-5 h-5 text-blue-400" />
                          ) : job.primary_mode === "subtitle" ? (
                            <Subtitles className="w-5 h-5 text-emerald-400" />
                          ) : (
                            <ImageIcon className="w-5 h-5 text-violet-400" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                          <span className="text-white font-semibold">{job.job_type}</span>
                          <span className="text-cyan-300">{job.provider}</span>
                          <span className="text-slate-500">{job.job_id}</span>
                          <span
                            className={`uppercase text-[10px] px-2 py-0.5 rounded-full border ${statusPillClass(
                              job.status
                            )}`}
                          >
                            {job.status.replace("_", " ")}
                          </span>
                        </div>
                        <div className="text-xs truncate">{job.title}</div>
                        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
                          <Clock className="w-3 h-3" />
                          <span>{new Date(job.created_at).toLocaleString()}</span>
                          {job.attempt > 1 && <span>• Attempt {job.attempt}/{job.max_attempts}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => cancelJob(job.job_id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-rose-400/40 text-rose-300"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Cancel
                        </button>
                      )}
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => retryJob(job.job_id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Retry
                        </button>
                      )}
                      {job.status === "completed" && resolvedOutput && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPreviewJob(job)}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-[var(--border-subtle)] hover:border-cyan-400/50"
                          >
                            <Expand className="w-3.5 h-3.5" /> Preview
                          </button>
                          <a
                            href={resolvedOutput}
                            download
                            className="inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold bg-gradient-to-r from-violet-600 to-blue-600 text-white"
                          >
                            <Download className="w-3.5 h-3.5" /> Download
                            {job.output_size_bytes > 0 ? ` (${formatBytes(job.output_size_bytes)})` : ""}
                          </a>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Real Progress Only (FFmpeg exact % or Complete; Indeterminate when AI provider emits no % stream) */}
                  <div className="space-y-1">
                    <div className="studio-progress-track w-full">
                      {job.progress_pct !== null ? (
                        <div
                          className="studio-progress-fill"
                          style={{ width: `${job.progress_pct}%` }}
                        />
                      ) : job.status === "processing" ? (
                        <div className="studio-progress-indeterminate" />
                      ) : null}
                    </div>
                    <div className="flex justify-between text-[11px] font-mono text-[var(--text-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        {job.status === "processing" && <Loader2 className="w-3 h-3 animate-spin" />}
                        {job.status === "completed" && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
                        {job.status === "quota_exhausted" && (
                          <AlertTriangle className="w-3 h-3 text-amber-400" />
                        )}
                        {job.stage}
                      </span>
                      <span>
                        {job.progress_pct !== null
                          ? `${job.progress_pct.toFixed(1)}%`
                          : job.status === "processing"
                          ? "Awaiting provider output"
                          : ""}
                      </span>
                    </div>
                  </div>

                  {job.error && (
                    <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                      {job.error}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {previewJob && previewJob.output_url && (
        <div
          onClick={() => setPreviewJob(null)}
          className="studio-modal-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-modal-surface rounded-2xl max-w-3xl w-full p-4 space-y-3"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium truncate">{previewJob.title}</span>
              <button
                type="button"
                onClick={() => setPreviewJob(null)}
                className="p-1.5 rounded-lg border border-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center max-h-[70vh] p-2">
              {previewJob.primary_mode === "video" || previewJob.source === "ffmpeg_render" ? (
                <video
                  src={`${apiBase}${previewJob.output_url}`}
                  controls
                  autoPlay
                  className="max-h-[68vh] w-full"
                />
              ) : previewJob.primary_mode === "audio" ? (
                <audio
                  src={`${apiBase}${previewJob.output_url}`}
                  controls
                  autoPlay
                  className="w-full my-6"
                />
              ) : previewJob.primary_mode === "subtitle" ? (
                <div className="p-6 text-center space-y-3">
                  <Subtitles className="w-10 h-10 text-emerald-400 mx-auto" />
                  <p className="text-xs text-[var(--text-secondary)]">
                    Subtitle transcription completed ({previewJob.title}). Download SRT/VTT or open in Subtitles Studio.
                  </p>
                  <a
                    href={`${apiBase}${previewJob.output_url}`}
                    download
                    className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-emerald-600/25 border border-emerald-400/40 text-emerald-200"
                  >
                    <Download className="w-3.5 h-3.5" /> Download .SRT
                  </a>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`${apiBase}${previewJob.output_url}`}
                  alt={previewJob.title}
                  className="max-h-[68vh] object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </StudioShell>
  );
}
