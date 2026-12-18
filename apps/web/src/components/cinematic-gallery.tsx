"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Download,
  Expand,
  Film,
  FolderPlus,
  Image as ImageIcon,
  Music,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { formatBytes, type MediaAsset } from "@/lib/editor-types";

interface CinematicGalleryProps {
  apiBase: string;
  assets: MediaAsset[];
  loading?: boolean;
  onDelete?: (assetId: string) => void;
  onSaveToProject?: (asset: MediaAsset) => void;
  emptyMessage?: string;
}

export function CinematicGallery({
  apiBase,
  assets,
  loading = false,
  onDelete,
  onSaveToProject,
  emptyMessage = "No generated or uploaded media yet.",
}: CinematicGalleryProps) {
  const [modalAsset, setModalAsset] = useState<MediaAsset | null>(null);
  const [hoveredVideoId, setHoveredVideoId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalAsset(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="glass-card rounded-2xl overflow-hidden">
            <div className="h-44 studio-skeleton" />
            <div className="p-3.5 space-y-2">
              <div className="h-3.5 w-2/3 rounded studio-skeleton" />
              <div className="h-2.5 w-1/2 rounded studio-skeleton" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (assets.length === 0) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center text-xs text-[var(--text-secondary)]">
        {emptyMessage}
      </div>
    );
  }

  const triggerSave = (asset: MediaAsset) => {
    onSaveToProject?.(asset);
    setSavedId(asset.id);
    setTimeout(() => setSavedId(null), 2200);
  };

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {assets.map((asset) => {
          const isVideo = asset.media_kind === "video";
          const isImage = asset.media_kind === "image";
          const hovered = hoveredVideoId === asset.id;

          return (
            <div
              key={asset.id}
              onMouseEnter={() => isVideo && setHoveredVideoId(asset.id)}
              onMouseLeave={() => isVideo && setHoveredVideoId(null)}
              className="group glass-card studio-card-hover rounded-2xl overflow-hidden flex flex-col justify-between"
            >
              {/* Thumbnail / Live Hover Video Preview */}
              <div
                onClick={() => setModalAsset(asset)}
                className="relative h-48 bg-black overflow-hidden cursor-pointer flex items-center justify-center"
              >
                {isVideo && hovered ? (
                  <video
                    src={`${apiBase}${asset.media_url}`}
                    muted
                    loop
                    autoPlay
                    playsInline
                    className="w-full h-full object-cover"
                  />
                ) : asset.thumbnail_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`${apiBase}${asset.thumbnail_url}`}
                    alt={asset.filename}
                    loading="lazy"
                    className={`w-full h-full object-cover transition-transform duration-500 ${
                      isImage ? "group-hover:scale-105" : "group-hover:scale-[1.03]"
                    }`}
                  />
                ) : (
                  <Music className="w-8 h-8 text-violet-400" />
                )}

                {/* Subtle Gradient Scrim */}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25 opacity-75 group-hover:opacity-95 transition-opacity" />

                {/* Top Left Type Pill */}
                <span className="absolute top-2.5 left-2.5 rounded-md bg-black/70 backdrop-blur-md px-2 py-0.5 text-[10px] font-mono uppercase text-slate-200 border border-white/10 inline-flex items-center gap-1">
                  {isImage ? (
                    <ImageIcon className="w-3 h-3 text-violet-400" />
                  ) : isVideo ? (
                    <Film className="w-3 h-3 text-cyan-400" />
                  ) : (
                    <Music className="w-3 h-3 text-blue-400" />
                  )}
                  {asset.format}
                </span>

                {/* Video Center Play Indicator */}
                {isVideo && !hovered && (
                  <span className="w-10 h-10 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center text-white group-hover:scale-110 transition-transform">
                    <Play className="w-4 h-4 ml-0.5" />
                  </span>
                )}

                {/* Hover Quick Controls */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <button
                    type="button"
                    onClick={() => setModalAsset(asset)}
                    title="Open Preview"
                    className="p-1.5 rounded-lg bg-black/75 backdrop-blur-md border border-white/15 text-white hover:border-cyan-400/60"
                  >
                    <Expand className="w-3.5 h-3.5" />
                  </button>
                  <a
                    href={`${apiBase}${asset.media_url}`}
                    download
                    title="Download"
                    className="p-1.5 rounded-lg bg-black/75 backdrop-blur-md border border-white/15 text-white hover:border-blue-400/60"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                  {onSaveToProject && (
                    <button
                      type="button"
                      onClick={() => triggerSave(asset)}
                      title="Save to Project"
                      className="p-1.5 rounded-lg bg-black/75 backdrop-blur-md border border-white/15 text-white hover:border-violet-400/60"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Metadata Footer */}
              <div className="p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{asset.filename}</div>
                  <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                    {asset.width > 0 ? `${asset.width}x${asset.height} • ` : ""}
                    {asset.duration_sec > 0 ? `${asset.duration_sec.toFixed(1)}s • ` : ""}
                    {formatBytes(asset.file_size_bytes)}
                    {savedId === asset.id && (
                      <span className="ml-2 text-cyan-400">Saved!</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {isVideo && (
                    <Link
                      href={`/studio/editor?addAssetId=${asset.id}`}
                      title="Open in Merge Studio"
                      className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] text-[10px] font-medium hover:border-cyan-400/50 text-cyan-300"
                    >
                      Merge
                    </Link>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(asset.id)}
                      title="Delete"
                      className="p-1.5 rounded-lg border border-[var(--border-subtle)] text-rose-400 hover:border-rose-400/50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Preview Modal */}
      {modalAsset && (
        <div
          onClick={() => setModalAsset(null)}
          className="studio-modal-backdrop fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-modal-surface rounded-2xl max-w-4xl w-full overflow-hidden flex flex-col max-h-[90vh]"
          >
              <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <div className="font-display font-semibold text-sm truncate">
                    {modalAsset.filename}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    {modalAsset.width > 0 ? `${modalAsset.width}x${modalAsset.height} • ` : ""}
                    {modalAsset.duration_sec > 0 ? `${modalAsset.duration_sec.toFixed(1)}s • ` : ""}
                    {formatBytes(modalAsset.file_size_bytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalAsset(null)}
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-white/30"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-black flex items-center justify-center max-h-[65vh]">
                {modalAsset.media_kind === "video" ? (
                  <video
                    src={`${apiBase}${modalAsset.media_url}`}
                    controls
                    autoPlay
                    className="max-h-[65vh] w-full object-contain"
                  />
                ) : modalAsset.media_kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`${apiBase}${modalAsset.media_url}`}
                    alt={modalAsset.filename}
                    className="max-h-[65vh] w-auto object-contain"
                  />
                ) : (
                  <div className="p-12 w-full max-w-md">
                    <audio src={`${apiBase}${modalAsset.media_url}`} controls className="w-full" />
                  </div>
                )}
              </div>

              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <a
                    href={`${apiBase}${modalAsset.media_url}`}
                    download
                    className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold bg-gradient-to-r from-violet-600 to-blue-600 text-white"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </a>
                  {onSaveToProject && (
                    <button
                      type="button"
                      onClick={() => triggerSave(modalAsset)}
                      className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-violet-400" /> Save to Project
                    </button>
                  )}
                  {modalAsset.media_kind === "video" && (
                    <Link
                      href={`/studio/editor?addAssetId=${modalAsset.id}`}
                      className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs border border-cyan-400/40 text-cyan-300"
                    >
                      <Film className="w-3.5 h-3.5" /> Open in Merge Studio
                    </Link>
                  )}
                </div>

                {onDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      onDelete(modalAsset.id);
                      setModalAsset(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-rose-400 border border-rose-400/30 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
    </>
  );
}
