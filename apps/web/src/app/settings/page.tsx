"use client";

import React from "react";
import { KeyRound, Moon, Sun } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import { useTheme } from "@/components/theme-provider";

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();

  return (
    <StudioShell
      title="Account & Studio Settings"
      subtitle="Appearance preferences, backend-only provider credentials & security configuration"
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="glass-card rounded-2xl p-5 space-y-4">
          <h2 className="font-display font-semibold text-base">Appearance & Theme</h2>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`rounded-xl p-3 border text-xs font-medium flex items-center gap-2 ${
                theme === "dark" ? "border-emerald-400 bg-emerald-500/15" : "border-white/10"
              }`}
            >
              <Moon className="w-4 h-4 text-violet-400" />
              Cinematic Dark
            </button>
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`rounded-xl p-3 border text-xs font-medium flex items-center gap-2 ${
                theme === "light" ? "border-emerald-400 bg-emerald-500/15" : "border-white/10"
              }`}
            >
              <Sun className="w-4 h-4 text-amber-400" />
              Daylight Studio
            </button>
          </div>
        </section>

        <section className="glass-card rounded-2xl p-5 space-y-3">
          <h2 className="font-display font-semibold text-base flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-cyan-400" />
            Backend API Credentials Policy
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            For security, AI provider API keys are never stored or entered in browser code. Configure credentials strictly in <code className="font-mono text-emerald-300">services/api/.env</code> (copied from <code className="font-mono">.env.example</code>) and restart the FastAPI backend.
          </p>
        </section>
      </div>
    </StudioShell>
  );
}
