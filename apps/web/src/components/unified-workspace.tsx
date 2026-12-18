"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertCircle,
  Box,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Film,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Mic,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Users,
  Video,
  Volume2,
  Wallet,
  Wand2,
} from "lucide-react";
import {
  CAMERA_PRESETS,
  FALLBACK_MODEL_CATALOG,
  FRAME_RATES,
  THINKING_LEVELS,
  VIDEO_DURATIONS,
  VISUAL_STYLES,
  type AspectRatio,
  type ExplabsProviderStatus,
  type FrameRate,
  type ImageGenerationMode,
  type ImageResolution,
  type ModeAvailability,
  type PrimaryWorkspaceMode,
  type ProviderModelCapability,
  type ThinkingLevel,
  type VideoGenerationMode,
  type VideoResolution,
  type VisualStylePreset,
} from "@/lib/studio-data";
import { StyleThumbnailArtwork } from "@/components/studio-icons";

export type CreationModeTab =
  | "prompt-to-image"
  | "prompt-to-video"
  | "image-to-image"
  | "image-to-video";

const CREATION_TABS: {
  id: CreationModeTab;
  label: string;
  primaryMode: PrimaryWorkspaceMode;
  subMode: ImageGenerationMode | VideoGenerationMode;
  icon: typeof ImageIcon;
  placeholder: string;
}[] = [
  {
    id: "prompt-to-image",
    label: "Prompt-to-Image",
    primaryMode: "image",
    subMode: "text-to-image",
    icon: ImageIcon,
    placeholder: "Describe the image you want to create — subject, lighting, mood, lens...",
  },
  {
    id: "prompt-to-video",
    label: "Prompt-to-Video",
    primaryMode: "video",
    subMode: "text-to-video",
    icon: Video,
    placeholder: "Describe the video scene, action, camera movement, and atmosphere...",
  },
  {
    id: "image-to-image",
    label: "Image-to-Image",
    primaryMode: "image",
    subMode: "image-to-image",
    icon: Layers,
    placeholder: "Describe how to transform, restyle, or reimagine your uploaded reference image...",
  },
  {
    id: "image-to-video",
    label: "Image-to-Video",
    primaryMode: "video",
    subMode: "image-to-video",
    icon: Film,
    placeholder: "Describe how your reference image (or first/last frames) should animate...",
  },
];

const COMPOSER_ASPECT_RATIOS: AspectRatio[] = ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"];
const COMPOSER_IMAGE_RES: ImageResolution[] = ["1K", "2K", "4K"];
const COMPOSER_VIDEO_RES: VideoResolution[] = ["720p", "1080p", "4K"];

interface SavedCharacterSummary {
  id: string;
  name: string;
  outfit: string;
  consistency_locked: boolean;
}

interface SavedEnvironmentSummary {
  id: string;
  name: string;
  prompt_suffix: string;
  consistency_locked: boolean;
}

interface GenerationRecord {
  id: string;
  primary_mode: string;
  status: string;
  progress_pct: number | null;
  stage: string;
  error?: string | null;
  output_asset_ids: string[];
  stitch_plan: { scene_index: number; duration_sec: number; transition: string; continuity_note: string }[];
  model_id: string;
  prompt: string;
  actual_cost_usd?: number | null;
}

interface UploadedRefState {
  assetId: string;
  name: string;
  previewUrl: string;
}

interface UnifiedWorkspaceProps {
  initialPrimaryMode?: PrimaryWorkspaceMode;
  initialSubMode?: ImageGenerationMode | VideoGenerationMode;
  initialCreationTab?: CreationModeTab;
  showQuickModeLinks?: boolean;
  onGenerationCreated?: () => void;
}

function resolveInitialTab(
  initialCreationTab?: CreationModeTab,
  initialPrimaryMode?: PrimaryWorkspaceMode,
  initialSubMode?: ImageGenerationMode | VideoGenerationMode
): CreationModeTab {
  if (initialCreationTab) return initialCreationTab;
  if (initialSubMode === "image-to-image") return "image-to-image";
  if (initialSubMode === "image-to-video" || initialSubMode === "first-last-frame") {
    return "image-to-video";
  }
  if (initialPrimaryMode === "video") return "prompt-to-video";
  return "prompt-to-image";
}

export function UnifiedWorkspace({
  initialPrimaryMode = "image",
  initialSubMode,
  initialCreationTab,
  showQuickModeLinks = true,
  onGenerationCreated,
}: UnifiedWorkspaceProps) {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  const [activeTab, setActiveTab] = useState<CreationModeTab>(() =>
    resolveInitialTab(initialCreationTab, initialPrimaryMode, initialSubMode)
  );
  const currentTabMeta = CREATION_TABS.find((t) => t.id === activeTab) ?? CREATION_TABS[0];
  const primaryMode = currentTabMeta.primaryMode;

  const [models, setModels] = useState<ProviderModelCapability[]>(FALLBACK_MODEL_CATALOG);
  const [modeAvailability, setModeAvailability] = useState<ModeAvailability[]>([]);
  const [explabsStatus, setExplabsStatus] = useState<ExplabsProviderStatus | null>(null);
  const [refreshingProvider, setRefreshingProvider] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>(
    primaryMode === "video" ? "Experiential Labs" : "all"
  );
  const [selectedModelId, setSelectedModelId] = useState<string>(
    primaryMode === "image" ? "pollinations-flux" : "grok-imagine-video-1.5-lite"
  );
  const [characters, setCharacters] = useState<SavedCharacterSummary[]>([]);
  const [environments, setEnvironments] = useState<SavedEnvironmentSummary[]>([]);

  // Essential Composer State
  const [prompt, setPrompt] = useState("");
  const [llmProvider, setLlmProvider] = useState<"auto" | "gemini" | "groq">("auto");
  const [enhancing, setEnhancing] = useState(false);
  const [enhanceMethod, setEnhanceMethod] = useState<string | null>(null);
  const [enhanceErr, setEnhanceErr] = useState<string | null>(null);
  const [styleId, setStyleId] = useState<string>("cinematic-realistic");
  const [customStyles, setCustomStyles] = useState<VisualStylePreset[]>([]);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");
  const [imageResolution, setImageResolution] = useState<ImageResolution>("2K");
  const [videoResolution, setVideoResolution] = useState<VideoResolution>("1080p");
  const [durationSec, setDurationSec] = useState<number>(5);
  const [customDuration, setCustomDuration] = useState(false);
  const [quantity, setQuantity] = useState<number>(1);

  // Reference / First & Last Frame Uploads (persisted to backend)
  const [refUpload, setRefUpload] = useState<UploadedRefState | null>(null);
  const [lastFrameUpload, setLastFrameUpload] = useState<UploadedRefState | null>(null);
  const [useFirstLastFrames, setUseFirstLastFrames] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<"ref" | "last" | null>(null);
  const [dragOverRef, setDragOverRef] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  // Expandable Advanced Settings Panel
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [negativePrompt, setNegativePrompt] = useState("");
  const [seed, setSeed] = useState<number>(482910);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>("medium");
  const [imageStrength, setImageStrength] = useState<number>(68);
  const [motionStrength, setMotionStrength] = useState<number>(65);
  const [fps, setFps] = useState<FrameRate>(24);
  const [cameraId, setCameraId] = useState<string>("static");
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>("");
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<string>("");
  const [characterLock, setCharacterLock] = useState<boolean>(true);

  // Audio & Dialogue settings (Video)
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [dialogueText, setDialogueText] = useState<string>("");
  const [dialogueLanguage, setDialogueLanguage] = useState<string>("English");

  // Live Generation state
  const [submitting, setSubmitting] = useState(false);
  const [activeGen, setActiveGen] = useState<GenerationRecord | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem("studio3d-custom-styles");
    if (saved) {
      try {
        setCustomStyles(JSON.parse(saved));
      } catch {
        // ignore
      }
    }
  }, []);

  const loadModelsCatalog = useCallback(() => {
    fetch(`${apiBase}/api/v1/models?include_unconfigured=true`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.models?.length) setModels(d.models);
        if (Array.isArray(d?.mode_availability)) setModeAvailability(d.mode_availability);
        if (d?.provider_statuses?.explabs) setExplabsStatus(d.provider_statuses.explabs);
      })
      .catch(() => {});
  }, [apiBase]);

  const handleRefreshExplabs = useCallback(async () => {
    setRefreshingProvider(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/providers/explabs/status?refresh=true`);
      if (res.ok) setExplabsStatus(await res.json());
      loadModelsCatalog();
    } catch {
      // ignore
    } finally {
      setRefreshingProvider(false);
    }
  }, [apiBase, loadModelsCatalog]);

  useEffect(() => {
    loadModelsCatalog();

    fetch(`${apiBase}/api/v1/characters`)
      .then((r) => (r.ok ? r.json() : null))
      .then((list) => {
        if (Array.isArray(list)) setCharacters(list);
      })
      .catch(() => {});

    fetch(`${apiBase}/api/v1/environments`)
      .then((r) => (r.ok ? r.json() : null))
      .then((list) => {
        if (Array.isArray(list)) setEnvironments(list);
      })
      .catch(() => {});
  }, [apiBase, loadModelsCatalog]);

  const effectiveSubMode: ImageGenerationMode | VideoGenerationMode =
    activeTab === "image-to-video" && useFirstLastFrames && lastFrameUpload
      ? "first-last-frame"
      : currentTabMeta.subMode;

  const modeCompatibleModels = useMemo(() => {
    return models.filter(
      (m) =>
        m.category !== "3d-native" &&
        m.category !== "audio" &&
        m.category !== "subtitle" &&
        (m.supported_modes.includes(effectiveSubMode) ||
          m.supported_modes.includes(currentTabMeta.subMode))
    );
  }, [models, effectiveSubMode, currentTabMeta.subMode]);

  const providerOptions = useMemo(() => {
    const unique = Array.from(new Set(modeCompatibleModels.map((m) => m.provider)));
    return unique.sort((a, b) => {
      if (a === "Experiential Labs") return -1;
      if (b === "Experiential Labs") return 1;
      return a.localeCompare(b);
    });
  }, [modeCompatibleModels]);

  useEffect(() => {
    if (selectedProvider !== "all" && !providerOptions.includes(selectedProvider)) {
      if (primaryMode === "video" && providerOptions.includes("Experiential Labs")) {
        setSelectedProvider("Experiential Labs");
      } else {
        setSelectedProvider("all");
      }
    }
  }, [providerOptions, selectedProvider, primaryMode]);

  const compatibleModels = useMemo(() => {
    if (selectedProvider === "all") return modeCompatibleModels;
    const filtered = modeCompatibleModels.filter((m) => m.provider === selectedProvider);
    return filtered.length > 0 ? filtered : modeCompatibleModels;
  }, [modeCompatibleModels, selectedProvider]);

  useEffect(() => {
    if (!compatibleModels.some((m) => m.id === selectedModelId)) {
      const preferred =
        compatibleModels.find((m) => m.configured && !m.disabled_by_policy) ??
        compatibleModels.find((m) => m.provider_connected || m.configured) ??
        compatibleModels[0];
      if (preferred) setSelectedModelId(preferred.id);
    }
  }, [compatibleModels, selectedModelId]);

  const selectedModel = useMemo(
    () => compatibleModels.find((m) => m.id === selectedModelId) ?? compatibleModels[0] ?? models[0],
    [compatibleModels, selectedModelId, models]
  );

  // Dynamically clamp options based on actual selected model capabilities
  useEffect(() => {
    if (!selectedModel) return;
    if (!selectedModel.aspect_ratios.includes(aspectRatio) && selectedModel.aspect_ratios[0]) {
      setAspectRatio(selectedModel.aspect_ratios[0]);
    }
    if (
      primaryMode === "image" &&
      selectedModel.image_resolutions.length > 0 &&
      !selectedModel.image_resolutions.includes(imageResolution)
    ) {
      setImageResolution(selectedModel.image_resolutions[0]);
    }
    if (
      primaryMode === "video" &&
      selectedModel.video_resolutions.length > 0 &&
      !selectedModel.video_resolutions.includes(videoResolution)
    ) {
      setVideoResolution(selectedModel.video_resolutions[0]);
    }
    if (
      primaryMode === "video" &&
      selectedModel.native_durations_sec.length > 0 &&
      !selectedModel.supports_scene_stitching &&
      !selectedModel.native_durations_sec.includes(durationSec)
    ) {
      setDurationSec(selectedModel.native_durations_sec[0]);
    }
    if (
      primaryMode === "video" &&
      selectedModel.supported_fps.length > 0 &&
      !selectedModel.supported_fps.includes(fps)
    ) {
      setFps(selectedModel.supported_fps[0]);
    }
    if (!selectedModel.supports_first_last_frame && useFirstLastFrames) {
      setUseFirstLastFrames(false);
    }
    if (selectedModel.max_quantity > 0 && quantity > selectedModel.max_quantity) {
      setQuantity(selectedModel.max_quantity);
    }
    if (
      selectedModel.thinking_levels.length > 0 &&
      !selectedModel.thinking_levels.includes(thinkingLevel)
    ) {
      setThinkingLevel(selectedModel.thinking_levels[0]);
    }
  }, [
    selectedModel,
    primaryMode,
    aspectRatio,
    imageResolution,
    videoResolution,
    durationSec,
    fps,
    useFirstLastFrames,
    quantity,
    thinkingLevel,
  ]);

  // Poll active generation job
  useEffect(() => {
    if (!activeGen || !["queued", "processing", "running"].includes(activeGen.status)) return;
    const timer = setInterval(async () => {
      const res = await fetch(`${apiBase}/api/v1/generations/${activeGen.id}`);
      if (res.ok) {
        const updated: GenerationRecord = await res.json();
        setActiveGen(updated);
        if (updated.status === "completed") onGenerationCreated?.();
      }
    }, 900);
    return () => clearInterval(timer);
  }, [activeGen, apiBase, onGenerationCreated]);

  const allStyles = useMemo(() => [...VISUAL_STYLES, ...customStyles], [customStyles]);
  const selectedStyle = allStyles.find((s) => s.id === styleId);
  const selectedCamera = CAMERA_PRESETS.find((c) => c.id === cameraId);
  const selectedCharacter = characters.find((c) => c.id === selectedCharacterId);
  const selectedEnvironment = environments.find((e) => e.id === selectedEnvironmentId);

  const stitchSegments = useMemo(() => {
    if (primaryMode !== "video" || !selectedModel) return [];
    const maxNative = selectedModel.max_native_duration_sec || 5;
    if (durationSec <= maxNative) return [];
    const out: { index: number; sec: number }[] = [];
    let rem = durationSec;
    let idx = 1;
    while (rem > 0) {
      const c = Math.min(maxNative, rem);
      out.push({ index: idx, sec: c });
      rem -= c;
      idx += 1;
    }
    return out;
  }, [primaryMode, selectedModel, durationSec]);

  const handleUploadReference = async (file: File | undefined, slot: "ref" | "last") => {
    if (!file) return;
    setUploadErr(null);
    setUploadingSlot(slot);
    try {
      const form = new FormData();
      form.append("files", file);
      form.append("source_type", "upload");
      const res = await fetch(`${apiBase}/api/v1/editor/media/upload`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Reference upload failed" }));
        throw new Error(err.detail || "Reference upload failed");
      }
      const list = await res.json();
      const uploaded = list[0];
      const next: UploadedRefState = {
        assetId: uploaded.id,
        name: uploaded.filename,
        previewUrl: `${apiBase}${uploaded.media_url}`,
      };
      if (slot === "ref") setRefUpload(next);
      else setLastFrameUpload(next);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleEnhancePrompt = async () => {
    if (!prompt.trim()) return;
    setEnhancing(true);
    setEnhanceErr(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/prompts/enhance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          mode: effectiveSubMode,
          style_name: selectedStyle?.name || "Cinematic Realistic",
          camera_name: selectedCamera?.name || "Static Camera",
          llm_provider: llmProvider,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setPrompt(data.enhanced_prompt);
        setEnhanceMethod(data.method);
      } else {
        const err = await res.json().catch(() => ({ detail: "Prompt enhance failed" }));
        setEnhanceErr(err.detail || "Prompt enhance failed");
      }
    } finally {
      setEnhancing(false);
    }
  };

  const handleCancelActiveGen = async () => {
    if (!activeGen) return;
    const res = await fetch(`${apiBase}/api/v1/generations/${activeGen.id}/cancel`, {
      method: "POST",
    });
    if (res.ok) setActiveGen(await res.json());
  };

  const handleSubmit = useCallback(async () => {
    if (!prompt.trim() || !selectedModel) return;
    setSubmitting(true);
    setSavedNotice(null);
    try {
      const compiledPrompt = [
        prompt.trim(),
        selectedStyle ? selectedStyle.promptSuffix : "",
        primaryMode === "video" && selectedCamera ? selectedCamera.videoPromptInstruction : "",
        primaryMode === "video" && audioEnabled && dialogueText.trim()
          ? `Dialogue (${dialogueLanguage}): "${dialogueText.trim()}"`
          : "",
        selectedCharacter && characterLock
          ? `Character ${selectedCharacter.name} (${selectedCharacter.id}): ${selectedCharacter.outfit}`
          : "",
        selectedEnvironment
          ? `Environment ${selectedEnvironment.name} (${selectedEnvironment.id}): ${selectedEnvironment.prompt_suffix}`
          : "",
      ]
        .filter(Boolean)
        .join(". ");

      const isExplabsSelected = selectedModel.provider === "Experiential Labs";
      const res = await fetch(`${apiBase}/api/v1/generations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          primary_mode: primaryMode,
          sub_mode: effectiveSubMode,
          model_id: selectedModel.id,
          prompt: compiledPrompt,
          negative_prompt: selectedModel.supports_negative_prompt ? negativePrompt : "",
          aspect_ratio: aspectRatio,
          resolution: primaryMode === "image" ? imageResolution : videoResolution,
          duration_sec: durationSec,
          fps: selectedModel.supported_fps.length > 0 ? fps : 24,
          thinking_level:
            selectedModel.thinking_levels.length > 0 ? thinkingLevel : "low",
          quantity: primaryMode === "image" ? quantity : 1,
          seed: selectedModel.supports_seed ? seed : 0,
          character_id: selectedModel.supports_character_lock ? selectedCharacterId || null : null,
          settings: isExplabsSelected
            ? {
                reference_asset_id:
                  effectiveSubMode === "image-to-video" ? refUpload?.assetId || null : null,
              }
            : {
                image_strength: imageStrength,
                motion_strength: motionStrength,
                camera: cameraId,
                style: styleId,
                character_lock: characterLock,
                audio_enabled: audioEnabled,
                dialogue: dialogueText,
                dialogue_language: dialogueLanguage,
                reference_asset_id: refUpload?.assetId || null,
                last_frame_asset_id: useFirstLastFrames ? lastFrameUpload?.assetId || null : null,
              },
        }),
      });
      if (res.ok) {
        const record: GenerationRecord = await res.json();
        setActiveGen(record);
        onGenerationCreated?.();
      }
    } finally {
      setSubmitting(false);
    }
  }, [
    prompt,
    selectedModel,
    selectedStyle,
    primaryMode,
    selectedCamera,
    audioEnabled,
    dialogueText,
    dialogueLanguage,
    selectedCharacter,
    characterLock,
    apiBase,
    effectiveSubMode,
    negativePrompt,
    aspectRatio,
    imageResolution,
    videoResolution,
    durationSec,
    fps,
    thinkingLevel,
    quantity,
    seed,
    selectedCharacterId,
    imageStrength,
    motionStrength,
    cameraId,
    styleId,
    refUpload,
    useFirstLastFrames,
    lastFrameUpload,
    onGenerationCreated,
  ]);

  const handleRegenerate = async () => {
    if (!activeGen) return;
    const res = await fetch(`${apiBase}/api/v1/generations/${activeGen.id}/regenerate`, {
      method: "POST",
    });
    if (res.ok) {
      setActiveGen(await res.json());
      onGenerationCreated?.();
    }
  };

  const handleSaveToProject = async () => {
    if (!activeGen) return;
    const res = await fetch(`${apiBase}/api/v1/generations/${activeGen.id}/save-to-project`, {
      method: "POST",
    });
    if (res.ok) {
      const proj = await res.json();
      setSavedNotice(`Saved to project "${proj.name}"`);
      onGenerationCreated?.();
    }
  };

  const needsReference = activeTab === "image-to-image" || activeTab === "image-to-video";
  const missingRefForSubmit = needsReference && !refUpload;
  const activeModeStatus = modeAvailability.find((m) => m.mode === effectiveSubMode)
    ?? modeAvailability.find((m) => m.mode === currentTabMeta.subMode);
  const isExplabsSelected = selectedModel?.provider === "Experiential Labs";
  const showThinking =
    activeTab !== "image-to-image" &&
    selectedModel?.supports_prompt_thinking !== false &&
    (selectedModel?.thinking_levels?.length ?? 0) > 0;

  const estimatedVideoCostUsd = useMemo(() => {
    if (!selectedModel || primaryMode !== "video") return 0;
    const rates = selectedModel.price_per_sec_usd || {};
    const rate = rates[videoResolution] ?? rates.default ?? 0;
    return Number((rate * Math.max(1, durationSec)).toFixed(4));
  }, [selectedModel, primaryMode, videoResolution, durationSec]);

  const explabsBalance =
    explabsStatus?.wallet_balance_usd ?? selectedModel?.wallet_balance_usd ?? null;
  const explabsInsufficientCredits = Boolean(
    isExplabsSelected &&
      explabsStatus?.connected &&
      explabsBalance !== null &&
      (explabsBalance <= 0 || explabsBalance < estimatedVideoCostUsd)
  );
  const isModelUnavailable =
    !selectedModel?.configured ||
    Boolean(selectedModel?.disabled_by_policy) ||
    (isExplabsSelected && (!selectedModel?.can_generate || explabsInsufficientCredits));

  const supportedAspectRatios = useMemo(() => {
    if (selectedModel?.aspect_ratios?.length) return selectedModel.aspect_ratios;
    return COMPOSER_ASPECT_RATIOS;
  }, [selectedModel]);

  const supportedVideoResolutions = useMemo(() => {
    if (selectedModel?.video_resolutions?.length) return selectedModel.video_resolutions;
    return COMPOSER_VIDEO_RES;
  }, [selectedModel]);

  const supportedDurations = useMemo(() => {
    if (selectedModel?.native_durations_sec?.length && !selectedModel.supports_scene_stitching) {
      return selectedModel.native_durations_sec;
    }
    if (selectedModel?.native_durations_sec?.length) {
      return Array.from(
        new Set([...VIDEO_DURATIONS, ...selectedModel.native_durations_sec])
      ).sort((a, b) => a - b);
    }
    return VIDEO_DURATIONS;
  }, [selectedModel]);

  return (
    <div className="space-y-4">
      {/* 4 Creation Modes + Quick Studio Links */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {CREATION_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const tabAvail = modeAvailability.find((m) => m.mode === tab.subMode);
          const tabUnavailable = tabAvail ? !tabAvail.available : tab.primaryMode === "video";
          const tabExplabsConnected =
            tab.primaryMode === "video" && Boolean(explabsStatus?.connected);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setActiveGen(null);
                if (tab.primaryMode === "video" && explabsStatus?.connected) {
                  setSelectedProvider("Experiential Labs");
                } else if (tab.primaryMode === "image" && selectedProvider === "Experiential Labs") {
                  setSelectedProvider("all");
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium border transition-all ${
                active
                  ? "bg-gradient-to-r from-violet-600/30 to-blue-600/30 border-violet-400/60 text-white shadow-sm"
                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? "text-violet-300" : "opacity-75"}`} />
              <span>{tab.label}</span>
              {tabUnavailable && !tabExplabsConnected && (
                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25">
                  Unavailable
                </span>
              )}
              {tabExplabsConnected && !explabsStatus?.can_generate && (
                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                  {explabsStatus?.billing_status === "paid_disabled"
                    ? "Connected • Paid Off"
                    : `$${(explabsStatus?.wallet_balance_usd ?? 0).toFixed(2)} Credits`}
                </span>
              )}
            </button>
          );
        })}

        {showQuickModeLinks && (
          <>
            <Link
              href="/studio/editor"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white hover:border-blue-400/40 transition-colors"
            >
              <Film className="w-3.5 h-3.5 text-blue-400" />
              Merge Videos
            </Link>
            <Link
              href="/studio/3d"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white hover:border-violet-400/40 transition-colors"
            >
              <Box className="w-3.5 h-3.5 text-violet-400" />
              3D Animation
            </Link>
          </>
        )}
      </div>

      {/* Main Composer Card */}
      <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-4">
        {/* Top Bar: Provider Dropdown + Model Selector + Visual Style Quick Pill */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Layers className="w-3.5 h-3.5 text-[#8B5CF6] shrink-0" />
            <select
              value={selectedProvider}
              onChange={(e) => {
                const nextProv = e.target.value;
                setSelectedProvider(nextProv);
                const firstForProv =
                  nextProv === "all"
                    ? modeCompatibleModels[0]
                    : modeCompatibleModels.find((m) => m.provider === nextProv);
                if (firstForProv) setSelectedModelId(firstForProv.id);
              }}
              aria-label="AI Provider"
              className="studio-select px-3 py-1.5 text-xs font-medium"
            >
              <option value="all">All Providers</option>
              {providerOptions.map((prov) => (
                <option key={prov} value={prov}>
                  {prov}
                  {prov === "Experiential Labs" && explabsStatus?.connected ? " (Connected)" : ""}
                </option>
              ))}
            </select>

            <select
              value={selectedModel?.id ?? ""}
              onChange={(e) => setSelectedModelId(e.target.value)}
              aria-label="AI Model"
              className="studio-select px-3 py-1.5 text-xs font-medium max-w-full"
            >
              {compatibleModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.provider === "Experiential Labs"
                    ? `${m.name} (${m.id})${m.pricing_summary ? ` • ${m.pricing_summary}` : ""}`
                    : `${m.name} (${
                        m.disabled_by_policy
                          ? "Paid • Disabled"
                          : !m.configured
                          ? "Key Needed"
                          : m.pricing_tier === "free"
                          ? "Free"
                          : m.pricing_tier === "free-daily-quota"
                          ? "Free Quota • Ready"
                          : "Ready"
                      })`}
                </option>
              ))}
            </select>

            {isExplabsSelected ? (
              <span
                className={`hidden sm:inline-block text-[11px] font-mono px-2 py-0.5 rounded-full border ${
                  explabsStatus?.connected
                    ? "text-emerald-300 bg-emerald-500/10 border-emerald-400/25"
                    : explabsStatus?.auth_status === "auth_failed"
                    ? "text-rose-300 bg-rose-500/10 border-rose-400/25"
                    : "text-amber-300 bg-amber-500/10 border-amber-400/25"
                }`}
              >
                {explabsStatus?.connected
                  ? "Connected"
                  : explabsStatus?.auth_status === "auth_failed"
                  ? "Authentication failed"
                  : "API key missing"}
              </span>
            ) : selectedModel?.disabled_by_policy ? (
              <span className="hidden sm:inline-block text-[11px] font-mono text-rose-300 bg-rose-500/10 border border-rose-400/25 px-2 py-0.5 rounded-full">
                Paid Disabled (Safe Default)
              </span>
            ) : !selectedModel?.configured ? (
              <span className="hidden sm:inline-block text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-400/25 px-2 py-0.5 rounded-full">
                Requires {selectedModel?.required_env_var}
              </span>
            ) : (
              <span className="hidden sm:inline-block text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-2 py-0.5 rounded-full">
                {selectedModel.pricing_tier === "free"
                  ? "Free • Keyless"
                  : selectedModel.pricing_tier === "free-daily-quota"
                  ? "Free Daily Quota"
                  : "Configured"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
            <select
              value={styleId}
              onChange={(e) => setStyleId(e.target.value)}
              aria-label="Visual Style"
              className="studio-select px-3 py-1.5 text-xs"
            >
              {allStyles.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Experiential Labs Dedicated Connection, Pricing & Billing Panel */}
        {isExplabsSelected && (
          <div className="rounded-xl border border-violet-500/30 bg-black/35 px-3.5 py-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-mono text-[11px] border ${
                    explabsStatus?.connected
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                      : explabsStatus?.auth_status === "auth_failed"
                      ? "bg-rose-500/15 text-rose-300 border-rose-400/30"
                      : "bg-amber-500/15 text-amber-300 border-amber-400/30"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      explabsStatus?.connected
                        ? "bg-emerald-400"
                        : explabsStatus?.auth_status === "auth_failed"
                        ? "bg-rose-400"
                        : "bg-amber-400"
                    }`}
                  />
                  {explabsStatus?.connected
                    ? `Connected (${explabsStatus.authorized_video_count} Video Models)`
                    : explabsStatus?.auth_status === "auth_failed"
                    ? "Authentication failed"
                    : "API key missing"}
                </span>

                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] border ${
                    explabsStatus?.billing_status === "ready" && !explabsInsufficientCredits
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                      : explabsStatus?.billing_status === "paid_disabled"
                      ? "bg-amber-500/15 text-amber-200 border-amber-400/30"
                      : "bg-rose-500/15 text-rose-200 border-rose-400/30"
                  }`}
                >
                  {!explabsStatus?.connected
                    ? explabsStatus?.status_label || "Not connected"
                    : !explabsStatus.paid_providers_enabled
                    ? "Paid generation disabled"
                    : explabsInsufficientCredits
                    ? "Insufficient credits"
                    : "Ready to generate"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
                  <Wallet className="w-3.5 h-3.5 text-cyan-400" />
                  Wallet:{" "}
                  <strong className="text-white">
                    {explabsBalance !== null ? `$${explabsBalance.toFixed(2)}` : "--"}
                  </strong>
                </span>

                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  Rate:{" "}
                  <strong className="text-violet-300">
                    {selectedModel?.pricing_summary || "Metered"}
                  </strong>
                </span>

                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  Est. Cost:{" "}
                  <strong className="text-cyan-300">${estimatedVideoCostUsd.toFixed(2)}</strong>
                </span>

                <button
                  type="button"
                  onClick={handleRefreshExplabs}
                  disabled={refreshingProvider}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-lg border border-[var(--border-subtle)] hover:border-violet-400/50 text-[var(--text-secondary)] hover:text-white"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingProvider ? "animate-spin" : ""}`} />
                  Refresh
                </button>

                <a
                  href={selectedModel?.credits_url || explabsStatus?.credits_url || "https://platform.experientiallabs.ai/credits"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-lg bg-violet-600/25 border border-violet-400/40 text-violet-200 hover:bg-violet-600/40"
                >
                  Add Credits <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
              <span>{explabsStatus?.message || selectedModel?.configuration_hint}</span>
              <span className="font-mono text-[10px] text-cyan-300/80">
                Slug: {selectedModel?.id}
              </span>
            </div>
          </div>
        )}

        {/* Clear Availability Notice for non-Experiential blocked providers/modes */}
        {!isExplabsSelected && (isModelUnavailable || (activeModeStatus && !activeModeStatus.available)) && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-medium text-amber-200">
                {selectedModel?.disabled_by_policy
                  ? `${selectedModel.name} is disabled (paid provider policy)`
                  : activeModeStatus && !activeModeStatus.available
                  ? `${currentTabMeta.label} mode is currently unavailable`
                  : `${selectedModel?.name} requires configuration`}
              </div>
              <div className="text-[11px] text-amber-200/85">
                {selectedModel?.configuration_hint || activeModeStatus?.reason} Studio3D prioritizes genuinely free providers and never switches automatically to paid billing.
              </div>
            </div>
          </div>
        )}

        {/* Reference / First & Last Frame Uploads for Image-to-Image and Image-to-Video */}
        {needsReference && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverRef(true);
                }}
                onDragLeave={() => setDragOverRef(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverRef(false);
                  handleUploadReference(e.dataTransfer.files?.[0], "ref");
                }}
                className={`studio-dropzone flex items-center gap-3 p-3 cursor-pointer ${
                  dragOverRef
                    ? "studio-dropzone-active scale-[1.01]"
                    : "hover:border-violet-400/50"
                }`}
              >
                {refUpload ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={refUpload.previewUrl}
                    alt={refUpload.name}
                    className="w-12 h-12 rounded-lg object-cover border border-white/10 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-black/40 border border-white/10 flex items-center justify-center shrink-0">
                    {uploadingSlot === "ref" ? (
                      <Loader2 className="w-4 h-4 text-violet-400 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4 text-violet-400" />
                    )}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">
                    {refUpload
                      ? refUpload.name
                      : activeTab === "image-to-video"
                      ? "Upload Reference / First Frame"
                      : "Upload Reference Image"}
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    PNG, JPG, WEBP • Click to choose
                  </div>
                </div>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => handleUploadReference(e.target.files?.[0], "ref")}
                />
              </label>

              {activeTab === "image-to-video" && selectedModel?.supports_first_last_frame && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3 flex flex-col justify-between gap-2">
                  <label className="flex items-center justify-between text-xs cursor-pointer">
                    <span className="font-medium">First & Last Frame Mode</span>
                    <input
                      type="checkbox"
                      disabled={!selectedModel?.supports_first_last_frame}
                      checked={useFirstLastFrames && Boolean(selectedModel?.supports_first_last_frame)}
                      onChange={(e) => setUseFirstLastFrames(e.target.checked)}
                      className="accent-blue-500"
                    />
                  </label>
                  {useFirstLastFrames && selectedModel?.supports_first_last_frame ? (
                    <label className="inline-flex items-center gap-2 text-[11px] text-blue-300 cursor-pointer hover:underline">
                      <Upload className="w-3.5 h-3.5" />
                      <span className="truncate">
                        {uploadingSlot === "last"
                          ? "Uploading..."
                          : lastFrameUpload
                          ? `Last: ${lastFrameUpload.name}`
                          : "Upload Last Frame Image"}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleUploadReference(e.target.files?.[0], "last")}
                      />
                    </label>
                  ) : (
                    <span className="text-[10px] text-[var(--text-secondary)]">
                      {selectedModel?.supports_first_last_frame
                        ? "Enable to animate cleanly between start & end frames."
                        : `${selectedModel?.name} uses single reference frame animation.`}
                    </span>
                  )}
                </div>
              )}
            </div>
            {uploadErr && <div className="text-xs text-rose-400">{uploadErr}</div>}
          </div>
        )}

        {/* Large Prompt Composer + Responsive Footer Toolbar */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-input)] focus-within:border-[#8B5CF6]/70 focus-within:ring-2 focus-within:ring-[#8B5CF6]/20 transition-all overflow-hidden">
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={currentTabMeta.placeholder}
            className="w-full bg-transparent px-4 pt-3.5 pb-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/65 focus:outline-none resize-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-[var(--border-subtle)] bg-black/15">
            <span className="text-[11px] font-mono text-[var(--text-secondary)]">
              {prompt.length} chars
            </span>
            <div className="flex items-center gap-1.5">
              <select
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value as "auto" | "gemini" | "groq")}
                aria-label="Prompt AI Provider"
                className="studio-select px-2 py-1 text-[11px] font-mono"
              >
                <option value="auto">Auto LLM</option>
                <option value="gemini">Gemini</option>
                <option value="groq">Groq</option>
              </select>
              <button
                type="button"
                disabled={enhancing || !prompt.trim()}
                onClick={handleEnhancePrompt}
                title="Enhance prompt with AI"
                className="studio-btn-secondary px-2.5 py-1 text-[11px] disabled:opacity-40"
              >
                {enhancing ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#8B5CF6]" />
                ) : (
                  <Wand2 className="w-3 h-3 text-[#38BDF8]" />
                )}
                Enhance
              </button>
            </div>
          </div>
        </div>

        {enhanceErr && <div className="text-[11px] text-rose-400">{enhanceErr}</div>}

        {enhanceMethod && (
          <div className="text-[11px] text-[var(--text-secondary)]">
            Prompt enhanced via{" "}
            <span className="font-mono text-blue-300">
              {enhanceMethod === "structured_local_fallback"
                ? "structured local enhancer (add free GROQ_API_KEY or GOOGLE_AI_API_KEY for LLM rewrite)"
                : enhanceMethod}
            </span>
          </div>
        )}

        {/* Essential Controls Bar */}
        <div
          className={`grid grid-cols-2 ${
            showThinking || activeTab === "image-to-image" ? "sm:grid-cols-4" : "sm:grid-cols-3"
          } gap-2.5`}
        >
          <div>
            <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
              Aspect Ratio
            </label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              aria-label="Aspect Ratio"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs font-mono"
            >
              {supportedAspectRatios.map((ar) => (
                <option key={ar} value={ar} disabled={!selectedModel?.aspect_ratios.includes(ar)}>
                  {ar}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
              Resolution
            </label>
            {primaryMode === "image" ? (
              <select
                value={imageResolution}
                onChange={(e) => setImageResolution(e.target.value as ImageResolution)}
                aria-label="Image Resolution"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs font-mono"
              >
                {COMPOSER_IMAGE_RES.map((r) => (
                  <option
                    key={r}
                    value={r}
                    disabled={!selectedModel?.image_resolutions.includes(r)}
                  >
                    {r}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={videoResolution}
                onChange={(e) => setVideoResolution(e.target.value as VideoResolution)}
                aria-label="Video Resolution"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs font-mono"
              >
                {supportedVideoResolutions.map((r) => (
                  <option
                    key={r}
                    value={r}
                    disabled={!selectedModel?.video_resolutions.includes(r)}
                  >
                    {r}
                  </option>
                ))}
              </select>
            )}
          </div>

          {primaryMode === "video" ? (
            <div>
              <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                Duration
              </label>
              {!customDuration ? (
                <select
                  value={durationSec}
                  onChange={(e) => {
                    if (e.target.value === "custom") setCustomDuration(true);
                    else setDurationSec(Number(e.target.value));
                  }}
                  aria-label="Duration"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs font-mono"
                >
                  {supportedDurations.map((sec) => (
                    <option
                      key={sec}
                      value={sec}
                      disabled={
                        !selectedModel?.supports_scene_stitching &&
                        !(selectedModel?.native_durations_sec || []).includes(sec)
                      }
                    >
                      {sec}s
                      {selectedModel?.supports_scene_stitching &&
                      sec > (selectedModel?.max_native_duration_sec || 0)
                        ? " (stitched)"
                        : ""}
                    </option>
                  ))}
                  {selectedModel?.supports_scene_stitching && (
                    <option value="custom">Custom...</option>
                  )}
                </select>
              ) : (
                <div className="flex gap-1">
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={durationSec}
                    onChange={(e) => setDurationSec(Math.max(1, Number(e.target.value) || 5))}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setCustomDuration(false)}
                    className="px-2 rounded-xl border border-[var(--border-subtle)] text-[10px]"
                  >
                    List
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                Quantity
              </label>
              <select
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs font-mono"
              >
                {[1, 2, 3, 4].map((q) => (
                  <option key={q} value={q} disabled={q > (selectedModel?.max_quantity ?? 4)}>
                    x{q}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeTab === "image-to-image" ? (
            <div>
              <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                Image Strength
              </label>
              <div className="flex items-center gap-2 h-8 px-2 rounded-xl border border-[var(--border-subtle)] bg-black/35">
                <input
                  type="range"
                  min={10}
                  max={95}
                  value={imageStrength}
                  onChange={(e) => setImageStrength(Number(e.target.value))}
                  className="w-full accent-violet-500"
                />
                <span className="font-mono text-[11px]">{imageStrength}%</span>
              </div>
            </div>
          ) : showThinking ? (
            <div>
              <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                Thinking
              </label>
              <select
                value={thinkingLevel}
                onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevel)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs"
              >
                {THINKING_LEVELS.map((t) => (
                  <option
                    key={t.id}
                    value={t.id}
                    disabled={!(selectedModel?.thinking_levels ?? []).includes(t.id)}
                  >
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {/* Multi-Scene Stitching Notice */}
        {stitchSegments.length > 0 && (
          <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2 text-xs text-blue-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              {selectedModel?.name} supports up to {selectedModel?.max_native_duration_sec}s natively — planning{" "}
              <strong>{stitchSegments.length}-scene stitching</strong>:
            </span>
            <span className="font-mono text-[11px]">
              {stitchSegments.map((s) => `S${s.index}:${s.sec}s`).join(" → ")}
            </span>
          </div>
        )}

        {/* Action Row: Expandable Advanced Settings + Generate */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="studio-btn-secondary px-3 py-2 text-xs"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#8B5CF6]" />
            <span>Advanced Settings</span>
            {advancedOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            disabled={submitting || !prompt.trim() || missingRefForSubmit || isModelUnavailable}
            onClick={handleSubmit}
            className="studio-btn-primary px-5 py-2.5 text-xs"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>
              {isExplabsSelected && !explabsStatus?.connected
                ? `Experiential Labs: ${explabsStatus?.status_label ?? "API key missing"}`
                : selectedModel?.disabled_by_policy
                ? "Paid Generation Disabled (Safe Default)"
                : explabsInsufficientCredits
                ? `Insufficient Credits ($${(explabsBalance ?? 0).toFixed(2)} • Need $${estimatedVideoCostUsd.toFixed(2)})`
                : !selectedModel?.configured
                ? `Key Needed (${selectedModel?.required_env_var ?? "Key Needed"})`
                : missingRefForSubmit
                ? "Upload Reference Image First"
                : isExplabsSelected
                ? `Generate (${currentTabMeta.label} • Est. $${estimatedVideoCostUsd.toFixed(2)})`
                : `Generate (${currentTabMeta.label})`}
            </span>
          </button>
        </div>

        {/* Expandable Advanced Settings Panel */}
        <AnimatePresence initial={false}>
          {advancedOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="pt-4 border-t border-[var(--border-subtle)] space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  {selectedModel?.supports_negative_prompt && (
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                        Negative Prompt
                      </label>
                      <input
                        type="text"
                        value={negativePrompt}
                        onChange={(e) => setNegativePrompt(e.target.value)}
                        placeholder="blurry, watermark, distorted..."
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs"
                      />
                    </div>
                  )}

                  {selectedModel?.supports_seed && (
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                        Seed
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          value={seed}
                          onChange={(e) => setSeed(Number(e.target.value) || 0)}
                          className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-3 py-2 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setSeed(Math.floor(Math.random() * 999999))}
                          className="p-2 rounded-xl border border-[var(--border-subtle)] hover:border-violet-400/50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {primaryMode === "video" && (
                    <>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                          Camera Movement
                        </label>
                        <div className="flex items-center gap-1.5">
                          <Camera className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          <select
                            value={cameraId}
                            onChange={(e) => setCameraId(e.target.value)}
                            className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
                          >
                            {CAMERA_PRESETS.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {(selectedModel?.supported_fps?.length ?? 0) > 0 && (
                        <div>
                          <label className="block text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-1">
                            Frame Rate
                          </label>
                          <select
                            value={fps}
                            onChange={(e) => setFps(Number(e.target.value) as FrameRate)}
                            className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs font-mono"
                          >
                            {FRAME_RATES.map((rate) => (
                              <option
                                key={rate}
                                value={rate}
                                disabled={!selectedModel?.supported_fps.includes(rate)}
                              >
                                {rate} FPS
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Motion Strength, Character Consistency, Audio & Dialogue (shown only when supported) */}
                {(!isExplabsSelected || selectedModel?.supports_audio || selectedModel?.supports_character_lock) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {primaryMode === "video" && (!isExplabsSelected || selectedModel?.supports_audio) && (
                    <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3">
                      {!isExplabsSelected && (
                        <div>
                          <div className="flex justify-between mb-1">
                            <span className="text-[var(--text-secondary)]">Motion Strength</span>
                            <span className="font-mono">{motionStrength}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={motionStrength}
                            onChange={(e) => setMotionStrength(Number(e.target.value))}
                            className="w-full accent-violet-500"
                          />
                        </div>
                      )}

                      {selectedModel?.supports_audio && (
                        <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                          <label className="flex items-center justify-between cursor-pointer">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Volume2 className="w-3.5 h-3.5 text-blue-400" />
                              Audio & Dialogue Generation
                            </span>
                            <input
                              type="checkbox"
                              checked={audioEnabled}
                              onChange={(e) => setAudioEnabled(e.target.checked)}
                              className="accent-blue-500"
                            />
                          </label>
                          {audioEnabled && (
                            <div className="grid grid-cols-3 gap-2">
                              <select
                                value={dialogueLanguage}
                                onChange={(e) => setDialogueLanguage(e.target.value)}
                                className="rounded-lg border border-[var(--border-subtle)] bg-black/35 px-2 py-1.5 text-xs"
                              >
                                <option value="English">English</option>
                                <option value="Hindi">Hindi</option>
                                <option value="Marathi">Marathi</option>
                                <option value="Hinglish">Hinglish</option>
                              </select>
                              <div className="col-span-2 flex items-center gap-1.5">
                                <Mic className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                                <input
                                  type="text"
                                  value={dialogueText}
                                  onChange={(e) => setDialogueText(e.target.value)}
                                  placeholder="Optional character dialogue line..."
                                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-black/35 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedModel?.supports_character_lock && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Users className="w-3.5 h-3.5 text-violet-400" />
                        Character Consistency
                      </span>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                        <input
                          type="checkbox"
                          checked={characterLock}
                          onChange={(e) => setCharacterLock(e.target.checked)}
                          className="accent-violet-500"
                        />
                        <Lock className="w-3 h-3 text-violet-400" />
                        Lock
                      </label>
                    </div>
                    <select
                      value={selectedCharacterId}
                      onChange={(e) => setSelectedCharacterId(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
                    >
                      <option value="">None (Free prompt)</option>
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.id})
                        </option>
                      ))}
                    </select>
                    <select
                      value={selectedEnvironmentId}
                      onChange={(e) => setSelectedEnvironmentId(e.target.value)}
                      aria-label="Environment Memory"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-black/35 px-2.5 py-2 text-xs"
                    >
                      <option value="">Environment: Free prompt</option>
                      {environments.map((env) => (
                        <option key={env.id} value={env.id}>
                          Env: {env.name} ({env.id})
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Best-effort appearance lock for cloud AI; deterministic asset reuse in 3D Animation Studio.
                    </p>
                  </div>
                  )}
                </div>
                )}

                {/* Original Artwork Visual Style Gallery */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-violet-400" />
                    Visual Style Library
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
                    {allStyles.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setStyleId(st.id)}
                        className={`rounded-xl p-1.5 border text-left transition-colors ${
                          styleId === st.id
                            ? "border-violet-500 bg-violet-500/15"
                            : "border-[var(--border-subtle)] hover:border-blue-400/40"
                        }`}
                      >
                        <StyleThumbnailArtwork style={st} className="w-full h-10" />
                        <div className="mt-1 text-[10px] font-medium truncate">{st.name}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Real Execution Status / Preview / Export / Direct Merge Link */}
      {activeGen && (
        <div className="glass-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              {activeGen.status === "completed" ? (
                <CheckCircle2 className="w-4 h-4 text-blue-400" />
              ) : ["configuration_required", "failed", "quota_exhausted", "cancelled"].includes(
                  activeGen.status
                ) ? (
                <AlertCircle className="w-4 h-4 text-amber-400" />
              ) : (
                <Loader2 className="w-4 h-4 text-violet-400 animate-spin" />
              )}
              <span className="font-semibold">{activeGen.stage}</span>
              <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                {activeGen.id}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {["queued", "processing", "running"].includes(activeGen.status) && (
                <button
                  type="button"
                  onClick={handleCancelActiveGen}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-rose-400/40 text-rose-300"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={handleRegenerate}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border border-[var(--border-subtle)] hover:border-violet-400/50"
              >
                <RefreshCw className="w-3 h-3" /> Regenerate
              </button>
              {activeGen.status === "completed" && (
                <button
                  type="button"
                  onClick={handleSaveToProject}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs bg-violet-600 text-white"
                >
                  <FolderPlus className="w-3 h-3" /> Save to Project
                </button>
              )}
            </div>
          </div>

          {["queued", "processing", "running"].includes(activeGen.status) && (
            <div className="studio-progress-track w-full">
              {activeGen.progress_pct !== null ? (
                <div
                  className="studio-progress-fill"
                  style={{ width: `${activeGen.progress_pct}%` }}
                />
              ) : (
                <div className="studio-progress-indeterminate" />
              )}
            </div>
          )}

          {activeGen.error && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
              <div className="font-semibold">
                {activeGen.status === "quota_exhausted"
                  ? "Free API Quota / Cooldown Active"
                  : activeGen.status === "failed"
                  ? "Generation Failed"
                  : "Provider Configuration Required"}
              </div>
              <p>{activeGen.error}</p>
            </div>
          )}

          {savedNotice && <div className="text-xs text-blue-300">{savedNotice}</div>}

          {activeGen.status === "completed" && activeGen.output_asset_ids.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {activeGen.output_asset_ids.map((aid) => (
                <div
                  key={aid}
                  className="rounded-xl border border-[var(--border-subtle)] overflow-hidden bg-black/40"
                >
                  {activeGen.primary_mode === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`${apiBase}/api/v1/editor/media/${aid}/file`}
                      alt="Generated output"
                      className="w-full max-h-72 object-contain"
                    />
                  ) : (
                    <video
                      src={`${apiBase}/api/v1/editor/media/${aid}/file`}
                      controls
                      className="w-full max-h-72"
                    />
                  )}
                  <div className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <a
                        href={`${apiBase}/api/v1/editor/media/${aid}/file`}
                        download
                        className="inline-flex items-center gap-1 text-xs text-blue-400 hover:underline"
                      >
                        <Download className="w-3.5 h-3.5" /> Download MP4
                      </a>
                      {typeof activeGen.actual_cost_usd === "number" && (
                        <span className="font-mono text-[11px] text-cyan-300">
                          Cost: ${activeGen.actual_cost_usd.toFixed(4)}
                        </span>
                      )}
                    </div>
                    {activeGen.primary_mode === "video" && (
                      <Link
                        href={`/studio/editor?addAssetId=${aid}`}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium bg-blue-600/20 text-blue-300 border border-blue-400/35 hover:bg-blue-600/30"
                      >
                        <Film className="w-3.5 h-3.5" /> Add to Video Merge Studio
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
