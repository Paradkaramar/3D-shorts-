"use client";

import React, { useEffect, useState } from "react";
import { Shield } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import { FALLBACK_MODEL_CATALOG, type ProviderModelCapability } from "@/lib/studio-data";

export default function AdminDashboardPage() {
  const [models, setModels] = useState<ProviderModelCapability[]>(FALLBACK_MODEL_CATALOG);

  useEffect(() => {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
    fetch(`${apiBase}/api/v1/models?include_unconfigured=true`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.models) setModels(data.models);
      })
      .catch(() => {});
  }, []);

  return (
    <StudioShell
      title="Admin Dashboard"
      subtitle="Provider adapter health, credential readiness, rendering limits & safety governance"
    >
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display font-semibold text-base flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            Registered AI Model Adapters ({models.length})
          </h2>
          <span className="text-xs font-mono text-slate-400">
            Backend-validated credentials only
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400 font-mono">
                <th className="py-2 pr-4">Model</th>
                <th className="py-2 pr-4">Provider</th>
                <th className="py-2 pr-4">Tier</th>
                <th className="py-2 pr-4">Category</th>
                <th className="py-2 pr-4">Required Env</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {models.map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 pr-4 font-medium">{m.name}</td>
                  <td className="py-2.5 pr-4 text-slate-400">{m.provider}</td>
                  <td className="py-2.5 pr-4 font-mono text-slate-300">{m.pricing_tier}</td>
                  <td className="py-2.5 pr-4 font-mono">{m.category}</td>
                  <td className="py-2.5 pr-4 font-mono text-cyan-400">
                    {m.required_env_var ?? (m.pricing_tier === "free" ? "Optional (Free)" : "Built-in")}
                  </td>
                  <td className="py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                        m.disabled_by_policy
                          ? "bg-rose-500/15 text-rose-300 border-rose-400/30"
                          : m.configured
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                          : "bg-amber-500/15 text-amber-300 border-amber-400/30"
                      }`}
                    >
                      {m.availability_status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </StudioShell>
  );
}
