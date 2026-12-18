"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Compass,
  Cpu,
  CreditCard,
  Film,
  FolderKanban,
  Globe,
  History,
  Home,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  LogIn,
  Menu,
  Mic,
  Moon,
  Settings,
  Shield,
  Subtitles,
  Sun,
  Users,
  Video,
  X,
} from "lucide-react";
import { NAV_GROUPS, type NavItem } from "@/lib/studio-data";
import { StudioBrandMark } from "@/components/studio-icons";
import { useTheme } from "@/components/theme-provider";

function NavIcon({ name, className }: { name: NavItem["iconName"]; className?: string }) {
  const icons = {
    home: Home,
    dashboard: LayoutDashboard,
    image: ImageIcon,
    video: Video,
    mic: Mic,
    subtitles: Subtitles,
    box: Box,
    users: Users,
    globe: Globe,
    clapperboard: Clapperboard,
    film: Film,
    folder: FolderKanban,
    layers: Layers,
    history: History,
    cpu: Cpu,
    compass: Compass,
    creditCard: CreditCard,
    settings: Settings,
    shield: Shield,
    logIn: LogIn,
  };
  const Icon = icons[name];
  return <Icon className={className} />;
}

interface StudioShellProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export function StudioShell({ title, subtitle, children }: StudioShellProps) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [apiConnected, setApiConnected] = useState<boolean>(false);

  useEffect(() => {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
    let cancelled = false;
    fetch(`${apiBase}/api/v1/models?include_unconfigured=true`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setApiConnected(true);
          setDemoMode(Boolean(data.demo_mode));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setApiConnected(false);
          setDemoMode(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-3.5 py-4 border-b border-[var(--border-subtle)]">
        <Link
          href="/"
          className="flex items-center gap-2.5 overflow-hidden group"
          onClick={() => isMobile && setMobileOpen(false)}
        >
          <StudioBrandMark className="w-8 h-8 shrink-0 transition-transform duration-200 group-hover:scale-105" />
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <div className="font-display font-semibold tracking-tight text-sm leading-tight">
                Studio3D <span className="text-violet-400">AI</span>
              </div>
              <p className="text-[10px] font-mono text-[var(--text-secondary)] truncate">
                Creative Studio
              </p>
            </div>
          )}
        </Link>

        {!isMobile ? (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white hover:border-violet-500/40 transition-colors"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5" aria-label="Studio Navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.group}>
            {(!collapsed || isMobile) && (
              <div className="px-2.5 mb-1.5 text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                {group.group}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => isMobile && setMobileOpen(false)}
                    title={collapsed && !isMobile ? item.label : undefined}
                    className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                      active
                        ? "bg-violet-500/15 text-violet-300 border border-violet-500/30"
                        : "text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--text-primary)] border border-transparent"
                    }`}
                  >
                    <NavIcon
                      name={item.iconName}
                      className={`w-4 h-4 shrink-0 ${active ? "text-violet-400" : "opacity-80"}`}
                    />
                    {(!collapsed || isMobile) && (
                      <>
                        <span className="truncate flex-1">{item.label}</span>
                        {item.badge && (
                          <span className="rounded-md bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-mono text-blue-300 border border-blue-400/25">
                            {item.badge}
                          </span>
                        )}
                      </>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {(!collapsed || isMobile) && (
        <div className="p-3 border-t border-[var(--border-subtle)]">
          <div className="rounded-xl p-2.5 bg-white/[0.02] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-[var(--text-secondary)]">API Status</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                  !apiConnected
                    ? "bg-red-500/15 text-[#EF4444]"
                    : demoMode
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-green-500/15 text-[#22C55E]"
                }`}
              >
                {!apiConnected ? "OFFLINE" : demoMode ? "SETUP" : "LIVE"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-secondary)] leading-snug">
              {apiConnected
                ? demoMode
                  ? "Configure keys in services/api/.env for cloud AI."
                  : "External AI providers active."
                : "Backend API unreachable on :8000."}
            </p>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-clip">
      {/* Subtle Animated CSS Mesh Background */}
      <div className="studio-mesh-backdrop" aria-hidden="true">
        <div
          className="studio-mesh-orb w-[520px] h-[520px] -top-48 left-[18%]"
          style={{ background: "radial-gradient(circle, rgba(139,92,246,0.16) 0%, transparent 70%)" }}
        />
        <div
          className="studio-mesh-orb w-[460px] h-[460px] top-[10%] right-[8%]"
          style={{
            background: "radial-gradient(circle, rgba(56,189,248,0.12) 0%, transparent 70%)",
            animationDelay: "-9s",
          }}
        />
      </div>
      <div className="studio-grid-overlay" aria-hidden="true" />

      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 z-20 studio-sidebar sticky top-0 h-screen transition-[width] duration-200 ease-out ${
          collapsed ? "w-[68px]" : "w-60"
        }`}
      >
        <SidebarContent />
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex studio-modal-backdrop">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full studio-sidebar z-10 shadow-2xl">
            <SidebarContent isMobile />
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 glass-panel border-b border-[var(--border-subtle)] px-4 sm:px-6 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[var(--border-subtle)] hover:border-violet-400/50"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="font-display font-semibold text-base sm:text-lg tracking-tight truncate">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-xs text-[var(--text-secondary)] truncate">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle light and dark theme"
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[var(--border-subtle)] hover:border-blue-400/50 transition-colors"
              >
                {theme === "dark" ? (
                  <Sun className="w-4 h-4 text-slate-300" />
                ) : (
                  <Moon className="w-4 h-4 text-violet-600" />
                )}
              </button>

              <Link
                href="/"
                className="studio-btn-primary px-3.5 py-2 text-xs"
              >
                Create
              </Link>
            </div>
          </div>
        </header>

        <main
          key={pathname}
          className="studio-page-enter flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
