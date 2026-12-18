"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Film,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  type ClipTimelineSlot,
  type EditorProjectState,
  formatTimecode,
  type MediaAsset,
} from "@/lib/editor-types";

interface PreviewPlayerProps {
  apiBase: string;
  project: EditorProjectState;
  slots: ClipTimelineSlot[];
  totalDurationSec: number;
  assetsById: Record<string, MediaAsset>;
  currentTimeSec: number;
  onTimeChange: (t: number) => void;
  isPlaying: boolean;
  onPlayingChange: (playing: boolean) => void;
  onSplitAtPlayhead: () => void;
}

export function PreviewPlayer({
  apiBase,
  project,
  slots,
  totalDurationSec,
  assetsById,
  currentTimeSec,
  onTimeChange,
  isPlaying,
  onPlayingChange,
  onSplitAtPlayhead,
}: PreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const [masterMuted, setMasterMuted] = useState(false);

  const activeSlot = useMemo(() => {
    if (slots.length === 0) return null;
    for (let i = slots.length - 1; i >= 0; i -= 1) {
      if (currentTimeSec >= slots[i].startSec - 0.001 && currentTimeSec <= slots[i].endSec) {
        return slots[i];
      }
    }
    return slots[0];
  }, [slots, currentTimeSec]);

  const activeAsset = activeSlot ? assetsById[activeSlot.clip.asset_id] : undefined;

  // Compute transition opacity / visual hint when playhead is inside a transition zone
  const transitionOpacity = useMemo(() => {
    if (!activeSlot) return 1;
    const prevSlot = activeSlot.index > 0 ? slots[activeSlot.index - 1] : null;
    if (prevSlot && prevSlot.transitionOverlapSec > 0) {
      const elapsedInClip = currentTimeSec - activeSlot.startSec;
      if (elapsedInClip < prevSlot.transitionOverlapSec) {
        return Math.max(0.25, Math.min(1, elapsedInClip / prevSlot.transitionOverlapSec));
      }
    }
    return 1;
  }, [activeSlot, slots, currentTimeSec]);

  // High-precision playback loop driving multi-clip timeline
  useEffect(() => {
    if (!isPlaying || totalDurationSec <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    let t = currentTimeSec;

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      t += dt;
      if (t >= totalDurationSec) {
        onTimeChange(0);
        onPlayingChange(false);
        return;
      }
      onTimeChange(t);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, totalDurationSec]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync HTMLVideoElement with active clip & playhead
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeSlot || !activeAsset) return;

    const targetSrc = `${apiBase}${activeAsset.media_url}`;
    if (vid.dataset.assetId !== activeAsset.id) {
      vid.src = targetSrc;
      vid.dataset.assetId = activeAsset.id;
    }

    const offsetInClip = Math.max(0, currentTimeSec - activeSlot.startSec);
    const desiredVideoTime = Math.min(
      activeSlot.clip.trim_end_sec,
      activeSlot.clip.trim_start_sec + offsetInClip * activeSlot.clip.speed
    );

    if (Math.abs(vid.currentTime - desiredVideoTime) > 0.25) {
      try {
        vid.currentTime = desiredVideoTime;
      } catch {
        // ignore seek before metadata load
      }
    }

    vid.playbackRate = Math.max(0.25, Math.min(4.0, activeSlot.clip.speed));
    vid.muted = masterMuted || activeSlot.clip.muted;
    vid.volume = Math.max(0, Math.min(1, activeSlot.clip.volume));

    if (isPlaying && vid.paused) {
      vid.play().catch(() => {});
    } else if (!isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [apiBase, activeSlot, activeAsset, currentTimeSec, isPlaying, masterMuted]);

  // Sync external audio tracks (music / voiceover / sfx)
  useEffect(() => {
    project.audio_tracks.forEach((track) => {
      const el = audioRefs.current[track.id];
      if (!el) return;
      const trackDur = Math.max(0.1, track.trim_end_sec - track.trim_start_sec);
      const trackEnd = track.start_offset_sec + trackDur;
      const inWindow =
        currentTimeSec >= track.start_offset_sec && currentTimeSec <= trackEnd;

      el.muted = masterMuted || track.muted;
      el.volume = Math.max(0, Math.min(1, track.volume));

      if (inWindow && isPlaying) {
        const desiredAudioTime = track.trim_start_sec + (currentTimeSec - track.start_offset_sec);
        if (Math.abs(el.currentTime - desiredAudioTime) > 0.3) {
          try {
            el.currentTime = desiredAudioTime;
          } catch {
            // ignore before metadata
          }
        }
        if (el.paused) el.play().catch(() => {});
      } else if (!el.paused) {
        el.pause();
      }
    });
  }, [project.audio_tracks, currentTimeSec, isPlaying, masterMuted]);

  const aspectClass =
    project.export_settings.aspect_ratio === "9:16"
      ? "aspect-[9/16] max-h-[380px]"
      : project.export_settings.aspect_ratio === "1:1"
      ? "aspect-square max-h-[360px]"
      : project.export_settings.aspect_ratio === "4:3"
      ? "aspect-[4/3] max-h-[360px]"
      : "aspect-video w-full max-h-[360px]";

  const colorCss = activeSlot
    ? `brightness(${1 + activeSlot.clip.color.brightness}) contrast(${activeSlot.clip.color.contrast}) saturate(${activeSlot.clip.color.saturation})`
    : undefined;

  const cropCss = activeSlot
    ? `inset(${(activeSlot.clip.crop.y * 100).toFixed(1)}% ${(
        Math.max(0, 1 - activeSlot.clip.crop.x - activeSlot.clip.crop.width) * 100
      ).toFixed(1)}% ${(
        Math.max(0, 1 - activeSlot.clip.crop.y - activeSlot.clip.crop.height) * 100
      ).toFixed(1)}% ${(activeSlot.clip.crop.x * 100).toFixed(1)}%)`
    : undefined;

  const activeOverlays = project.text_overlays.filter(
    (o) => currentTimeSec >= o.start_sec && currentTimeSec <= o.end_sec
  );
  const activeSubtitles = project.export_settings.include_subtitles
    ? project.subtitles.filter((s) => currentTimeSec >= s.start_sec && currentTimeSec <= s.end_sec)
    : [];

  const wmPosClass =
    project.watermark.position === "top-left"
      ? "top-3 left-3"
      : project.watermark.position === "top-right"
      ? "top-3 right-3"
      : project.watermark.position === "bottom-left"
      ? "bottom-3 left-3"
      : project.watermark.position === "center"
      ? "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
      : "bottom-3 right-3";

  const wmAsset =
    project.watermark.asset_id ? assetsById[project.watermark.asset_id] : undefined;

  return (
    <div className="glass-card rounded-2xl p-4 flex flex-col gap-3">
      {/* Hidden Audio Track Elements for Realtime Preview */}
      {project.audio_tracks.map((track) => {
        const asset = assetsById[track.asset_id];
        if (!asset) return null;
        return (
          <audio
            key={track.id}
            ref={(el) => {
              audioRefs.current[track.id] = el;
            }}
            src={`${apiBase}${asset.media_url}`}
            preload="metadata"
          />
        );
      })}

      {/* Stage Viewport */}
      <div className="relative w-full min-h-[280px] rounded-xl bg-black/80 border border-white/10 flex items-center justify-center p-3 overflow-hidden">
        {slots.length === 0 ? (
          <div className="text-center space-y-2 py-12">
            <Film className="w-10 h-10 text-emerald-400/70 mx-auto" />
            <div className="font-display font-semibold text-sm text-slate-200">
              Timeline is Empty
            </div>
            <p className="text-xs text-slate-400 max-w-xs mx-auto">
              Upload local MP4, MOV, or WebM videos from the left Asset Library and add clips to the timeline to preview and merge.
            </p>
          </div>
        ) : (
          <div
            className={`relative bg-black rounded-lg overflow-hidden shadow-2xl border border-white/10 ${aspectClass}`}
          >
            <video
              ref={videoRef}
              playsInline
              className="w-full h-full object-contain transition-opacity duration-150"
              style={{
                filter: colorCss,
                clipPath: cropCss,
                opacity: transitionOpacity,
              }}
            />

            {/* Text Overlays */}
            {activeOverlays.map((ov) => (
              <div
                key={ov.id}
                className="pointer-events-none absolute px-2.5 py-1 rounded font-semibold whitespace-nowrap -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${ov.x_pct}%`,
                  top: `${ov.y_pct}%`,
                  fontSize: `${Math.max(12, Math.round(ov.font_size * 0.45))}px`,
                  color: ov.color,
                  backgroundColor: ov.bg_color,
                  opacity: ov.opacity,
                }}
              >
                {ov.text}
              </div>
            ))}

            {/* Subtitles */}
            {activeSubtitles.length > 0 && (
              <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex justify-center">
                <div className="rounded bg-black/75 px-3 py-1 text-center text-xs font-medium text-white shadow">
                  {activeSubtitles.map((s) => s.text).join(" ")}
                </div>
              </div>
            )}

            {/* Watermark */}
            {project.watermark.enabled && (
              <div
                className={`pointer-events-none absolute ${wmPosClass}`}
                style={{ opacity: project.watermark.opacity }}
              >
                {project.watermark.mode === "image" && wmAsset ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`${apiBase}${wmAsset.media_url}`}
                    alt="Watermark"
                    className="max-h-12 w-auto object-contain"
                  />
                ) : (
                  <span className="text-xs font-display font-bold tracking-wide text-white drop-shadow">
                    {project.watermark.text}
                  </span>
                )}
              </div>
            )}

            {/* Top HUD */}
            <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5">
              <span className="rounded bg-black/65 px-2 py-0.5 text-[10px] font-mono text-emerald-300 border border-emerald-400/30">
                {project.export_settings.aspect_ratio} • {project.export_settings.resolution} •{" "}
                {project.export_settings.fps} FPS
              </span>
              {activeSlot && (
                <span className="rounded bg-black/65 px-2 py-0.5 text-[10px] font-mono text-cyan-300 border border-white/10">
                  Clip {activeSlot.index + 1}/{slots.length}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Transport Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onPlayingChange(false);
              onTimeChange(0);
            }}
            title="Jump to start"
            className="p-2 rounded-lg border border-white/10 hover:border-cyan-400/40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTimeChange(Math.max(0, currentTimeSec - 0.5))}
            title="Step back 0.5s"
            className="p-2 rounded-lg border border-white/10 hover:border-cyan-400/40"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={slots.length === 0}
            onClick={() => onPlayingChange(!isPlaying)}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 disabled:opacity-40"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => onTimeChange(Math.min(totalDurationSec, currentTimeSec + 0.5))}
            title="Step forward 0.5s"
            className="p-2 rounded-lg border border-white/10 hover:border-cyan-400/40"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setMasterMuted((v) => !v)}
            title="Toggle preview audio"
            className="p-2 rounded-lg border border-white/10 hover:border-violet-400/40"
          >
            {masterMuted ? (
              <VolumeX className="w-3.5 h-3.5 text-rose-400" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-cyan-300">
            {formatTimecode(currentTimeSec)} / {formatTimecode(totalDurationSec)}
          </span>
          <button
            type="button"
            disabled={slots.length === 0}
            onClick={onSplitAtPlayhead}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium border border-violet-400/40 text-violet-300 hover:bg-violet-500/15 disabled:opacity-40"
          >
            <Scissors className="w-3.5 h-3.5" />
            Split at Playhead
          </button>
        </div>
      </div>
    </div>
  );
}
