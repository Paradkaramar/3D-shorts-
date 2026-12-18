"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { StudioBrandMark } from "@/components/studio-icons";

export default function AuthPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(
      "Authentication UI validated. Full JWT / Supabase user session issuance and isolated workspace provisioning will be wired in Phase 8."
    );
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="animate-nebula absolute -top-32 left-1/4 h-[420px] w-[420px] rounded-full bg-emerald-500/15 blur-[130px]" />
        <div className="animate-nebula absolute bottom-0 right-1/4 h-[420px] w-[420px] rounded-full bg-violet-600/15 blur-[130px]" />
      </div>

      <div className="relative z-10 w-full max-w-md glass-panel rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-emerald-400">
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Home
          </Link>
          <StudioBrandMark className="w-8 h-8" />
        </div>

        <div>
          <h1 className="font-display text-2xl font-bold">
            {mode === "login" ? "Welcome Back to Studio3D" : "Create Creator Account"}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Isolated project workspaces, saved characters, and encrypted provider sessions.
          </p>
        </div>

        <div className="grid grid-cols-2 rounded-xl p-1 bg-black/30 border border-white/10">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
              mode === "login" ? "bg-emerald-500 text-slate-950" : "text-slate-300"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode("register")}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
              mode === "register" ? "bg-violet-500 text-white" : "text-slate-300"
            }`}
          >
            Register
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Creator Name</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Studio"
                  className="w-full rounded-xl border border-white/10 bg-black/30 pl-9 pr-3 py-2.5 text-sm"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="creator@studio3d.ai"
                className="w-full rounded-xl border border-white/10 bg-black/30 pl-9 pr-3 py-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full rounded-xl border border-white/10 bg-black/30 pl-9 pr-3 py-2.5 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-xl py-2.5 text-sm font-semibold text-slate-950 bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-400 hover:brightness-110"
          >
            {mode === "login" ? "Sign In to Workspace" : "Create Free Workspace"}
          </button>
        </form>

        {notice && (
          <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 p-3 text-xs text-cyan-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}
      </div>
    </div>
  );
}
