"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Box, Cpu, Film, FolderKanban, Image as ImageIcon, Plus, Users, Video } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";

export default function CreatorDashboardPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [counts, setCounts] = useState({ projects: 0, characters: 0, media: 0, jobs: 0 });

  useEffect(() => {
    Promise.all([
      fetch(`${apiBase}/api/v1/projects`).then((r) => (r.ok ? r.json() : [])),
      fetch(`${apiBase}/api/v1/characters`).then((r) => (r.ok ? r.json() : [])),
      fetch(`${apiBase}/api/v1/editor/media`).then((r) => (r.ok ? r.json() : [])),
      fetch(`${apiBase}/api/v1/editor/render`).then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([p, c, m, j]) => {
        setCounts({
          projects: Array.isArray(p) ? p.length : 0,
          characters: Array.isArray(c) ? c.length : 0,
          media: Array.isArray(m) ? m.length : 0,
          jobs: Array.isArray(j) ? j.length : 0,
        });
      })
      .catch(() => {});
  }, [apiBase]);

  const cards = [
    { label: "Saved Projects", value: counts.projects, href: "/projects", icon: FolderKanban, color: "text-violet-400" },
    { label: "Saved Characters", value: counts.characters, href: "/studio/characters", icon: Users, color: "text-blue-400" },
    { label: "Media Assets", value: counts.media, href: "/library", icon: Film, color: "text-violet-400" },
    { label: "Render Jobs", value: counts.jobs, href: "/queue", icon: Cpu, color: "text-blue-400" },
  ];

  const studios = [
    { label: "AI Image Studio", href: "/studio/image", icon: ImageIcon },
    { label: "AI Video Studio", href: "/studio/video", icon: Video },
    { label: "Merge Videos", href: "/studio/editor", icon: Film },
    { label: "3D Animation Studio", href: "/studio/3d", icon: Box },
  ];

  return (
    <StudioShell
      title="Creator Dashboard"
      subtitle="Overview of your projects, characters, assets & render queue"
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <Link key={c.label} href={c.href} className="glass-card rounded-2xl p-4 space-y-1 hover:border-violet-500/40 transition-colors">
                <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>{c.label}</span>
                  <Icon className={`w-4 h-4 ${c.color}`} />
                </div>
                <div className="font-display text-2xl font-bold">{c.value}</div>
              </Link>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {studios.map((s) => {
            const Icon = s.icon;
            return (
              <Link
                key={s.href}
                href={s.href}
                className="glass-card rounded-2xl p-4 flex items-center justify-between hover:border-blue-500/40 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white/[0.04] border border-[var(--border-subtle)] flex items-center justify-center">
                    <Icon className="w-4 h-4 text-violet-400" />
                  </div>
                  <span className="text-sm font-medium">{s.label}</span>
                </div>
                <Plus className="w-4 h-4 text-[var(--text-secondary)]" />
              </Link>
            );
          })}
        </div>
      </div>
    </StudioShell>
  );
}
