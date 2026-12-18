"use client";

import React, { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Box,
  Lock,
  Mic,
  Plus,
  Smile,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Volume2,
} from "lucide-react";
import { StudioShell } from "@/components/studio-shell";

const CharacterPreview3D = dynamic(
  () => import("@/components/character-preview-3d").then((m) => m.CharacterPreview3D),
  { ssr: false }
);

interface CharacterRecord {
  id: string;
  name: string;
  appearance: string;
  outfit: string;
  voice_language: string;
  voice_profile: string;
  voice_id?: string;
  voice_speed?: number;
  voice_pitch_st?: number;
  voice_clip_ids?: string[];
  model_3d_preset: string;
  glb_asset_id?: string | null;
  reference_asset_ids: string[];
  expressions: string[];
  animations: string[];
  consistency_locked: boolean;
  version: number;
}

export default function CharacterStudioPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const [characters, setCharacters] = useState<CharacterRecord[]>([]);
  const [name, setName] = useState("");
  const [appearance, setAppearance] = useState("");
  const [outfit, setOutfit] = useState("");
  const [voiceLang, setVoiceLang] = useState("English");
  const [voiceId, setVoiceId] = useState("piper-en-ljspeech");
  const [voiceProfile, setVoiceProfile] = useState("Piper LJSpeech (Warm Female)");
  const [modelPreset, setModelPreset] = useState("stylized-hero");
  const [refAssetIds, setRefAssetIds] = useState<string[]>([]);
  const [glbAssetId, setGlbAssetId] = useState<string | null>(null);
  const [glbName, setGlbName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [versionsFor, setVersionsFor] = useState<{ charName: string; items: { id: string; version: number; created_at: string; snapshot: { outfit?: string; voice_language?: string } }[] } | null>(null);

  const loadVersions = async (char: CharacterRecord) => {
    const res = await fetch(`${apiBase}/api/v1/characters/${char.id}/versions`);
    if (res.ok) {
      setVersionsFor({ charName: `${char.name} (${char.id})`, items: await res.json() });
    }
  };

  const loadCharacters = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/v1/characters`);
      if (res.ok) setCharacters(await res.json());
    } catch {
      // ignore
    }
  }, [apiBase]);

  useEffect(() => {
    loadCharacters();
  }, [loadCharacters]);

  const handleUploadRefImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const form = new FormData();
    Array.from(files).forEach((f) => form.append("files", f));
    form.append("source_type", "project");
    const res = await fetch(`${apiBase}/api/v1/editor/media/upload`, {
      method: "POST",
      body: form,
    });
    if (res.ok) {
      const uploaded = await res.json();
      setRefAssetIds((prev) => [...prev, ...uploaded.map((u: { id: string }) => u.id)]);
    }
  };

  const handleUploadGlb = async (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${apiBase}/api/v1/3d/models/upload`, {
      method: "POST",
      body: form,
    });
    if (res.ok) {
      const data = await res.json();
      setGlbAssetId(data.id);
      setGlbName(data.filename);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          appearance: appearance.trim(),
          outfit: outfit.trim() || "Default Studio Outfit",
          voice_language: voiceLang,
          voice_profile: voiceProfile,
          voice_id: voiceId,
          model_3d_preset: modelPreset,
          glb_asset_id: glbAssetId,
          reference_asset_ids: refAssetIds,
          consistency_locked: true,
        }),
      });
      if (res.ok) {
        setName("");
        setAppearance("");
        setOutfit("");
        setRefAssetIds([]);
        setGlbAssetId(null);
        setGlbName(null);
        loadCharacters();
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleLock = async (char: CharacterRecord) => {
    const res = await fetch(`${apiBase}/api/v1/characters/${char.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consistency_locked: !char.consistency_locked }),
    });
    if (res.ok) loadCharacters();
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`${apiBase}/api/v1/characters/${id}`, { method: "DELETE" });
    if (res.ok) setCharacters((prev) => prev.filter((c) => c.id !== id));
  };

  return (
    <StudioShell
      title="Character Studio"
      subtitle="Permanent Character IDs, reference images, outfit lock, voice profiles & reusable 3D models"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleCreate} className="lg:col-span-4 glass-card rounded-2xl p-5 space-y-3.5">
          <h2 className="font-display font-semibold text-sm flex items-center gap-2">
            <Plus className="w-4 h-4 text-violet-400" />
            Create Reusable Character
          </h2>

          <CharacterPreview3D preset={modelPreset} className="h-44 w-full" />

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Character Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kira Vance"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Appearance</label>
            <input
              type="text"
              value={appearance}
              onChange={(e) => setAppearance(e.target.value)}
              placeholder="Short silver hair, warm eyes, athletic build"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Outfit</label>
            <input
              type="text"
              value={outfit}
              onChange={(e) => setOutfit(e.target.value)}
              placeholder="Charcoal trench coat, subtle blue collar trim"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Voice Language</label>
              <select
                value={voiceLang}
                onChange={(e) => setVoiceLang(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
                <option value="Marathi">Marathi</option>
                <option value="Hinglish">Hinglish</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Voice Preset</label>
              <select
                value={voiceId}
                onChange={(e) => {
                  const vid = e.target.value;
                  setVoiceId(vid);
                  const chosenLabel = e.target.options[e.target.selectedIndex]?.text || vid;
                  setVoiceProfile(chosenLabel);
                }}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
              >
                <option value="piper-en-ljspeech">Piper LJSpeech (English Female)</option>
                <option value="piper-en-libritts-m">Piper LibriTTS (English Male)</option>
                <option value="cf-aura2-luna">Cloudflare Aura-2 Luna (English)</option>
                <option value="cf-aura2-apollo">Cloudflare Aura-2 Apollo (English)</option>
                <option value="piper-hi-priyamvada">Piper Priyamvada (Hindi / Hinglish)</option>
                <option value="piper-hi-pratham">Piper Pratham (Hindi / Hinglish)</option>
                <option value="piper-mr-female">Piper Marathi Female</option>
                <option value="piper-mr-male">Piper Marathi Male</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">3D Rig Preset</label>
            <select
              value={modelPreset}
              onChange={(e) => setModelPreset(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
            >
              <option value="stylized-hero">Stylized Hero Rig</option>
              <option value="cyber-bot">Cyber Bot Rig</option>
              <option value="companion-orb">Companion Bot Orb</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white/[0.02] py-2 px-2 text-[11px] cursor-pointer hover:border-violet-400/50">
              <Upload className="w-3.5 h-3.5 text-violet-400" />
              <span>Ref Images ({refAssetIds.length})</span>
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleUploadRefImages(e.target.files)}
              />
            </label>
            <label className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-white/[0.02] py-2 px-2 text-[11px] cursor-pointer hover:border-blue-400/50">
              <Box className="w-3.5 h-3.5 text-blue-400" />
              <span className="truncate">{glbName || "Import GLB"}</span>
              <input
                type="file"
                accept=".glb,.gltf"
                className="hidden"
                onChange={(e) => handleUploadGlb(e.target.files?.[0])}
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-blue-600 hover:brightness-110"
          >
            {saving ? "Saving..." : "Save Character"}
          </button>

          <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
            Native 3D scenes reuse the exact character rig deterministically. External AI video consistency is best-effort and model-dependent.
          </p>
        </form>

        <div className="lg:col-span-8 space-y-4">
          {characters.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center space-y-2">
              <UserCheck className="w-8 h-8 text-violet-400 mx-auto" />
              <h3 className="font-display font-semibold text-base">No Saved Characters Yet</h3>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                Create a reusable character on the left to assign a Permanent Character ID, reference images, voice profile, expressions, and 3D rig.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {characters.map((char) => (
                <div key={char.id} className="glass-card rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-400/30">
                      {char.id} • v{char.version}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleLock(char)}
                        className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border ${
                          char.consistency_locked
                            ? "border-blue-400/40 text-blue-300 bg-blue-500/10"
                            : "border-[var(--border-subtle)] text-slate-400"
                        }`}
                      >
                        {char.consistency_locked ? (
                          <><Lock className="w-3 h-3" /> Locked</>
                        ) : (
                          <><Unlock className="w-3 h-3" /> Unlocked</>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(char.id)}
                        className="p-1 text-rose-400 hover:bg-rose-500/10 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="font-display font-semibold text-base">{char.name}</div>
                    {char.appearance && (
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5">{char.appearance}</p>
                    )}
                    <p className="text-xs text-slate-300 mt-1">Outfit: {char.outfit}</p>
                  </div>

                  {char.reference_asset_ids.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto">
                      {char.reference_asset_ids.map((aid) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={aid}
                          src={`${apiBase}/api/v1/editor/media/${aid}/file`}
                          alt=""
                          className="w-12 h-12 rounded-lg object-cover border border-[var(--border-subtle)]"
                        />
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <Volume2 className="w-3.5 h-3.5 text-blue-400" />
                      {char.voice_language} ({char.voice_profile})
                      {(char.voice_clip_ids?.length ?? 0) > 0 && (
                        <span className="ml-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[10px]">
                          {char.voice_clip_ids?.length} clips
                        </span>
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Smile className="w-3.5 h-3.5 text-violet-400" />
                      {char.expressions.length} expr • {char.animations.length} anims
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <Link
                      href="/studio/3d"
                      className="flex-1 text-center rounded-lg py-1.5 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50"
                    >
                      Use in 3D Studio
                    </Link>
                    <Link
                      href="/studio/voice"
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] hover:border-blue-400/50 text-blue-300"
                    >
                      <Mic className="w-3 h-3" /> Voice
                    </Link>
                    <button
                      type="button"
                      onClick={() => loadVersions(char)}
                      className="px-2.5 rounded-lg py-1.5 text-xs border border-[var(--border-subtle)] hover:border-cyan-400/50 text-cyan-300"
                    >
                      History (v{char.version})
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {versionsFor && (
            <div className="glass-card rounded-2xl p-4 space-y-2.5 border border-cyan-400/30">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-cyan-300">
                  Immutable Version History — {versionsFor.charName}
                </span>
                <button
                  type="button"
                  onClick={() => setVersionsFor(null)}
                  className="text-slate-400 hover:text-white"
                >
                  Close
                </button>
              </div>
              <div className="space-y-1.5">
                {versionsFor.items.map((v) => (
                  <div
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/30 border border-[var(--border-subtle)] px-3 py-2 text-[11px]"
                  >
                    <span className="font-mono text-violet-300">v{v.version}</span>
                    <span className="text-slate-300 truncate flex-1">
                      Outfit: {v.snapshot.outfit || "Default"} • Voice: {v.snapshot.voice_language}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                      {v.created_at.slice(0, 19).replace("T", " ")}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </StudioShell>
  );
}
