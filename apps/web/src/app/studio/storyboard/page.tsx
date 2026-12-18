"use client";

import React, { useState } from "react";
import Link from "next/link";
import { BookOpen, Camera, Clapperboard, Loader2, Mic, Sparkles, Volume2 } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";

interface StoryScene {
  scene_number: number;
  duration_sec: number;
  location: string;
  visual_prompt: string;
  camera_instruction: string;
  animation_instruction: string;
  dialogue: string;
  voice_language: string;
}

interface StoryboardResult {
  id: string;
  title: string;
  topic: string;
  language: string;
  script: string;
  scenes: StoryScene[];
  story_bible: {
    premise?: string;
    lead_character?: string;
    visual_tone?: string;
    continuity_rules?: string[];
  };
  provider_mode: string;
}

export default function StoryboardStudioPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  const [topic, setTopic] = useState(
    "A young inventor builds a glowing origami drone in a monsoon-lit workshop."
  );
  const [language, setLanguage] = useState("English");
  const [sceneCount, setSceneCount] = useState(4);
  const [characterName, setCharacterName] = useState("Aarav");
  const [llmProvider, setLlmProvider] = useState<"auto" | "gemini" | "groq">("auto");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [story, setStory] = useState<StoryboardResult | null>(null);
  const [speakingScene, setSpeakingScene] = useState<number | null>(null);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/story/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic,
          language,
          scene_count: sceneCount,
          character_name: characterName,
          llm_provider: llmProvider,
        }),
      });
      if (res.ok) {
        setStory(await res.json());
      } else {
        const err = await res.json().catch(() => ({ detail: "Story generation failed" }));
        setErrorMsg(err.detail || "Story generation failed");
      }
    } finally {
      setLoading(false);
    }
  };

  const speakDialogue = (scene: StoryScene) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(scene.dialogue);
    if (scene.voice_language === "Hindi") utter.lang = "hi-IN";
    else if (scene.voice_language === "Marathi") utter.lang = "mr-IN";
    else utter.lang = "en-IN";
    setSpeakingScene(scene.scene_number);
    utter.onend = () => setSpeakingScene(null);
    utter.onerror = () => setSpeakingScene(null);
    window.speechSynthesis.speak(utter);
  };

  return (
    <StudioShell
      title="AI Story Director"
      subtitle="Generate script, scene breakdowns, dialogues, camera & animation cues with Hindi, English, Marathi & Hinglish voice preview"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleGenerate} className="lg:col-span-4 glass-card rounded-2xl p-5 space-y-4">
          <h2 className="font-display font-semibold text-sm flex items-center gap-2">
            <Clapperboard className="w-4 h-4 text-violet-400" />
            Story Concept
          </h2>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Topic or Story Idea</label>
            <textarea
              rows={4}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 p-3 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Voice & Lip-Sync</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
                <option value="Marathi">Marathi</option>
                <option value="Hinglish">Hinglish</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Scenes</label>
              <input
                type="number"
                min={1}
                max={12}
                value={sceneCount}
                onChange={(e) => setSceneCount(Math.max(1, Math.min(12, Number(e.target.value) || 3)))}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Lead Character</label>
              <input
                type="text"
                value={characterName}
                onChange={(e) => setCharacterName(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">AI Provider</label>
              <select
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value as "auto" | "gemini" | "groq")}
                aria-label="Story AI Provider"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs font-mono"
              >
                <option value="auto">Auto (Free First)</option>
                <option value="gemini">Gemini</option>
                <option value="groq">Groq</option>
              </select>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-blue-600 hover:brightness-110 inline-flex items-center justify-center gap-1.5"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Generate Story Breakdown
          </button>
        </form>

        <div className="lg:col-span-8 space-y-4">
          {!story ? (
            <div className="glass-card rounded-2xl p-10 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-blue-400 mx-auto" />
              <h3 className="font-display font-semibold text-base">Enter a Story Topic to Direct Scenes</h3>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                Generates script, scene durations, character dialogues, camera instructions, visual prompts, animation cues, and multilingual voice lip-sync previews.
              </p>
            </div>
          ) : (
            <>
              <div className="glass-card rounded-2xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-semibold text-base">{story.title}</h3>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/5 border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    {story.provider_mode === "groq_free_llm"
                      ? "AI Generated • Groq Free"
                      : story.provider_mode === "google_gemini_free"
                      ? "AI Generated • Gemini Free"
                      : story.provider_mode === "openai_paid_llm" || story.provider_mode === "openai_llm"
                      ? "AI Generated • OpenAI"
                      : "Local Structured Template (Fallback)"}
                  </span>
                </div>
                {story.story_bible.visual_tone && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Story Bible: {story.story_bible.visual_tone}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                {story.scenes.map((sc) => (
                  <div key={sc.scene_number} className="glass-card rounded-2xl p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <span className="px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 font-mono">
                          Scene {sc.scene_number} • {sc.duration_sec}s
                        </span>
                        <span className="inline-flex items-center gap-1 text-blue-300">
                          <Camera className="w-3.5 h-3.5" /> {sc.camera_instruction}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                        Anim: {sc.animation_instruction}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300">{sc.visual_prompt}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/30 border border-[var(--border-subtle)] p-2.5 text-xs">
                      <span className="inline-flex items-center gap-2">
                        <Mic className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span>&ldquo;{sc.dialogue}&rdquo;</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => speakDialogue(sc)}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] border border-blue-400/35 text-blue-300"
                      >
                        <Volume2 className="w-3 h-3" />
                        {speakingScene === sc.scene_number ? "Lip-Sync Active..." : `Speak (${sc.voice_language})`}
                      </button>
                    </div>

                    <div className="flex gap-2 pt-1">
                      <Link
                        href="/studio/video"
                        className="text-[11px] text-violet-300 hover:underline"
                      >
                        Generate in Video Studio →
                      </Link>
                      <Link
                        href="/studio/3d"
                        className="text-[11px] text-blue-300 hover:underline"
                      >
                        Stage in 3D Studio →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </StudioShell>
  );
}
