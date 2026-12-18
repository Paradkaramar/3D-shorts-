"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Download,
  Expand,
  FolderPlus,
  History,
  Image as ImageIcon,
  RefreshCw,
  Subtitles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import { type MediaAsset } from "@/lib/editor-types";

interface GenHistoryItem {
  id: string;
  primary_mode: string;
  sub_mode: string;
  model_id: string;
  provider: string;
  prompt: string;
  aspect_ratio: string;
  resolution: string;
  status: string;
  progress_pct: number | null;
  stage: string;
  error?: string | null;
  output_asset_ids: string[];
  created_at: string;
}

export default function GenerationHistoryPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [items, setItems] = useState<GenHistoryItem[]>([]);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [previewItem, setPreviewItem] = useState<{ gen: GenHistoryItem; asset: MediaAsset } | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const [gRes, mRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/generations`),
        fetch(`${apiBase}/api/v1/editor/media`),
      ]);
      if (gRes.ok) setItems(await gRes.json());
      if (mRes.ok) setAssets(await mRes.json());
    } catch {
      // ignore
    }
  }, [apiBase]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const assetsById = useMemo(() => {
    const map: Record<string, MediaAsset> = {};
    for (const a of assets) map[a.id] = a;
    return map;
  }, [assets]);

  const handleRegenerate = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/generations/${id}/regenerate`, { method: "POST" });
    if (res.ok) loadHistory();
  };

  const handleSaveToProject = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/generations/${id}/save-to-project`, {
      method: "POST",
    });
    if (res.ok) {
      const proj = await res.json();
      setSavedNotice(`Saved generation ${id} to project "${proj.name}"`);
      setTimeout(() => setSavedNotice(null), 3000);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/generations/${id}`, { method: "DELETE" });
    if (res.ok) setItems((prev) => prev.filter((x) => x.id !== id));
  };

  return (
    <StudioShell
      title="Generation History"
      subtitle="Recorded generation runs, output thumbnails, preview modal, download, regenerate & project saving"
    >
      {savedNotice && (
        <div className="mb-4 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
          {savedNotice}
        </div>
      )}

      {items.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center space-y-2">
          <History className="w-8 h-8 text-violet-400 mx-auto" />
          <h2 className="font-display font-semibold text-base">No Generation Runs Recorded</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Every submitted image or video generation run appears here with its thumbnail, parameters, and actions.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const firstAid = item.output_asset_ids?.[0];
            const firstAsset = firstAid ? assetsById[firstAid] : undefined;
            const mediaUrl = firstAid ? `${apiBase}/api/v1/editor/media/${firstAid}/file` : null;
            const thumbUrl = firstAsset?.thumbnail_url
              ? `${apiBase}${firstAsset.thumbnail_url}`
              : item.primary_mode === "image" && mediaUrl
              ? mediaUrl
              : null;

            return (
              <div
                key={item.id}
                className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  {thumbUrl && firstAsset ? (
                    <button
                      type="button"
                      onClick={() => setPreviewItem({ gen: item, asset: firstAsset })}
                      className="relative w-20 h-14 rounded-xl overflow-hidden border border-white/15 bg-black shrink-0 group"
                      title="Preview output"
                    >
                      {firstAsset.media_kind === "video" ? (
                        <video
                          src={`${apiBase}${firstAsset.media_url}`}
                          muted
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrl}
                          alt={item.prompt}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      )}
                      <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Expand className="w-4 h-4 text-white" />
                      </span>
                    </button>
                  ) : item.primary_mode === "audio" ? (
                    <div className="w-20 h-14 rounded-xl border border-blue-400/25 bg-blue-500/10 flex items-center justify-center shrink-0">
                      <Volume2 className="w-5 h-5 text-blue-300" />
                    </div>
                  ) : item.primary_mode === "subtitle" ? (
                    <div className="w-20 h-14 rounded-xl border border-emerald-400/25 bg-emerald-500/10 flex items-center justify-center shrink-0">
                      <Subtitles className="w-5 h-5 text-emerald-300" />
                    </div>
                  ) : (
                    <div className="w-20 h-14 rounded-xl border border-white/10 bg-black/30 flex items-center justify-center shrink-0">
                      <ImageIcon className="w-5 h-5 text-slate-500" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className="text-violet-300">{item.provider || item.model_id}</span>
                      <span>•</span>
                      <span>{item.sub_mode}</span>
                      <span>•</span>
                      <span>
                        {item.aspect_ratio} {item.resolution}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded ${
                          item.status === "completed"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : item.status === "quota_exhausted"
                            ? "bg-amber-500/15 text-amber-300"
                            : item.status === "failed"
                            ? "bg-rose-500/15 text-rose-300"
                            : "bg-white/5 text-blue-300"
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <p className="text-xs truncate">{item.prompt}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {firstAsset && (
                    <button
                      type="button"
                      onClick={() => setPreviewItem({ gen: item, asset: firstAsset })}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] hover:border-cyan-400/50"
                    >
                      <Expand className="w-3.5 h-3.5" /> Preview
                    </button>
                  )}
                  {mediaUrl && item.status === "completed" && (
                    <a
                      href={mediaUrl}
                      download
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] text-blue-300 hover:border-blue-400/50"
                    >
                      <Download className="w-3.5 h-3.5" /> Download
                    </a>
                  )}
                  {item.primary_mode === "subtitle" && item.status === "completed" && (
                    <a
                      href={`${apiBase}/api/v1/subtitles/jobs/${item.id}/download?format=srt`}
                      download
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs border border-emerald-400/40 text-emerald-300"
                    >
                      <Download className="w-3.5 h-3.5" /> .SRT
                    </a>
                  )}
                  {item.status === "completed" && (
                    <button
                      type="button"
                      onClick={() => handleSaveToProject(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs bg-violet-600/20 text-violet-200 border border-violet-400/35 hover:bg-violet-600/30"
                    >
                      <FolderPlus className="w-3.5 h-3.5" /> Save to Project
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRegenerate(item.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Regenerate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    aria-label="Delete generation"
                    className="p-1.5 rounded-lg border border-[var(--border-subtle)] text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Output Preview Modal */}
      {previewItem && (
        <div
          onClick={() => setPreviewItem(null)}
          className="studio-modal-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-modal-surface rounded-2xl max-w-3xl w-full p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="truncate font-medium">{previewItem.gen.prompt}</div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1.5 rounded-lg border border-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center max-h-[70vh] p-2">
              {previewItem.asset.media_kind === "video" ? (
                <video
                  src={`${apiBase}${previewItem.asset.media_url}`}
                  controls
                  autoPlay
                  className="max-h-[68vh] w-full"
                />
              ) : previewItem.asset.media_kind === "audio" ? (
                <audio
                  src={`${apiBase}${previewItem.asset.media_url}`}
                  controls
                  autoPlay
                  className="w-full my-6"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`${apiBase}${previewItem.asset.media_url}`}
                  alt={previewItem.gen.prompt}
                  className="max-h-[68vh] object-contain"
                />
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <a
                href={`${apiBase}${previewItem.asset.media_url}`}
                download
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-gradient-to-r from-violet-600 to-blue-600 text-white"
              >
                <Download className="w-3.5 h-3.5" /> Download Output
              </a>
            </div>
          </div>
        </div>
      )}
    </StudioShell>
  );
}
