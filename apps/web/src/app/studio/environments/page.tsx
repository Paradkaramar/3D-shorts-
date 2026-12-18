"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Box, Globe, Lock, Plus, Sun, Trash2, Unlock, Upload, Video, Wind } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";

interface EnvironmentRecord {
  id: string;
  name: string;
  mood: string;
  lighting: string;
  atmosphere: string;
  palette: string;
  prompt_suffix: string;
  preset_3d: string;
  reference_asset_id?: string | null;
  consistency_locked: boolean;
}

export default function EnvironmentStudioPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [environments, setEnvironments] = useState<EnvironmentRecord[]>([]);
  const [name, setName] = useState("");
  const [mood, setMood] = useState("");
  const [lighting, setLighting] = useState("Volumetric Rim Light");
  const [atmosphere, setAtmosphere] = useState("Subtle Mist");
  const [palette, setPalette] = useState("Deep Charcoal, Electric Violet, Cyan");
  const [promptSuffix, setPromptSuffix] = useState("");
  const [preset3d, setPreset3d] = useState("cyber_grid");
  const [refAssetId, setRefAssetId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadEnvironments = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/environments`);
      if (res.ok) setEnvironments(await res.json());
    } catch {
      // ignore
    }
  }, [apiBase]);

  useEffect(() => {
    loadEnvironments();
  }, [loadEnvironments]);

  const handleUploadRef = async (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append("files", file);
    form.append("source_type", "project");
    const res = await fetch(`${apiBase}/api/v1/editor/media/upload`, { method: "POST", body: form });
    if (res.ok) {
      const list = await res.json();
      if (list[0]?.id) setRefAssetId(list[0].id);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/environments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          mood: mood.trim() || "Cinematic Production Stage",
          lighting,
          atmosphere,
          palette,
          prompt_suffix: promptSuffix.trim() || `${name.trim()}, ${lighting}, ${atmosphere}, ${palette}`,
          preset_3d: preset3d,
          reference_asset_id: refAssetId,
          consistency_locked: true,
        }),
      });
      if (res.ok) {
        setName("");
        setMood("");
        setPromptSuffix("");
        setRefAssetId(null);
        loadEnvironments();
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleLock = async (env: EnvironmentRecord) => {
    const res = await fetch(`${apiBase}/api/v1/environments/${env.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consistency_locked: !env.consistency_locked }),
    });
    if (res.ok) loadEnvironments();
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/environments/${id}`, { method: "DELETE" });
    if (res.ok) setEnvironments((prev) => prev.filter((x) => x.id !== id));
  };

  return (
    <StudioShell
      title="Environment Memory"
      subtitle="Reusable world blueprints, lighting rigs, reference backdrops & 3D stage presets"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleCreate} className="lg:col-span-4 glass-card rounded-2xl p-5 space-y-3.5">
          <h2 className="font-display font-semibold text-sm flex items-center gap-2">
            <Plus className="w-4 h-4 text-cyan-400" />
            Save New Environment
          </h2>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Environment Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rooftop Observatory"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Mood / Aesthetic</label>
            <input
              type="text"
              value={mood}
              onChange={(e) => setMood(e.target.value)}
              placeholder="Midnight glass dome overlooking city lights"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Lighting</label>
              <input
                type="text"
                value={lighting}
                onChange={(e) => setLighting(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Atmosphere</label>
              <input
                type="text"
                value={atmosphere}
                onChange={(e) => setAtmosphere(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">3D Stage Mapping</label>
            <select
              value={preset3d}
              onChange={(e) => setPreset3d(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
            >
              <option value="cyber_grid">Cyber Grid Stage</option>
              <option value="foundry">Foundry Deck</option>
              <option value="obsidian">Obsidian Black</option>
              <option value="studio_clean">Clean Charcoal Stage</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Prompt Blueprint</label>
            <textarea
              rows={2}
              value={promptSuffix}
              onChange={(e) => setPromptSuffix(e.target.value)}
              placeholder="Optional prompt suffix injected into Image/Video generators..."
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 p-2.5 text-xs"
            />
          </div>

          <label className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white/[0.02] py-2 px-3 text-xs cursor-pointer hover:border-cyan-400/50">
            <Upload className="w-3.5 h-3.5 text-cyan-400" />
            <span>{refAssetId ? "Reference Backdrop Attached" : "Upload Reference Backdrop"}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleUploadRef(e.target.files?.[0])}
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-blue-600 hover:brightness-110"
          >
            {saving ? "Saving..." : "Save Environment ID"}
          </button>
        </form>

        <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4">
          {environments.map((env) => (
            <div key={env.id} className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                  {env.id}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleLock(env)}
                    className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border ${
                      env.consistency_locked
                        ? "border-violet-400/40 text-violet-300 bg-violet-500/10"
                        : "border-[var(--border-subtle)] text-slate-400"
                    }`}
                  >
                    {env.consistency_locked ? (
                      <><Lock className="w-3 h-3" /> Locked</>
                    ) : (
                      <><Unlock className="w-3 h-3" /> Unlocked</>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(env.id)}
                    className="p-1 text-rose-400 hover:bg-rose-500/10 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <Globe className="w-4 h-4 text-cyan-400" />
                  {env.name}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">{env.mood}</p>
              </div>

              {env.reference_asset_id && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`${apiBase}/api/v1/editor/media/${env.reference_asset_id}/file`}
                  alt={env.name}
                  className="w-full h-24 object-cover rounded-xl border border-[var(--border-subtle)]"
                />
              )}

              <div className="flex flex-wrap gap-3 text-[11px] font-mono text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1">
                  <Sun className="w-3.5 h-3.5 text-amber-300" /> {env.lighting}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Wind className="w-3.5 h-3.5 text-cyan-400" /> {env.atmosphere}
                </span>
              </div>

              <div className="flex gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <Link
                  href="/studio/3d"
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50"
                >
                  <Box className="w-3.5 h-3.5 text-violet-400" /> Open 3D Stage
                </Link>
                <Link
                  href="/studio/video"
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs border border-[var(--border-subtle)] hover:border-cyan-400/50"
                >
                  <Video className="w-3.5 h-3.5 text-cyan-400" /> Use in Video
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </StudioShell>
  );
}
