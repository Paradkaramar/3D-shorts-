export type PrimaryWorkspaceMode = "image" | "video";

export type ImageGenerationMode =
  | "text-to-image"
  | "image-to-image"
  | "image-editing"
  | "image-upscaling"
  | "background-removal"
  | "reference-image-generation";

export type VideoGenerationMode =
  | "text-to-video"
  | "image-to-video"
  | "video-to-video"
  | "reference-to-video"
  | "first-last-frame"
  | "video-extension"
  | "3d-character-animation";

export type AspectRatio = "9:16" | "16:9" | "1:1" | "4:3" | "3:4" | "4:5" | "21:9";
export type ImageResolution = "1K" | "2K" | "4K";
export type VideoResolution = "480p" | "720p" | "1080p" | "4K";
export type FrameRate = 24 | 30 | 60;
export type ThinkingLevel = "low" | "medium" | "high";

export type PricingTier = "free" | "free-daily-quota" | "self-hosted" | "paid" | "builtin";

export interface ModeAvailability {
  mode: string;
  primary_mode: PrimaryWorkspaceMode;
  available: boolean;
  reason: string;
  available_model_ids: string[];
}

export interface ExplabsProviderStatus {
  provider: string;
  connected: boolean;
  auth_status: "connected" | "key_missing" | "auth_failed" | "error";
  billing_status: "ready" | "paid_disabled" | "insufficient_credits" | "key_missing" | "auth_failed";
  status_label: string;
  can_generate: boolean;
  paid_providers_enabled: boolean;
  wallet_balance_usd: number | null;
  total_credits: number | null;
  total_usage: number | null;
  plan_tier: string | null;
  authorized_total: number;
  authorized_video_count: number;
  authorized_t2v_count: number;
  authorized_i2v_count: number;
  credits_url: string;
  message: string;
}

export interface ProviderModelCapability {
  id: string;
  name: string;
  provider: string;
  category: "image" | "video" | "audio" | "subtitle" | "3d-native";
  pricing_tier: PricingTier;
  paid_provider: boolean;
  disabled_by_policy: boolean;
  supported_modes: string[];
  aspect_ratios: AspectRatio[];
  image_resolutions: ImageResolution[];
  video_resolutions: VideoResolution[];
  native_durations_sec: number[];
  max_native_duration_sec: number;
  supports_scene_stitching: boolean;
  supported_fps: FrameRate[];
  supports_negative_prompt: boolean;
  supports_seed: boolean;
  supports_audio: boolean;
  supports_first_last_frame: boolean;
  supports_reference_images: boolean;
  max_reference_images: number;
  supports_character_lock: boolean;
  consistency_guarantee: "deterministic-3d" | "best-effort-model-dependent";
  thinking_levels: ThinkingLevel[];
  max_quantity: number;
  estimated_credits_per_unit: number;
  estimated_seconds_per_unit: number;
  docs_url: string;
  required_env_var: string | null;
  configured: boolean;
  availability_status: "available" | "unconfigured" | "disabled";
  configuration_hint: string;
  provider_connected?: boolean;
  provider_status?: string;
  pricing_summary?: string | null;
  price_per_sec_usd?: Record<string, number>;
  wallet_balance_usd?: number | null;
  can_generate?: boolean;
  credits_url?: string | null;
  supports_prompt_thinking?: boolean;
}

export interface VisualStylePreset {
  id: string;
  name: string;
  tagline: string;
  promptSuffix: string;
  palette: [string, string, string];
  motif: "prism" | "cinema" | "katana" | "arcane" | "neon" | "poly" | "clay" | "voxel" | "ink" | "storybook" | "shadow" | "orbit" | "lens" | "wave";
  isCustom?: boolean;
}

export interface CameraMovementPreset {
  id: string;
  name: string;
  description: string;
  videoPromptInstruction: string;
  threeDDelta: { pos: [number, number, number]; target: [number, number, number]; fov: number };
}

export const IMAGE_MODES: { id: ImageGenerationMode; label: string; summary: string }[] = [
  { id: "text-to-image", label: "Text-to-Image", summary: "Synthesize original frames from structured prompts" },
  { id: "image-to-image", label: "Image-to-Image", summary: "Restyle or transform an uploaded source composition" },
  { id: "image-editing", label: "Image Editing", summary: "Targeted prompt-driven edits & relighting" },
  { id: "image-upscaling", label: "Image Upscaling", summary: "High-frequency detail enhancement up to 4K" },
  { id: "background-removal", label: "Background Removal", summary: "Clean subject isolation with alpha extraction" },
  { id: "reference-image-generation", label: "Reference Image Gen", summary: "Preserve identity & composition from references" },
];

export const VIDEO_MODES: { id: VideoGenerationMode; label: string; summary: string }[] = [
  { id: "text-to-video", label: "Text-to-Video", summary: "Direct cinematic sequence from text & camera direction" },
  { id: "image-to-video", label: "Image-to-Video", summary: "Animate key artwork with motion & expression controls" },
  { id: "video-to-video", label: "Video-to-Video", summary: "Restyle motion footage across visual aesthetics" },
  { id: "reference-to-video", label: "Reference-to-Video", summary: "Guide video shots using multi-reference character sheets" },
  { id: "first-last-frame", label: "First & Last Frame", summary: "Interpolate controlled motion between start and end frames" },
  { id: "video-extension", label: "Video Extension", summary: "Extend existing shots seamlessly across scene boundaries" },
  { id: "3d-character-animation", label: "3D Character Animation", summary: "Deterministic Three.js rigged character & camera animation" },
];

export const ASPECT_RATIOS: { value: AspectRatio; label: string; note: string }[] = [
  { value: "16:9", label: "16:9", note: "Widescreen Cinema" },
  { value: "9:16", label: "9:16", note: "Vertical Short / Reel" },
  { value: "1:1", label: "1:1", note: "Square Showcase" },
  { value: "4:3", label: "4:3", note: "Classic Frame" },
  { value: "3:4", label: "3:4", note: "Portrait Card" },
  { value: "4:5", label: "4:5", note: "Editorial Social" },
  { value: "21:9", label: "21:9", note: "Anamorphic Scope" },
];

export const IMAGE_RESOLUTIONS: ImageResolution[] = ["1K", "2K", "4K"];
export const VIDEO_RESOLUTIONS: VideoResolution[] = ["480p", "720p", "1080p", "4K"];
export const VIDEO_DURATIONS: number[] = [3, 5, 8, 10, 15, 20, 30, 60];
export const FRAME_RATES: FrameRate[] = [24, 30, 60];
export const THINKING_LEVELS: { id: ThinkingLevel; label: string; multiplier: number }[] = [
  { id: "low", label: "Low", multiplier: 1.0 },
  { id: "medium", label: "Medium", multiplier: 1.35 },
  { id: "high", label: "High", multiplier: 1.8 },
];

export const VISUAL_STYLES: VisualStylePreset[] = [
  {
    id: "3d-cartoon",
    name: "3D Cartoon",
    tagline: "Expressive stylized shading & subsurface skin",
    promptSuffix: "stylized 3D animated film look, soft subsurface scattering, expressive silhouette, vibrant rim lighting",
    palette: ["#10B981", "#06B6D4", "#F59E0B"],
    motif: "prism",
  },
  {
    id: "cinematic-realistic",
    name: "Cinematic Realistic",
    tagline: "Anamorphic bokeh & physically grounded light",
    promptSuffix: "live-action 35mm anamorphic cinematography, natural film grain, volumetric key lighting, shallow depth of field",
    palette: ["#0F172A", "#06B6D4", "#E2E8F0"],
    motif: "cinema",
  },
  {
    id: "anime",
    name: "Anime",
    tagline: "Crisp cel-shaded linework & atmospheric bloom",
    promptSuffix: "high-budget theatrical anime, clean cel shading, dramatic painted sky, crisp ink linework, cinematic bloom",
    palette: ["#8B5CF6", "#EC4899", "#38BDF8"],
    motif: "katana",
  },
  {
    id: "fantasy",
    name: "Fantasy",
    tagline: "Ethereal runes, mist & golden-hour mythos",
    promptSuffix: "epic high-fantasy concept art, bioluminescent particles, ancient stonework, dramatic volumetric god rays",
    palette: ["#10B981", "#8B5CF6", "#FBBF24"],
    motif: "arcane",
  },
  {
    id: "cyberpunk",
    name: "Cyberpunk",
    tagline: "Wet neon reflections & futuristic chrome",
    promptSuffix: "rain-slicked neo-futuristic metropolis, cyan and violet holographic reflections, high-contrast rim light",
    palette: ["#06B6D4", "#8B5CF6", "#10B981"],
    motif: "neon",
  },
  {
    id: "low-poly",
    name: "Low Poly",
    tagline: "Faceted geometric planes & crisp ambient occlusion",
    promptSuffix: "crafted low-poly 3D diorama, flat-shaded geometric facets, crisp global illumination, clean silhouette",
    palette: ["#34D399", "#22D3EE", "#6366F1"],
    motif: "poly",
  },
  {
    id: "clay-animation",
    name: "Clay Animation",
    tagline: "Tactile stop-motion textures & miniature sets",
    promptSuffix: "handcrafted stop-motion claymation aesthetic, subtle fingerprint micro-texture, warm miniature studio lights",
    palette: ["#F97316", "#10B981", "#FDE047"],
    motif: "clay",
  },
  {
    id: "voxel-art",
    name: "Voxel Art",
    tagline: "Isometric cubic worlds with raytraced glow",
    promptSuffix: "detailed isometric voxel sculpture, glowing emissive cubes, clean soft-shadow raytraced lighting",
    palette: ["#06B6D4", "#10B981", "#A855F7"],
    motif: "voxel",
  },
  {
    id: "2d-cartoon",
    name: "2D Cartoon",
    tagline: "Bold vector strokes & hand-painted backdrops",
    promptSuffix: "modern 2D feature animation, expressive bold ink contours, painterly gouache background",
    palette: ["#22D3EE", "#F43F5E", "#FACC15"],
    motif: "ink",
  },
  {
    id: "family-stylized-3d",
    name: "Family Stylized 3D",
    tagline: "Warm storybook appeal & soft expressive lighting",
    promptSuffix: "family-friendly stylized 3D animated adventure aesthetic, warm storybook color script, soft rounded proportions, tactile cloth",
    palette: ["#10B981", "#38BDF8", "#FB7185"],
    motif: "storybook",
  },
  {
    id: "horror",
    name: "Horror",
    tagline: "Chiaroscuro fog, tension & cold rim light",
    promptSuffix: "atmospheric psychological thriller lighting, dense low-lying mist, deep chiaroscuro shadows, desaturated teal",
    palette: ["#0F172A", "#10B981", "#EF4444"],
    motif: "shadow",
  },
  {
    id: "science-fiction",
    name: "Science Fiction",
    tagline: "Hard-surface orbital craft & clean telemetry glow",
    promptSuffix: "hard-surface sci-fi production design, precision brushed titanium, orbital horizon light, crisp holographic UI",
    palette: ["#06B6D4", "#3B82F6", "#10B981"],
    motif: "orbit",
  },
  {
    id: "documentary",
    name: "Documentary",
    tagline: "Authentic handheld optics & natural daylight",
    promptSuffix: "observational cinema verite documentary photography, natural ambient lighting, authentic skin texture, 50mm prime",
    palette: ["#64748B", "#10B981", "#E2E8F0"],
    motif: "lens",
  },
  {
    id: "abstract",
    name: "Abstract",
    tagline: "Iridescent fluids, glass refraction & kinetic light",
    promptSuffix: "sculptural abstract motion art, dichroic glass caustics, fluid emerald and violet light ribbons",
    palette: ["#8B5CF6", "#06B6D4", "#10B981"],
    motif: "wave",
  },
];

export const CAMERA_PRESETS: CameraMovementPreset[] = [
  { id: "static", name: "Static Camera", description: "Locked tripod framing", videoPromptInstruction: "locked static tripod camera, steady composition", threeDDelta: { pos: [0, 1.4, 4.5], target: [0, 0.9, 0], fov: 42 } },
  { id: "zoom-in", name: "Zoom In", description: "Gradual focal length push", videoPromptInstruction: "smooth optical zoom in toward the subject", threeDDelta: { pos: [0, 1.4, 3.2], target: [0, 1.0, 0], fov: 30 } },
  { id: "zoom-out", name: "Zoom Out", description: "Focal reveal of environment", videoPromptInstruction: "smooth optical zoom out revealing the surrounding scene", threeDDelta: { pos: [0, 1.5, 5.8], target: [0, 0.9, 0], fov: 56 } },
  { id: "dolly-in", name: "Dolly In", description: "Physical forward camera track", videoPromptInstruction: "cinematic forward dolly push toward the subject", threeDDelta: { pos: [0, 1.35, 2.6], target: [0, 1.0, 0], fov: 40 } },
  { id: "dolly-out", name: "Dolly Out", description: "Physical backward pull-back", videoPromptInstruction: "slow backward dolly pull-out", threeDDelta: { pos: [0, 1.6, 6.2], target: [0, 0.9, 0], fov: 44 } },
  { id: "pan-left", name: "Pan Left", description: "Horizontal yaw sweep left", videoPromptInstruction: "smooth horizontal pan left across the scene", threeDDelta: { pos: [-1.8, 1.4, 4.4], target: [-0.8, 0.9, 0], fov: 42 } },
  { id: "pan-right", name: "Pan Right", description: "Horizontal yaw sweep right", videoPromptInstruction: "smooth horizontal pan right across the scene", threeDDelta: { pos: [1.8, 1.4, 4.4], target: [0.8, 0.9, 0], fov: 42 } },
  { id: "tilt-up", name: "Tilt Up", description: "Vertical upward reveal", videoPromptInstruction: "gradual upward camera tilt revealing height and sky", threeDDelta: { pos: [0, 0.9, 4.2], target: [0, 1.7, 0], fov: 44 } },
  { id: "tilt-down", name: "Tilt Down", description: "Vertical downward descent", videoPromptInstruction: "smooth downward camera tilt toward ground detail", threeDDelta: { pos: [0, 2.3, 4.2], target: [0, 0.4, 0], fov: 44 } },
  { id: "orbit", name: "Orbit", description: "360° circular hero arc", videoPromptInstruction: "continuous 360-degree orbital arc around the main character", threeDDelta: { pos: [3.2, 1.6, 3.2], target: [0, 0.9, 0], fov: 42 } },
  { id: "tracking", name: "Tracking Shot", description: "Lateral follow motion", videoPromptInstruction: "lateral Steadicam tracking shot following subject movement", threeDDelta: { pos: [2.4, 1.3, 3.8], target: [0.4, 0.95, 0], fov: 40 } },
  { id: "handheld", name: "Handheld", description: "Organic micro-shake immediacy", videoPromptInstruction: "subtle organic handheld documentary camera micro-motion", threeDDelta: { pos: [0.3, 1.35, 4.1], target: [0, 0.95, 0], fov: 45 } },
  { id: "close-up", name: "Close-Up", description: "Intimate facial & detail framing", videoPromptInstruction: "intimate close-up portrait framing with shallow depth of field", threeDDelta: { pos: [0, 1.45, 2.1], target: [0, 1.35, 0], fov: 35 } },
  { id: "wide-shot", name: "Wide Shot", description: "Expansive establishing scale", videoPromptInstruction: "expansive wide establishing shot showcasing full environment scale", threeDDelta: { pos: [0, 2.4, 7.2], target: [0, 0.8, 0], fov: 58 } },
  { id: "low-angle", name: "Low-Angle Shot", description: "Heroic upward perspective", videoPromptInstruction: "dramatic low-angle hero perspective looking up", threeDDelta: { pos: [0.4, 0.45, 3.6], target: [0, 1.4, 0], fov: 46 } },
  { id: "birds-eye", name: "Bird's-Eye View", description: "Top-down architectural view", videoPromptInstruction: "elevated bird's-eye top-down aerial perspective", threeDDelta: { pos: [0, 6.2, 1.1], target: [0, 0.4, 0], fov: 48 } },
];

export const FALLBACK_MODEL_CATALOG: ProviderModelCapability[] = [
  {
    id: "studio3d-r3f-native",
    name: "Studio3D Native 3D Engine",
    provider: "Studio3D Engine",
    category: "3d-native",
    pricing_tier: "builtin",
    paid_provider: false,
    disabled_by_policy: false,
    supported_modes: ["3d-character-animation"],
    aspect_ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "21:9"],
    image_resolutions: [],
    video_resolutions: ["480p", "720p", "1080p", "4K"],
    native_durations_sec: [3, 5, 8, 10, 15, 20, 30, 60],
    max_native_duration_sec: 60,
    supports_scene_stitching: true,
    supported_fps: [24, 30, 60],
    supports_negative_prompt: false,
    supports_seed: true,
    supports_audio: true,
    supports_first_last_frame: true,
    supports_reference_images: false,
    max_reference_images: 0,
    supports_character_lock: true,
    consistency_guarantee: "deterministic-3d",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 0,
    estimated_seconds_per_unit: 4,
    docs_url: "/studio/3d",
    required_env_var: null,
    configured: true,
    availability_status: "available",
    configuration_hint: "Built-in deterministic Three.js / React Three Fiber 3D keyframe engine.",
  },
  {
    id: "pollinations-flux",
    name: "Pollinations Classic (FLUX)",
    provider: "Pollinations",
    category: "image",
    pricing_tier: "free",
    paid_provider: false,
    disabled_by_policy: false,
    supported_modes: ["text-to-image"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
    image_resolutions: ["1K", "2K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: false,
    max_reference_images: 0,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium"],
    max_quantity: 4,
    estimated_credits_per_unit: 0,
    estimated_seconds_per_unit: 10,
    docs_url: "https://pollinations.ai/",
    required_env_var: null,
    configured: true,
    availability_status: "available",
    configuration_hint: "Free keyless Text-to-Image via Pollinations Classic. Optionally set POLLINATIONS_API_KEY in services/api/.env for higher rate limits.",
  },
  {
    id: "cloudflare-flux-schnell",
    name: "Cloudflare Workers AI (FLUX.1 Schnell)",
    provider: "Cloudflare Workers AI",
    category: "image",
    pricing_tier: "free-daily-quota",
    paid_provider: false,
    disabled_by_policy: false,
    supported_modes: ["text-to-image"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    image_resolutions: ["1K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: false,
    supports_seed: false,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: false,
    max_reference_images: 0,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium"],
    max_quantity: 1,
    estimated_credits_per_unit: 0,
    estimated_seconds_per_unit: 6,
    docs_url: "https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/",
    required_env_var: "CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN",
    configured: false,
    availability_status: "unconfigured",
    configuration_hint: "Set free-tier CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in services/api/.env (10,000 Neurons/day free).",
  },
  {
    id: "cloudflare-flux-2-klein",
    name: "Cloudflare Workers AI (FLUX.2 Klein 4B)",
    provider: "Cloudflare Workers AI",
    category: "image",
    pricing_tier: "free-daily-quota",
    paid_provider: false,
    disabled_by_policy: false,
    supported_modes: ["text-to-image", "image-to-image", "image-editing", "reference-image-generation"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    image_resolutions: ["1K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: false,
    supports_seed: false,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 1,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium"],
    max_quantity: 2,
    estimated_credits_per_unit: 0,
    estimated_seconds_per_unit: 7,
    docs_url: "https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/",
    required_env_var: "CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN",
    configured: false,
    availability_status: "unconfigured",
    configuration_hint: "Set free-tier CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in services/api/.env for free FLUX.2 Klein text-to-image and image-to-image.",
  },
  {
    id: "grok-imagine-video-1.5-lite",
    name: "Grok Imagine Video 1.5 Lite",
    provider: "Experiential Labs",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video"],
    aspect_ratios: ["9:16", "16:9"],
    image_resolutions: [],
    video_resolutions: ["480p", "720p", "1080p"],
    native_durations_sec: [4, 5, 6, 8, 10, 15, 20],
    max_native_duration_sec: 20,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: false,
    supports_seed: false,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: false,
    max_reference_images: 0,
    supports_character_lock: false,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: [],
    supports_prompt_thinking: false,
    max_quantity: 1,
    estimated_credits_per_unit: 10,
    estimated_seconds_per_unit: 45,
    docs_url: "https://docs.experientiallabs.ai/reference/create-video",
    required_env_var: "EXPLABS_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Set EXPLABS_API_KEY in services/api/.env to connect Experiential Labs.",
    provider_connected: false,
    provider_status: "key_missing",
    pricing_summary: "$0.02/sec",
    price_per_sec_usd: { default: 0.02, "480p": 0.02, "720p": 0.02, "1080p": 0.02 },
    credits_url: "https://platform.experientiallabs.ai/credits",
  },
  {
    id: "veo-3.1-lite-generate-preview",
    name: "Veo 3.1 Lite",
    provider: "Experiential Labs",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video"],
    aspect_ratios: ["9:16", "16:9"],
    image_resolutions: [],
    video_resolutions: ["720p", "1080p"],
    native_durations_sec: [4, 6, 8],
    max_native_duration_sec: 8,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: false,
    supports_seed: false,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 1,
    supports_character_lock: false,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: [],
    supports_prompt_thinking: false,
    max_quantity: 1,
    estimated_credits_per_unit: 20,
    estimated_seconds_per_unit: 60,
    docs_url: "https://docs.experientiallabs.ai/reference/create-video",
    required_env_var: "EXPLABS_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Set EXPLABS_API_KEY in services/api/.env to connect Experiential Labs.",
    provider_connected: false,
    provider_status: "key_missing",
    pricing_summary: "$0.05/sec (720p) • $0.08/sec (1080p)",
    price_per_sec_usd: { "720p": 0.05, "1080p": 0.08 },
    credits_url: "https://platform.experientiallabs.ai/credits",
  },
  {
    id: "google-veo-3",
    name: "Google Veo",
    provider: "Google",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame", "video-extension"],
    aspect_ratios: ["16:9", "9:16"],
    image_resolutions: [],
    video_resolutions: ["720p", "1080p"],
    native_durations_sec: [5, 8],
    max_native_duration_sec: 8,
    supports_scene_stitching: true,
    supported_fps: [24],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: true,
    supports_first_last_frame: true,
    supports_reference_images: true,
    max_reference_images: 3,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 24,
    estimated_seconds_per_unit: 45,
    docs_url: "https://ai.google.dev/gemini-api/docs/video",
    required_env_var: "GOOGLE_AI_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false). Veo requires paid Google AI billing.",
  },
  {
    id: "google-imagen",
    name: "Google Imagen / Gemini Image",
    provider: "Google",
    category: "image",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-image", "image-to-image", "image-editing", "reference-image-generation"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    image_resolutions: ["1K", "2K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 4,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 4,
    estimated_seconds_per_unit: 8,
    docs_url: "https://ai.google.dev/gemini-api/docs/imagen",
    required_env_var: "GOOGLE_AI_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false). Imagen requires paid Google AI billing.",
  },
  {
    id: "openai-gpt-image",
    name: "OpenAI Image",
    provider: "OpenAI",
    category: "image",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-image", "image-to-image", "image-editing", "background-removal", "reference-image-generation"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    image_resolutions: ["1K", "2K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: false,
    supports_seed: false,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 4,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 5,
    estimated_seconds_per_unit: 10,
    docs_url: "https://platform.openai.com/docs/guides/image-generation",
    required_env_var: "OPENAI_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false). Enable paid billing + OPENAI_API_KEY explicitly.",
  },
  {
    id: "openai-sora",
    name: "OpenAI Video (Sora)",
    provider: "OpenAI",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video", "video-to-video"],
    aspect_ratios: ["16:9", "9:16", "1:1"],
    image_resolutions: [],
    video_resolutions: ["480p", "720p", "1080p"],
    native_durations_sec: [5, 10, 15, 20],
    max_native_duration_sec: 20,
    supports_scene_stitching: true,
    supported_fps: [24, 30],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: true,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 2,
    supports_character_lock: false,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 30,
    estimated_seconds_per_unit: 60,
    docs_url: "https://platform.openai.com/docs/guides/video-generation",
    required_env_var: "OPENAI_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false).",
  },
  {
    id: "runway-gen",
    name: "Runway Gen-4",
    provider: "Runway",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video", "video-to-video", "first-last-frame"],
    aspect_ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    image_resolutions: [],
    video_resolutions: ["720p", "1080p"],
    native_durations_sec: [5, 10],
    max_native_duration_sec: 10,
    supports_scene_stitching: true,
    supported_fps: [24],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: true,
    supports_reference_images: true,
    max_reference_images: 3,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 20,
    estimated_seconds_per_unit: 40,
    docs_url: "https://docs.dev.runwayml.com/",
    required_env_var: "RUNWAY_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false).",
  },
  {
    id: "kling-ai",
    name: "Kling AI",
    provider: "Kling AI",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video", "first-last-frame", "video-extension", "reference-to-video"],
    aspect_ratios: ["16:9", "9:16", "1:1"],
    image_resolutions: [],
    video_resolutions: ["720p", "1080p"],
    native_durations_sec: [5, 10],
    max_native_duration_sec: 10,
    supports_scene_stitching: true,
    supported_fps: [24, 30],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: true,
    supports_reference_images: true,
    max_reference_images: 4,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 18,
    estimated_seconds_per_unit: 45,
    docs_url: "https://app.klingai.com/global/dev/document-api",
    required_env_var: "KLING_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false).",
  },
  {
    id: "luma-ray",
    name: "Luma Dream Machine",
    provider: "Luma AI",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video", "first-last-frame", "video-extension"],
    aspect_ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    image_resolutions: [],
    video_resolutions: ["720p", "1080p"],
    native_durations_sec: [5, 10],
    max_native_duration_sec: 10,
    supports_scene_stitching: true,
    supported_fps: [24],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: true,
    supports_reference_images: false,
    max_reference_images: 0,
    supports_character_lock: false,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 16,
    estimated_seconds_per_unit: 35,
    docs_url: "https://docs.lumalabs.ai/",
    required_env_var: "LUMA_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false).",
  },
  {
    id: "pika-video",
    name: "Pika",
    provider: "Pika",
    category: "video",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-video", "image-to-video", "video-to-video", "first-last-frame"],
    aspect_ratios: ["16:9", "9:16", "1:1", "4:5"],
    image_resolutions: [],
    video_resolutions: ["720p", "1080p"],
    native_durations_sec: [3, 5, 10],
    max_native_duration_sec: 10,
    supports_scene_stitching: true,
    supported_fps: [24],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: true,
    supports_reference_images: false,
    max_reference_images: 0,
    supports_character_lock: false,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 14,
    estimated_seconds_per_unit: 30,
    docs_url: "https://pika.art/",
    required_env_var: "PIKA_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false).",
  },
  {
    id: "flux-pro",
    name: "FLUX",
    provider: "Black Forest Labs",
    category: "image",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-image", "image-to-image", "image-editing", "reference-image-generation"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
    image_resolutions: ["1K", "2K", "4K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 4,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 4,
    estimated_seconds_per_unit: 7,
    docs_url: "https://docs.bfl.ml/",
    required_env_var: "BFL_FLUX_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false). Use Pollinations FLUX or Cloudflare FLUX.1 Schnell for free access.",
  },
  {
    id: "stability-sd",
    name: "Stable Diffusion",
    provider: "Stability AI",
    category: "image",
    pricing_tier: "paid",
    paid_provider: true,
    disabled_by_policy: true,
    supported_modes: ["text-to-image", "image-to-image", "image-editing", "image-upscaling", "background-removal"],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
    image_resolutions: ["1K", "2K", "4K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 2,
    supports_character_lock: false,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 3,
    estimated_seconds_per_unit: 6,
    docs_url: "https://platform.stability.ai/docs/api-reference",
    required_env_var: "STABILITY_API_KEY",
    configured: false,
    availability_status: "disabled",
    configuration_hint: "Paid provider disabled by default (ENABLE_PAID_PROVIDERS=false). Use Cloudflare SDXL for free access.",
  },
  {
    id: "local-custom-worker",
    name: "Local / Custom Endpoint",
    provider: "Self-Hosted",
    category: "image",
    pricing_tier: "self-hosted",
    paid_provider: false,
    disabled_by_policy: false,
    supported_modes: [
      "text-to-image",
      "image-to-image",
      "image-editing",
      "image-upscaling",
      "background-removal",
      "reference-image-generation",
    ],
    aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "4:5", "21:9"],
    image_resolutions: ["1K", "2K", "4K"],
    video_resolutions: [],
    native_durations_sec: [],
    max_native_duration_sec: 0,
    supports_scene_stitching: false,
    supported_fps: [],
    supports_negative_prompt: true,
    supports_seed: true,
    supports_audio: false,
    supports_first_last_frame: false,
    supports_reference_images: true,
    max_reference_images: 4,
    supports_character_lock: true,
    consistency_guarantee: "best-effort-model-dependent",
    thinking_levels: ["low", "medium", "high"],
    max_quantity: 4,
    estimated_credits_per_unit: 1,
    estimated_seconds_per_unit: 12,
    docs_url: "/settings",
    required_env_var: "LOCAL_AI_BASE_URL",
    configured: false,
    availability_status: "unconfigured",
    configuration_hint: "Set LOCAL_AI_BASE_URL in services/api/.env.",
  },
];

export interface NavItem {
  label: string;
  href: string;
  badge?: string;
  iconName:
    | "home"
    | "dashboard"
    | "image"
    | "video"
    | "mic"
    | "subtitles"
    | "box"
    | "users"
    | "globe"
    | "clapperboard"
    | "film"
    | "folder"
    | "layers"
    | "history"
    | "cpu"
    | "compass"
    | "creditCard"
    | "settings"
    | "shield"
    | "logIn";
}

export const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "Create",
    items: [
      { label: "Home Workspace", href: "/", iconName: "home" },
      { label: "AI Image", href: "/studio/image", iconName: "image" },
      { label: "AI Video", href: "/studio/video", iconName: "video" },
      { label: "Merge Videos", href: "/studio/editor", iconName: "film" },
      { label: "3D Animation", href: "/studio/3d", badge: "3D", iconName: "box" },
    ],
  },
  {
    group: "Studios",
    items: [
      { label: "Character Studio", href: "/studio/characters", iconName: "users" },
      { label: "Voice Studio", href: "/studio/voice", badge: "TTS", iconName: "mic" },
      { label: "Subtitles & STT", href: "/studio/subtitles", badge: "STT", iconName: "subtitles" },
      { label: "Environment Studio", href: "/studio/environments", iconName: "globe" },
      { label: "AI Story Director", href: "/studio/storyboard", iconName: "clapperboard" },
    ],
  },
  {
    group: "Library & Queue",
    items: [
      { label: "Creator Dashboard", href: "/dashboard", iconName: "dashboard" },
      { label: "My Projects", href: "/projects", iconName: "folder" },
      { label: "Asset Library", href: "/library", iconName: "layers" },
      { label: "Generation History", href: "/history", iconName: "history" },
      { label: "Render Queue", href: "/queue", iconName: "cpu" },
      { label: "Explore Styles", href: "/explore", iconName: "compass" },
    ],
  },
  {
    group: "Account",
    items: [
      { label: "Subscription & Credits", href: "/billing", iconName: "creditCard" },
      { label: "Settings", href: "/settings", iconName: "settings" },
      { label: "Admin", href: "/admin", iconName: "shield" },
      { label: "Sign In", href: "/auth", iconName: "logIn" },
    ],
  },
];
