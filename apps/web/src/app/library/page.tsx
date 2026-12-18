"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StudioShell } from "@/components/studio-shell";
import { CinematicGallery } from "@/components/cinematic-gallery";
import { type MediaAsset } from "@/lib/editor-types";

export default function AssetLibraryPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "image" | "video" | "audio">("all");

  const loadAssets = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/editor/media`);
      if (res.ok) setAssets(await res.json());
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets]);

  const handleDelete = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/editor/media/${id}`, { method: "DELETE" });
    if (res.ok) setAssets((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSaveToProject = async (asset: MediaAsset) => {
    const createRes = await fetch(`${apiBase}/api/v1/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: asset.filename.replace(/\.[^.]+$/, ""),
        description: `Saved from Asset Library`,
        folder: "Saved Creations",
      }),
    });
    if (createRes.ok) {
      const proj = await createRes.json();
      await fetch(`${apiBase}/api/v1/projects/${proj.id}/assets/${asset.id}`, { method: "POST" });
    }
  };

  const visible = filter === "all" ? assets : assets.filter((a) => a.media_kind === filter);

  return (
    <StudioShell
      title="Cinematic Asset Library"
      subtitle="Playable video previews, animated image cards, lightbox preview modal, download & project saving"
    >
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2">
          {(["all", "image", "video", "audio"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium capitalize border transition-colors ${
                filter === tab
                  ? "border-violet-500 bg-violet-500/20 text-white"
                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              {tab === "all" ? `All (${assets.length})` : `${tab}s`}
            </button>
          ))}
        </div>

        <CinematicGallery
          apiBase={apiBase}
          assets={visible}
          loading={loading}
          onDelete={handleDelete}
          onSaveToProject={handleSaveToProject}
          emptyMessage="Uploaded videos, exported merges, and AI-generated images/videos appear here with playable previews and download controls."
        />
      </div>
    </StudioShell>
  );
}
