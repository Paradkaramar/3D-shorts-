"use client";

import React from "react";
import type { VisualStylePreset } from "@/lib/studio-data";

export function StudioBrandMark({ className = "w-8 h-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="s3d-prism" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#3B82F6" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="36"
        height="36"
        rx="10"
        fill="url(#s3d-prism)"
        fillOpacity="0.14"
        stroke="url(#s3d-prism)"
        strokeWidth="1.5"
      />
      <path
        d="M20 7.5L30.5 13.5V26.5L20 32.5L9.5 26.5V13.5L20 7.5Z"
        stroke="url(#s3d-prism)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M20 7.5V20M20 20L30.5 13.5M20 20L9.5 13.5M20 20V32.5"
        stroke="url(#s3d-prism)"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.85"
      />
      <circle cx="20" cy="20" r="2.8" fill="#8B5CF6" />
    </svg>
  );
}

export function StyleThumbnailArtwork({
  style,
  className = "w-full h-24",
}: {
  style: VisualStylePreset;
  className?: string;
}) {
  const [c1, c2, c3] = style.palette;
  const gradId = `grad-${style.id.replace(/[^a-z0-9]/gi, "")}`;

  return (
    <svg
      viewBox="0 0 240 120"
      className={`${className} rounded-lg overflow-hidden`}
      preserveAspectRatio="xMidYMid slice"
      aria-label={`${style.name} visual style preview`}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={c1} stopOpacity="0.88" />
          <stop offset="55%" stopColor={c2} stopOpacity="0.68" />
          <stop offset="100%" stopColor={c3} stopOpacity="0.92" />
        </linearGradient>
      </defs>
      <rect width="240" height="120" fill="#090A0F" />
      <rect width="240" height="120" fill={`url(#${gradId})`} opacity="0.3" />
      <circle cx="185" cy="34" r="38" fill={c2} opacity="0.22" />
      <circle cx="52" cy="96" r="46" fill={c1} opacity="0.2" />

      {style.motif === "poly" || style.motif === "voxel" ? (
        <g stroke={c2} strokeWidth="1.5" fill={c1} fillOpacity="0.25">
          <polygon points="120,18 164,44 164,88 120,108 76,88 76,44" />
          <polyline points="76,44 120,66 164,44" fill="none" />
          <line x1="120" y1="66" x2="120" y2="108" />
        </g>
      ) : style.motif === "neon" || style.motif === "orbit" ? (
        <g fill="none" stroke={c1} strokeWidth="1.6">
          <ellipse cx="120" cy="64" rx="76" ry="22" transform="rotate(-14 120 64)" stroke={c2} />
          <ellipse cx="120" cy="64" rx="54" ry="15" transform="rotate(16 120 64)" stroke={c3} />
          <circle cx="120" cy="64" r="14" fill={c1} fillOpacity="0.3" />
        </g>
      ) : style.motif === "cinema" || style.motif === "lens" ? (
        <g fill="none" stroke={c3} strokeWidth="1.5">
          <rect x="34" y="24" width="172" height="72" rx="6" opacity="0.45" />
          <circle cx="120" cy="60" r="26" stroke={c2} />
          <circle cx="120" cy="60" r="12" fill={c1} fillOpacity="0.35" />
        </g>
      ) : (
        <g>
          <path d="M20 92 Q78 36 138 72 T228 46" fill="none" stroke={c2} strokeWidth="2.2" opacity="0.85" />
          <path d="M12 104 Q92 58 152 84 T234 68" fill="none" stroke={c3} strokeWidth="1.5" opacity="0.6" />
          <circle cx="132" cy="54" r="18" fill={`url(#${gradId})`} opacity="0.65" />
        </g>
      )}
    </svg>
  );
}
