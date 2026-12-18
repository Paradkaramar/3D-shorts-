"use client";

import React from "react";
import Link from "next/link";
import { ArrowUpRight, Mic } from "lucide-react";

const FEATURE_CARDS = [
  {
    title: "AI Image Generator",
    caption: "Prompt-to-Image & Image-to-Image",
    href: "/studio/image",
    image: "/artwork/ai-image-generator.webp",
  },
  {
    title: "Text-to-Video",
    caption: "Cinematic motion & camera cues",
    href: "/studio/video",
    image: "/artwork/text-to-video.webp",
  },
  {
    title: "Image-to-Video",
    caption: "Animate stills & first/last frames",
    href: "/studio/video",
    image: "/artwork/image-to-video.webp",
  },
  {
    title: "Video Merge & Editor",
    caption: "Multi-clip FFmpeg timeline & audio",
    href: "/studio/editor",
    image: "/artwork/video-merge-editor.webp",
  },
  {
    title: "3D Animation Studio",
    caption: "Real-time Three.js & GLB rigs",
    href: "/studio/3d",
    image: "/artwork/3d-animation-studio.webp",
  },
  {
    title: "Character Studio",
    caption: "Permanent IDs & voice profiles",
    href: "/studio/characters",
    image: "/artwork/character-studio.webp",
  },
  {
    title: "AI Story Director",
    caption: "Scripts, scenes & story bible",
    href: "/studio/storyboard",
    image: "/artwork/ai-story-director.webp",
  },
];

export function FeatureArtworkStrip() {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-display font-semibold text-xs text-[var(--text-secondary)] uppercase tracking-wider">
          Creative Studios
        </h3>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
        {FEATURE_CARDS.map((item) => (
          <Link
            key={item.title}
            href={item.href}
            className="group block glass-card studio-card-hover rounded-2xl overflow-hidden"
          >
            <div className="relative aspect-[16/10] bg-[#09090F] overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.image}
                alt={item.title}
                loading="lazy"
                className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#191923] via-black/20 to-transparent opacity-90" />
              <ArrowUpRight className="w-3.5 h-3.5 text-white/80 absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150" />
            </div>
            <div className="p-3">
              <div className="text-xs font-semibold text-[var(--text-primary)] truncate group-hover:text-[#38BDF8] transition-colors">
                {item.title}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                {item.caption}
              </div>
            </div>
          </Link>
        ))}

        {/* 8th balanced grid card for Voice & Subtitles Studio */}
        <Link
          href="/studio/voice"
          className="group block glass-card studio-card-hover rounded-2xl overflow-hidden"
        >
          <div className="relative aspect-[16/10] bg-gradient-to-br from-[#191923] via-[#12121f] to-[#09090F] overflow-hidden flex items-center justify-center p-4">
            <div className="flex items-end gap-1 h-10" aria-hidden="true">
              {[0.45, 0.85, 0.6, 1, 0.72, 0.9, 0.5, 0.78, 0.4].map((bar, i) => (
                <span
                  key={i}
                  style={{ height: `${Math.round(bar * 100)}%` }}
                  className="w-1.5 rounded-full bg-gradient-to-t from-[#8B5CF6] to-[#38BDF8] opacity-80 group-hover:opacity-100 transition-opacity"
                />
              ))}
            </div>
            <Mic className="w-4 h-4 text-[#38BDF8] absolute bottom-2.5 left-3 opacity-85" />
            <ArrowUpRight className="w-3.5 h-3.5 text-white/80 absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150" />
          </div>
          <div className="p-3">
            <div className="text-xs font-semibold text-[var(--text-primary)] truncate group-hover:text-[#38BDF8] transition-colors">
              Voice &amp; Subtitles
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
              Neural TTS, STT &amp; Hindi/Marathi
            </div>
          </div>
        </Link>
      </div>
    </section>
  );
}
