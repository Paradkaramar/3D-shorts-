"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FolderKanban, Plus, Trash2 } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";

interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  folder: string;
  asset_ids: string[];
  created_at: string;
  updated_at: string;
}

export default function ProjectsPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("General");

  const loadProjects = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/projects`);
      if (res.ok) setProjects(await res.json());
    } catch {
      // ignore
    }
  }, [apiBase]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const res = await fetch(`${apiBase}/api/v1/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), folder }),
    });
    if (res.ok) {
      setName("");
      loadProjects();
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/projects/${id}`, { method: "DELETE" });
    if (res.ok) setProjects((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <StudioShell
      title="My Projects"
      subtitle="Saved projects, folders, and connected generated/merged assets"
    >
      <div className="space-y-6">
        <form onSubmit={handleCreate} className="glass-card rounded-2xl p-4 flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">New Project Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Cyberpunk Short Ep. 1"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            />
          </div>
          <div className="w-40">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Folder</label>
            <select
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            >
              <option value="General">General</option>
              <option value="3D Shorts">3D Shorts</option>
              <option value="AI Creations">AI Creations</option>
              <option value="Video Merges">Video Merges</option>
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-blue-600"
          >
            <Plus className="w-3.5 h-3.5" /> Create Project
          </button>
        </form>

        {projects.length === 0 ? (
          <div className="glass-card rounded-2xl p-10 text-center space-y-2">
            <FolderKanban className="w-8 h-8 text-violet-400 mx-auto" />
            <h2 className="font-display font-semibold text-base">No Projects Saved Yet</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Create a project above or save any generated output directly into a project.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((p) => (
              <div key={p.id} className="glass-card rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/15 text-violet-300">
                    {p.folder}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    className="p-1 text-rose-400 hover:bg-rose-500/10 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="font-display font-semibold text-sm">{p.name}</div>
                <p className="text-xs text-[var(--text-secondary)]">{p.description || "No description"}</p>
                <div className="text-[11px] font-mono text-blue-300 pt-1">
                  {p.asset_ids.length} linked assets
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </StudioShell>
  );
}
