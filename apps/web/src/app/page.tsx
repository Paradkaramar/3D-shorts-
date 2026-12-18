"use client";

import React, { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, FolderKanban } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import { UnifiedWorkspace } from "@/components/unified-workspace";
import { FeatureArtworkStrip } from "@/components/feature-artwork-strip";
import { CinematicGallery } from "@/components/cinematic-gallery";
import { type MediaAsset } from "@/lib/editor-types";

const HeroAmbient3D = dynamic(
  () => import("@/components/hero-ambient-3d").then((m) => m.HeroAmbient3D),
  { ssr: false }
);

interface ProjectItem {
  id: string;
  name: string;
  description: string;
  folder: string;
  asset_ids: string[];
  updated_at: string;
}

export default function HomeWorkspacePage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [recentMedia, setRecentMedia] = useState<MediaAsset[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadRecent = useCallback(async () => {
    try {
      const [mRes, pRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/editor/media`),
        fetch(`${apiBase}/api/v1/projects`),
      ]);
      if (mRes.ok) setRecentMedia(await mRes.json());
      if (pRes.ok) setProjects(await pRes.json());
    } catch {
      // backend offline
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    loadRecent();
  }, [loadRecent]);

  const handleDeleteAsset = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/editor/media/${id}`, { method: "DELETE" });
    if (res.ok) setRecentMedia((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSaveAssetToProject = async (asset: MediaAsset) => {
    const createRes = await fetch(`${apiBase}/api/v1/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: asset.filename.replace(/\.[^.]+$/, ""),
        description: `Saved from ${asset.source_type}`,
        folder: "Saved Creations",
      }),
    });
    if (createRes.ok) {
      const proj = await createRes.json();
      await fetch(`${apiBase}/api/v1/projects/${proj.id}/assets/${asset.id}`, { method: "POST" });
      loadRecent();
    }
  };

  return (
    <StudioShell
      title="Studio3D AI"
      subtitle="Create images, videos, multi-clip merges & 3D animations"
    >
      <HeroAmbient3D />

      <div className="relative z-10 max-w-5xl mx-auto space-y-10 py-4">
        {/* Centered Creation-First Hero + Soft Lighting Behind Prompt */}
        <section className="relative space-y-6">
          <div className="pointer-events-none absolute -inset-x-8 top-10 h-64 rounded-full bg-gradient-to-r from-violet-600/18 via-blue-600/14 to-cyan-500/18 blur-3xl -z-10" />

          <div className="text-center space-y-2">
            <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-tight">
              Your imagination starts here.
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              Generate images and videos, craft voiceovers &amp; subtitles, merge clips, or animate in real-time 3D.
            </p>
          </div>

          <UnifiedWorkspace
            initialCreationTab="prompt-to-image"
            showQuickModeLinks
            onGenerationCreated={loadRecent}
          />
        </section>

        {/* Custom Original Artwork Studio Launchers */}
        <FeatureArtworkStrip />

        {/* Saved Projects + Cinematic Creations Gallery */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-semibold text-base">Recent Creations & Projects</h3>
            <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
              <Link href="/library" className="hover:text-white inline-flex items-center gap-1">
                Asset Library <ArrowRight className="w-3 h-3" />
              </Link>
              <Link href="/projects" className="hover:text-white inline-flex items-center gap-1">
                All Projects <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          </div>

          {projects.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {projects.slice(0, 3).map((proj) => (
                <Link
                  key={proj.id}
                  href="/projects"
                  className="glass-card studio-card-hover rounded-2xl p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs text-violet-300">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <FolderKanban className="w-4 h-4" /> Project
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                      {proj.asset_ids.length} assets
                    </span>
                  </div>
                  <div className="font-display font-semibold text-sm truncate">{proj.name}</div>
                  <p className="text-xs text-[var(--text-secondary)] truncate">
                    {proj.description || proj.folder}
                  </p>
                </Link>
              ))}
            </div>
          )}

          <CinematicGallery
            apiBase={apiBase}
            assets={recentMedia.slice(0, 9)}
            loading={loading}
            onDelete={handleDeleteAsset}
            onSaveToProject={handleSaveAssetToProject}
            emptyMessage="No creations or uploaded videos yet. Start typing a prompt above, upload clips in Merge Videos, or open 3D Animation."
          />
        </section>
      </div>
    </StudioShell>
  );
}
