"use client";

import React, { useEffect, useRef } from "react";

interface VoiceWaveformCanvasProps {
  peaks: number[];
  durationSec: number;
  currentTimeSec: number;
  editMode: "trim" | "cut";
  rangeStartSec: number;
  rangeEndSec: number;
  onSeek: (sec: number) => void;
}

export function VoiceWaveformCanvas({
  peaks,
  durationSec,
  currentTimeSec,
  editMode,
  rangeStartSec,
  rangeEndSec,
  onSeek,
}: VoiceWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 560;
    const height = canvas.clientHeight || 88;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const safeDur = Math.max(0.1, durationSec);
    const selStartX = Math.max(0, Math.min(width, (rangeStartSec / safeDur) * width));
    const selEndX = Math.max(selStartX, Math.min(width, (rangeEndSec / safeDur) * width));

    // Highlight active trim-keep or cut-remove region
    if (editMode === "trim") {
      ctx.fillStyle = "rgba(139, 92, 246, 0.14)";
      ctx.fillRect(selStartX, 0, Math.max(2, selEndX - selStartX), height);
    } else {
      ctx.fillStyle = "rgba(239, 68, 68, 0.18)";
      ctx.fillRect(selStartX, 0, Math.max(2, selEndX - selStartX), height);
    }

    const bars = peaks.length > 0 ? peaks : Array.from({ length: 72 }, () => 0.25);
    const slotW = width / bars.length;
    const barW = Math.max(2, slotW * 0.62);
    const playX = Math.max(0, Math.min(width, (currentTimeSec / safeDur) * width));

    bars.forEach((amp, idx) => {
      const x = idx * slotW + (slotW - barW) / 2;
      const barH = Math.max(4, amp * (height * 0.78));
      const y = (height - barH) / 2;
      const inRange = x >= selStartX && x <= selEndX;
      const played = x <= playX;

      if (editMode === "cut" && inRange) {
        ctx.fillStyle = "rgba(239, 68, 68, 0.78)";
      } else if (played) {
        ctx.fillStyle = "#38BDF8";
      } else if (editMode === "trim" && !inRange) {
        ctx.fillStyle = "rgba(161, 161, 170, 0.28)";
      } else {
        ctx.fillStyle = "rgba(139, 92, 246, 0.82)";
      }

      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 2);
      ctx.fill();
    });

    // Range boundary markers
    ctx.strokeStyle = editMode === "cut" ? "#EF4444" : "#8B5CF6";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(selStartX, 0);
    ctx.lineTo(selStartX, height);
    ctx.moveTo(selEndX, 0);
    ctx.lineTo(selEndX, height);
    ctx.stroke();

    // Playhead cursor
    ctx.strokeStyle = "#F4F4F5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, height);
    ctx.stroke();
  }, [peaks, durationSec, currentTimeSec, editMode, rangeStartSec, rangeEndSec]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || durationSec <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(Number((ratio * durationSec).toFixed(2)));
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      aria-label="Interactive audio waveform"
      className="w-full h-[88px] rounded-xl border border-[var(--border-subtle)] bg-[#0c0c14] cursor-pointer block"
    />
  );
}
