export type MediaSourceType = "upload" | "ai_history" | "project" | "export";
export type MediaKind = "video" | "audio" | "image";
export type TransitionType =
  | "cut"
  | "fade"
  | "cross_dissolve"
  | "zoom"
  | "slide"
  | "blur"
  | "wipe";
export type AspectRatioExport = "9:16" | "16:9" | "1:1" | "4:3";
export type ResolutionExport = "720p" | "1080p" | "4K";
export type FpsExport = 24 | 30 | 60;
export type FormatExport = "mp4" | "mov" | "webm";
export type WatermarkPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "center";

export interface MediaAsset {
  id: string;
  filename: string;
  source_type: MediaSourceType;
  media_kind: MediaKind;
  format: string;
  width: number;
  height: number;
  duration_sec: number;
  fps: number;
  video_codec: string;
  audio_codec: string;
  has_audio: boolean;
  file_size_bytes: number;
  thumbnail_url: string | null;
  media_url: string;
  project_name?: string | null;
  created_at: string;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ColorCorrection {
  brightness: number;
  contrast: number;
  saturation: number;
  gamma: number;
}

export interface TransitionSpec {
  type: TransitionType;
  duration_sec: number;
}

export interface VideoClipSpec {
  id: string;
  asset_id: string;
  label: string;
  trim_start_sec: number;
  trim_end_sec: number;
  speed: number;
  volume: number;
  muted: boolean;
  fade_in_sec: number;
  fade_out_sec: number;
  crop: CropRect;
  color: ColorCorrection;
  transition_after: TransitionSpec;
}

export interface AudioTrackClipSpec {
  id: string;
  asset_id: string;
  label: string;
  track_type: "music" | "voiceover" | "sfx";
  start_offset_sec: number;
  trim_start_sec: number;
  trim_end_sec: number;
  volume: number;
  muted: boolean;
  fade_in_sec: number;
  fade_out_sec: number;
}

export interface TextOverlaySpec {
  id: string;
  text: string;
  start_sec: number;
  end_sec: number;
  x_pct: number;
  y_pct: number;
  font_size: number;
  color: string;
  bg_color: string;
  opacity: number;
}

export interface SubtitleCueSpec {
  id: string;
  start_sec: number;
  end_sec: number;
  text: string;
}

export type SubtitleFontName = "Nirmala UI" | "Mangal" | "Arial" | "Segoe UI";
export type SubtitlePosition = "bottom" | "middle" | "top";

export interface SubtitleStyleSpec {
  font_name: SubtitleFontName;
  font_size: number;
  primary_color: string;
  outline_color: string;
  position: SubtitlePosition;
}

export interface WatermarkSpec {
  enabled: boolean;
  mode: "text" | "image";
  text: string;
  asset_id: string | null;
  position: WatermarkPosition;
  opacity: number;
  scale: number;
}

export interface ExportSettingsSpec {
  aspect_ratio: AspectRatioExport;
  resolution: ResolutionExport;
  fps: FpsExport;
  format: FormatExport;
  include_subtitles: boolean;
}

export interface EditorProjectState {
  project_name: string;
  clips: VideoClipSpec[];
  audio_tracks: AudioTrackClipSpec[];
  text_overlays: TextOverlaySpec[];
  subtitles: SubtitleCueSpec[];
  subtitle_style?: SubtitleStyleSpec;
  watermark: WatermarkSpec;
  export_settings: ExportSettingsSpec;
}

export interface RenderJobStatus {
  job_id: string;
  project_name: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress_pct: number;
  current_stage: string;
  error?: string | null;
  output_url?: string | null;
  output_asset_id?: string | null;
  output_size_bytes: number;
  total_duration_sec: number;
  export_format: FormatExport;
  created_at: string;
  updated_at: string;
}

export interface ClipTimelineSlot {
  clip: VideoClipSpec;
  index: number;
  effectiveDuration: number;
  startSec: number;
  endSec: number;
  transitionOverlapSec: number;
}

export const TRANSITION_OPTIONS: { id: TransitionType; label: string }[] = [
  { id: "cut", label: "Cut" },
  { id: "fade", label: "Fade" },
  { id: "cross_dissolve", label: "Cross Dissolve" },
  { id: "zoom", label: "Zoom" },
  { id: "slide", label: "Slide" },
  { id: "blur", label: "Blur" },
  { id: "wipe", label: "Wipe" },
];

export const DEFAULT_PROJECT_STATE: EditorProjectState = {
  project_name: "Studio3D Short Edit",
  clips: [],
  audio_tracks: [],
  text_overlays: [],
  subtitles: [],
  subtitle_style: {
    font_name: "Nirmala UI",
    font_size: 22,
    primary_color: "#FFFFFF",
    outline_color: "#000000",
    position: "bottom",
  },
  watermark: {
    enabled: false,
    mode: "text",
    text: "Studio3D AI",
    asset_id: null,
    position: "bottom-right",
    opacity: 0.7,
    scale: 0.18,
  },
  export_settings: {
    aspect_ratio: "16:9",
    resolution: "1080p",
    fps: 30,
    format: "mp4",
    include_subtitles: true,
  },
};

export function clipEffectiveDuration(clip: VideoClipSpec): number {
  return Math.max(0.1, (clip.trim_end_sec - clip.trim_start_sec) / Math.max(0.25, clip.speed));
}

export function computeClipLayout(clips: VideoClipSpec[]): {
  slots: ClipTimelineSlot[];
  totalDurationSec: number;
} {
  if (clips.length === 0) return { slots: [], totalDurationSec: 0 };

  const slots: ClipTimelineSlot[] = [];
  let cursor = 0;

  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i];
    const eff = clipEffectiveDuration(clip);
    const startSec = cursor;
    const endSec = startSec + eff;

    let overlap = 0;
    if (i < clips.length - 1) {
      const nextEff = clipEffectiveDuration(clips[i + 1]);
      const trans = clip.transition_after;
      if (trans.type !== "cut" && trans.duration_sec > 0.01) {
        const clamped = Math.min(trans.duration_sec, eff * 0.45, nextEff * 0.45);
        if (clamped >= 0.05) overlap = clamped;
      }
    }

    slots.push({
      clip,
      index: i,
      effectiveDuration: eff,
      startSec,
      endSec,
      transitionOverlapSec: overlap,
    });

    cursor = endSec - overlap;
  }

  const totalDurationSec = slots[slots.length - 1]?.endSec ?? 0;
  return { slots, totalDurationSec };
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
