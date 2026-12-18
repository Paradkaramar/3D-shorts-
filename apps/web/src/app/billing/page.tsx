import { AlertTriangle, Check, CreditCard } from "lucide-react";
import { StudioShell } from "@/components/studio-shell";

const PLANS = [
  {
    name: "Free",
    price: "$0",
    credits: "Demo / 50 Starter Credits",
    storage: "1 GB Storage",
    features: ["Native 3D Studio Access", "720p Preview", "Up to 2 Saved Characters", "Standard Queue"],
  },
  {
    name: "Creator",
    price: "$24/mo",
    credits: "1,200 Monthly Credits",
    storage: "25 GB Storage",
    features: ["1080p Image & Video", "Scene-Based Video Stitching", "20 Locked Characters", "Priority Render Queue"],
  },
  {
    name: "Pro",
    price: "$69/mo",
    credits: "4,500 Monthly Credits",
    storage: "150 GB Storage",
    features: ["4K Upscale & Video", "Unlimited Character Versions", "Multilingual Lip-Sync", "Custom Local/Cloud Models"],
  },
];

export default function BillingPage() {
  return (
    <StudioShell
      title="Subscription & Credits"
      subtitle="Free, Creator & Pro SaaS plans with atomic credit tracking"
    >
      <div className="space-y-6">
        <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-amber-300">
              Payments Disabled Until Explicitly Configured & Tested
            </div>
            <p className="text-slate-300 mt-0.5">
              Per SaaS security policy, Stripe checkout and webhook activation remain disabled (<code className="font-mono">PAYMENTS_ENABLED=false</code>) until live keys and signature-verified webhooks are configured in Phase 8.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {PLANS.map((plan) => (
            <div key={plan.name} className="glass-card rounded-2xl p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="font-display font-bold text-lg">{plan.name}</h2>
                  <CreditCard className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="font-display text-3xl font-bold">{plan.price}</div>
                <div className="text-xs font-mono text-cyan-400">{plan.credits} • {plan.storage}</div>
                <ul className="pt-3 space-y-2 text-xs text-slate-300">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                disabled
                className="w-full rounded-xl py-2.5 text-xs font-semibold border border-white/10 bg-white/5 text-slate-400 cursor-not-allowed"
              >
                Checkout Disabled (Phase 8)
              </button>
            </div>
          ))}
        </div>
      </div>
    </StudioShell>
  );
}
