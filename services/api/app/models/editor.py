from __future__ import annotations

import re
from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator

_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")

MediaSourceType = Literal["upload", "ai_history", "project", "export"]
MediaKind = Literal["video", "audio", "image"]
TransitionType = Literal["cut", "fade", "cross_dissolve", "zoom", "slide", "blur", "wipe"]
AspectRatioExport = Literal["9:16", "16:9", "1:1", "4:3"]
ResolutionExport = Literal["720p", "1080p", "4K"]
FpsExport = Literal[24, 30, 60]
FormatExport = Literal["mp4", "mov", "webm"]
WatermarkPosition = Literal["top-left", "top-right", "bottom-left", "bottom-right", "center"]


class MediaAsset(BaseModel):
    id: str
    filename: str
    source_type: MediaSourceType
    media_kind: MediaKind
    format: str
    width: int = 0
    height: int = 0
    duration_sec: float = 0.0
    fps: float = 0.0
    video_codec: str = ""
    audio_codec: str = ""
    has_audio: bool = False
    file_size_bytes: int = 0
    thumbnail_url: str | None = None
    media_url: str
    project_name: str | None = None
    created_at: str


class CropRect(BaseModel):
    x: float = Field(default=0.0, ge=0.0, le=0.9)
    y: float = Field(default=0.0, ge=0.0, le=0.9)
    width: float = Field(default=1.0, gt=0.05, le=1.0)
    height: float = Field(default=1.0, gt=0.05, le=1.0)


class ColorCorrection(BaseModel):
    brightness: float = Field(default=0.0, ge=-1.0, le=1.0)
    contrast: float = Field(default=1.0, ge=0.0, le=2.0)
    saturation: float = Field(default=1.0, ge=0.0, le=3.0)
    gamma: float = Field(default=1.0, ge=0.1, le=3.0)


class TransitionSpec(BaseModel):
    type: TransitionType = "cut"
    duration_sec: float = Field(default=0.5, ge=0.0, le=5.0)


class VideoClipSpec(BaseModel):
    id: str
    asset_id: str
    label: str = ""
    trim_start_sec: float = Field(default=0.0, ge=0.0)
    trim_end_sec: float = Field(gt=0.0)
    speed: float = Field(default=1.0, ge=0.25, le=4.0)
    volume: float = Field(default=1.0, ge=0.0, le=2.0)
    muted: bool = False
    fade_in_sec: float = Field(default=0.0, ge=0.0, le=10.0)
    fade_out_sec: float = Field(default=0.0, ge=0.0, le=10.0)
    crop: CropRect = Field(default_factory=CropRect)
    color: ColorCorrection = Field(default_factory=ColorCorrection)
    transition_after: TransitionSpec = Field(default_factory=TransitionSpec)

    @model_validator(mode="after")
    def _validate_trim_range(self) -> "VideoClipSpec":
        if self.trim_end_sec <= self.trim_start_sec:
            raise ValueError("trim_end_sec must be greater than trim_start_sec.")
        return self


class AudioTrackClipSpec(BaseModel):
    id: str
    asset_id: str
    label: str = ""
    track_type: Literal["music", "voiceover", "sfx"] = "music"
    start_offset_sec: float = Field(default=0.0, ge=0.0)
    trim_start_sec: float = Field(default=0.0, ge=0.0)
    trim_end_sec: float = Field(gt=0.0)
    volume: float = Field(default=0.8, ge=0.0, le=2.0)
    muted: bool = False
    fade_in_sec: float = Field(default=0.0, ge=0.0, le=10.0)
    fade_out_sec: float = Field(default=0.0, ge=0.0, le=10.0)


class TextOverlaySpec(BaseModel):
    id: str
    text: str = Field(min_length=1, max_length=300)
    start_sec: float = Field(ge=0.0)
    end_sec: float = Field(gt=0.0)
    x_pct: float = Field(default=50.0, ge=0.0, le=100.0)
    y_pct: float = Field(default=85.0, ge=0.0, le=100.0)
    font_size: int = Field(default=36, ge=12, le=140)
    color: str = "#FFFFFF"
    bg_color: str = "#000000"
    opacity: float = Field(default=0.95, ge=0.1, le=1.0)

    @field_validator("color", "bg_color")
    @classmethod
    def _validate_hex_color(cls, value: str) -> str:
        if not _HEX_COLOR_RE.match(value.strip()):
            raise ValueError("Color must be a 6-digit hex code such as #FFFFFF.")
        return value.strip()

    @model_validator(mode="after")
    def _validate_span(self) -> "TextOverlaySpec":
        if self.end_sec <= self.start_sec:
            raise ValueError("Text overlay end_sec must exceed start_sec.")
        return self


class SubtitleCueSpec(BaseModel):
    id: str
    start_sec: float = Field(ge=0.0)
    end_sec: float = Field(gt=0.0)
    text: str = Field(min_length=1, max_length=300)


SubtitleFontName = Literal["Nirmala UI", "Mangal", "Arial", "Segoe UI"]
SubtitlePosition = Literal["bottom", "middle", "top"]


class SubtitleStyleSpec(BaseModel):
    font_name: SubtitleFontName = "Nirmala UI"
    font_size: int = Field(default=22, ge=12, le=64)
    primary_color: str = "#FFFFFF"
    outline_color: str = "#000000"
    position: SubtitlePosition = "bottom"

    @field_validator("primary_color", "outline_color")
    @classmethod
    def _validate_sub_hex_color(cls, value: str) -> str:
        if not _HEX_COLOR_RE.match(value.strip()):
            raise ValueError("Subtitle color must be a 6-digit hex code such as #FFFFFF.")
        return value.strip()


class WatermarkSpec(BaseModel):
    enabled: bool = False
    mode: Literal["text", "image"] = "text"
    text: str = "Studio3D AI"
    asset_id: str | None = None
    position: WatermarkPosition = "bottom-right"
    opacity: float = Field(default=0.65, ge=0.1, le=1.0)
    scale: float = Field(default=0.18, ge=0.05, le=0.5)


class ExportSettingsSpec(BaseModel):
    aspect_ratio: AspectRatioExport = "16:9"
    resolution: ResolutionExport = "1080p"
    fps: FpsExport = 30
    format: FormatExport = "mp4"
    include_subtitles: bool = True


class RenderProjectRequest(BaseModel):
    project_name: str = Field(default="Studio3D Edit", min_length=1, max_length=120)
    clips: list[VideoClipSpec] = Field(min_length=1)
    audio_tracks: list[AudioTrackClipSpec] = Field(default_factory=list)
    text_overlays: list[TextOverlaySpec] = Field(default_factory=list)
    subtitles: list[SubtitleCueSpec] = Field(default_factory=list)
    subtitle_style: SubtitleStyleSpec = Field(default_factory=SubtitleStyleSpec)
    watermark: WatermarkSpec = Field(default_factory=WatermarkSpec)
    export_settings: ExportSettingsSpec = Field(default_factory=ExportSettingsSpec)


class RenderJobStatus(BaseModel):
    job_id: str
    project_name: str
    status: Literal["queued", "running", "completed", "failed", "cancelled"]
    progress_pct: float = 0.0
    current_stage: str = "Queued"
    error: str | None = None
    output_url: str | None = None
    output_asset_id: str | None = None
    output_size_bytes: int = 0
    total_duration_sec: float = 0.0
    export_format: FormatExport = "mp4"
    created_at: str
    updated_at: str


class AutoSubtitleRequest(BaseModel):
    script_text: str = ""
    clip_durations_sec: list[float] = Field(default_factory=list)
    clip_labels: list[str] = Field(default_factory=list)


class AutoSubtitleResponse(BaseModel):
    cues: list[SubtitleCueSpec]
    generation_method: str
