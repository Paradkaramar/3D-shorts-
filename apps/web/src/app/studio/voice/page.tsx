"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Save,
  Scissors,
  Sliders,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Upload,
  UserCheck,
  Volume2,
  XCircle,
} from "lucide-react";
import { StudioShell } from "@/components/studio-shell";
import { VoiceWaveformCanvas } from "@/components/voice-waveform-canvas";
import { useToast } from "@/components/toast-provider";
import { formatBytes } from "@/lib/editor-types";

type CreationMode = "generate" | "upload" | "record";

interface VoiceItem {
  id: string;
  model_id: string;
  name: string;
  language: string;
  supports_hinglish: boolean;
  gender: string;
  provider: string;
  license_label: string;
  commercial_ok: boolean;
  configured: boolean;
  cached_locally: boolean;
  notes: string;
}

interface CharacterItem {
  id: string;
  name: string;
  voice_language: string;
  voice_profile: string;
  voice_id?: string;
  voice_speed?: number;
  voice_pitch_st?: number;
  voice_clip_ids?: string[];
  version: number;
}

interface ProjectItem {
  id: string;
  name: string;
}

interface VoiceJobRecord {
  id: string;
  primary_mode: string;
  sub_mode: string;
  model_id: string;
  provider: string;
  prompt: string;
  status: string;
  progress_pct: number | null;
  stage: string;
  error?: string | null;
  output_asset_ids: string[];
  character_id?: string | null;
  settings?: {
    voice_id?: string;
    voice_name?: string;
    language?: string;
    speed?: number;
    pitch_st?: number;
    output_format?: string;
    license_label?: string;
    commercial_ok?: boolean;
  };
  created_at: string;
}

interface VoiceLibraryClip {
  id: string;
  asset_id: string;
  title: string;
  source_mode: "ai_tts" | "upload" | "recording" | "edited";
  character_id?: string | null;
  character_name?: string | null;
  duration_sec: number;
  format: string;
  waveform_peaks: number[];
  notes: string;
  media_url: string;
  file_size_bytes: number;
  filename: string;
  created_at: string;
}

const SAMPLE_LINES: Record<string, string> = {
  English:
    "Welcome to Studio3D AI. Every frame, voiceover, and 3D camera move stays locked to your creative vision.",
  Hindi: "नमस्ते! स्टूडियो थ्री डी एआई में आपका स्वागत है। आज हम एक शानदार एनिमेटेड कहानी तैयार करेंगे।",
  Marathi: "नमस्कार! स्टुडिओ थ्री डी एआय मध्ये तुमचे स्वागत आहे. चला एकत्र एक सुंदर गोष्ट तयार करूया.",
  Hinglish: "Namaste creators! Aaj hum Studio3D AI mein ek next-level 3D short film create karne wale hain.",
};

const ALLOWED_EXTS = [".mp3", ".wav", ".m4a", ".ogg"];

export default function VoiceStudioPage() {
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const { pushToast } = useToast();

  // Top 3 creation modes
  const [creationMode, setCreationMode] = useState<CreationMode>("generate");

  // Catalog & Library state
  const [voices, setVoices] = useState<VoiceItem[]>([]);
  const [hinglishLlmAvailable, setHinglishLlmAvailable] = useState(false);
  const [characters, setCharacters] = useState<CharacterItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [libraryClips, setLibraryClips] = useState<VoiceLibraryClip[]>([]);
  const [libraryCharFilter, setLibraryCharFilter] = useState<string>("");

  // Mode 1: AI Voice Generation state
  const [languageFilter, setLanguageFilter] = useState<string>("All");
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>("piper-en-ljspeech");
  const [selectedCharId, setSelectedCharId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [text, setText] = useState<string>(SAMPLE_LINES.English);
  const [speed, setSpeed] = useState<number>(1.0);
  const [pitchSt, setPitchSt] = useState<number>(0.0);
  const [outputFormat, setOutputFormat] = useState<"wav" | "mp3">("wav");
  const [llmProvider, setLlmProvider] = useState<"auto" | "gemini" | "groq">("auto");
  const [normalizing, setNormalizing] = useState(false);
  const [normalizeInfo, setNormalizeInfo] = useState<string | null>(null);
  const [savingChar, setSavingChar] = useState(false);
  const [charNotice, setCharNotice] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<VoiceJobRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Mode 2: Upload Existing Voice state
  const [dragActive, setDragActive] = useState(false);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadCharId, setUploadCharId] = useState("");
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  // Mode 3: Record Microphone Voice state (MediaRecorder + Web Audio API AnalyserNode)
  const [micPermission, setMicPermission] = useState<"idle" | "granted" | "denied" | "unsupported">("idle");
  const [recState, setRecState] = useState<"idle" | "recording" | "paused" | "recorded">("idle");
  const [recDurationSec, setRecDurationSec] = useState(0);
  const [recTitle, setRecTitle] = useState("Mic Voice Take");
  const [recCharId, setRecCharId] = useState("");
  const [recBlob, setRecBlob] = useState<Blob | null>(null);
  const [recPreviewUrl, setRecPreviewUrl] = useState<string | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const [savingRecording, setSavingRecording] = useState(false);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recChunksRef = useRef<Blob[]>([]);

  // Active Clip Waveform + FFmpeg Audio Editor state
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const editorAudioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlayingClip, setIsPlayingClip] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [editMode, setEditMode] = useState<"trim" | "cut">("trim");
  const [rangeStartSec, setRangeStartSec] = useState(0);
  const [rangeEndSec, setRangeEndSec] = useState(5);
  const [editVolume, setEditVolume] = useState(1.0);
  const [editSpeed, setEditSpeed] = useState(1.0);
  const [editPitchSt, setEditPitchSt] = useState(0.0);
  const [noiseReduction, setNoiseReduction] = useState(false);
  const [denoiseStrength, setDenoiseStrength] = useState<"light" | "medium" | "strong">("medium");
  const [editOutFormat, setEditOutFormat] = useState<"wav" | "mp3">("wav");
  const [editTitle, setEditTitle] = useState("");
  const [processingEdit, setProcessingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [vRes, cRes, pRes, libRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/voice/voices`),
        fetch(`${apiBase}/api/v1/characters`),
        fetch(`${apiBase}/api/v1/projects`),
        fetch(`${apiBase}/api/v1/voice/library`),
      ]);
      if (vRes.ok) {
        const vData = await vRes.json();
        setVoices(vData.voices || []);
        setHinglishLlmAvailable(Boolean(vData.hinglish_llm_available));
      }
      if (cRes.ok) setCharacters(await cRes.json());
      if (pRes.ok) setProjects(await pRes.json());
      if (libRes.ok) {
        const lData = await libRes.json();
        const clips: VoiceLibraryClip[] = lData.clips || [];
        setLibraryClips(clips);
        setActiveClipId((prev) => prev || clips[0]?.asset_id || null);
      }
    } catch {
      // ignore transient errors
    }
  }, [apiBase]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Clean up recorder resources on unmount
  useEffect(() => {
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  // Poll active TTS generation job
  useEffect(() => {
    if (!activeJob || !["queued", "processing", "running"].includes(activeJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${apiBase}/api/v1/generations/${activeJob.id}`);
        if (!res.ok) return;
        const updated: VoiceJobRecord = await res.json();
        setActiveJob(updated);
        if (updated.status === "completed") {
          const aid = updated.output_asset_ids?.[0];
          await loadWorkspaceData();
          if (aid) setActiveClipId(aid);
          pushToast("AI Voice generated and added to My Voice Library.", "success");
        } else if (["failed", "cancelled", "quota_exhausted"].includes(updated.status)) {
          loadWorkspaceData();
        }
      } catch {
        // ignore poll glitch
      }
    }, 650);
    return () => clearInterval(timer);
  }, [activeJob, apiBase, loadWorkspaceData, pushToast]);

  const activeClip = useMemo(
    () => libraryClips.find((c) => c.asset_id === activeClipId) ?? libraryClips[0] ?? null,
    [libraryClips, activeClipId]
  );

  // Synchronize audio editor range when switching active clip
  useEffect(() => {
    if (!activeClip) return;
    const dur = Math.max(0.2, Number(activeClip.duration_sec.toFixed(2)));
    setPlayheadSec(0);
    setIsPlayingClip(false);
    setRangeStartSec(0);
    setRangeEndSec(dur);
    setEditVolume(1.0);
    setEditSpeed(1.0);
    setEditPitchSt(0.0);
    setNoiseReduction(false);
    setEditTitle(`${activeClip.title} (Edited)`);
    setEditError(null);
  }, [activeClip?.asset_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredVoices = useMemo(() => {
    return voices.filter((v) => {
      if (languageFilter === "All") return true;
      if (languageFilter === "Hinglish") return v.supports_hinglish;
      return v.language === languageFilter;
    });
  }, [voices, languageFilter]);

  useEffect(() => {
    if (filteredVoices.length > 0 && !filteredVoices.some((v) => v.id === selectedVoiceId)) {
      const preferred = filteredVoices.find((v) => v.configured) ?? filteredVoices[0];
      if (preferred) setSelectedVoiceId(preferred.id);
    }
  }, [filteredVoices, selectedVoiceId]);

  const selectedVoice = useMemo(
    () => voices.find((v) => v.id === selectedVoiceId) ?? voices[0] ?? null,
    [voices, selectedVoiceId]
  );

  const visibleLibraryClips = useMemo(() => {
    if (!libraryCharFilter) return libraryClips;
    return libraryClips.filter((c) => c.character_id === libraryCharFilter);
  }, [libraryClips, libraryCharFilter]);

  const handleLanguageTab = (lang: string) => {
    setLanguageFilter(lang);
    setNormalizeInfo(null);
    if (SAMPLE_LINES[lang]) {
      const isCurrentlySample = Object.values(SAMPLE_LINES).includes(text.trim()) || !text.trim();
      if (isCurrentlySample) setText(SAMPLE_LINES[lang]);
    }
  };

  const handleSelectCharacter = (cid: string) => {
    setSelectedCharId(cid);
    setCharNotice(null);
    const found = characters.find((c) => c.id === cid);
    if (!found) return;
    if (found.voice_id && voices.some((v) => v.id === found.voice_id)) {
      setSelectedVoiceId(found.voice_id);
    }
    if (typeof found.voice_speed === "number") setSpeed(found.voice_speed);
    if (typeof found.voice_pitch_st === "number") setPitchSt(found.voice_pitch_st);
    if (found.voice_language && ["English", "Hindi", "Marathi", "Hinglish"].includes(found.voice_language)) {
      setLanguageFilter(found.voice_language);
    }
  };

  const handleSaveCharacterVoice = async () => {
    if (!selectedCharId || !selectedVoice) return;
    setSavingChar(true);
    setCharNotice(null);
    try {
      const targetLang =
        languageFilter === "Hinglish" ? "Hinglish" : selectedVoice.language || "English";
      const res = await fetch(`${apiBase}/api/v1/characters/${selectedCharId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voice_language: targetLang,
          voice_profile: selectedVoice.name,
          voice_id: selectedVoice.id,
          voice_speed: speed,
          voice_pitch_st: pitchSt,
        }),
      });
      if (res.ok) {
        const updated: CharacterItem = await res.json();
        setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        setCharNotice(`Saved to ${updated.name} (v${updated.version})`);
      }
    } finally {
      setSavingChar(false);
    }
  };

  const handleNormalizeHinglish = async () => {
    if (!text.trim()) return;
    setNormalizing(true);
    setNormalizeInfo(null);
    setErrorMsg(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/voice/hinglish-normalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, llm_provider: llmProvider }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Normalization failed" }));
        throw new Error(err.detail || "Normalization failed");
      }
      const data = await res.json();
      setText(data.normalized_text);
      setNormalizeInfo(`Normalized via ${data.provider_used}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Hinglish normalization failed");
    } finally {
      setNormalizing(false);
    }
  };

  const handleGenerateSpeech = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !selectedVoice) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/voice/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text.trim(),
          voice_id: selectedVoice.id,
          language: languageFilter === "All" ? selectedVoice.language : languageFilter,
          speed,
          pitch_st: pitchSt,
          output_format: outputFormat,
          project_id: selectedProjectId || null,
          character_id: selectedCharId || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Speech generation failed" }));
        throw new Error(err.detail || "Speech generation failed");
      }
      const job: VoiceJobRecord = await res.json();
      setActiveJob(job);
      if (job.status === "completed" && job.output_asset_ids?.[0]) {
        await loadWorkspaceData();
        setActiveClipId(job.output_asset_ids[0]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to submit TTS job");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelActive = async () => {
    if (!activeJob) return;
    const res = await fetch(`${apiBase}/api/v1/generations/${activeJob.id}/cancel`, {
      method: "POST",
    });
    if (res.ok) {
      setActiveJob(await res.json());
      loadWorkspaceData();
    }
  };

  // Mode 2: Upload audio handler with extension + size validation
  const handleAudioFileUpload = async (file: File | undefined | null) => {
    if (!file) return;
    setUploadErr(null);
    const lowerName = file.name.toLowerCase();
    if (!ALLOWED_EXTS.some((ext) => lowerName.endsWith(ext))) {
      setUploadErr("Unsupported audio file. Please upload MP3, WAV, M4A, or OGG.");
      return;
    }
    if (file.size === 0) {
      setUploadErr("Uploaded audio file is empty.");
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setUploadErr("Audio file exceeds the 100 MB limit.");
      return;
    }

    setUploadingAudio(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("title", uploadTitle.trim() || file.name.replace(/\.[^.]+$/, ""));
      form.append("source_mode", "upload");
      if (uploadCharId) form.append("character_id", uploadCharId);

      const res = await fetch(`${apiBase}/api/v1/voice/upload`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Audio upload failed" }));
        throw new Error(err.detail || "Audio upload failed");
      }
      const data = await res.json();
      setUploadTitle("");
      await loadWorkspaceData();
      if (data.clip?.asset_id) setActiveClipId(data.clip.asset_id);
      pushToast(`Uploaded "${data.clip?.title || file.name}" to My Voice Library.`, "success");
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingAudio(false);
    }
  };

  // Mode 3: Web Audio API Microphone Recorder
  const startLiveVisualizer = (stream: MediaStream) => {
    const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;
    const ctx = new AudioContextCtor();
    audioCtxRef.current = ctx;
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const dataArray = new Uint8Array(analyser.frequencyBinCount);

    const draw = () => {
      const canvas = liveCanvasRef.current;
      if (canvas) {
        const c = canvas.getContext("2d");
        if (c) {
          analyser.getByteTimeDomainData(dataArray);
          const w = canvas.width;
          const h = canvas.height;
          c.clearRect(0, 0, w, h);
          c.strokeStyle = "#38BDF8";
          c.lineWidth = 2;
          c.beginPath();
          const slice = w / dataArray.length;
          for (let i = 0; i < dataArray.length; i++) {
            const v = dataArray[i] / 128.0;
            const y = (v * h) / 2;
            if (i === 0) c.moveTo(0, y);
            else c.lineTo(i * slice, y);
          }
          c.stroke();
        }
      }
      animFrameRef.current = requestAnimationFrame(draw);
    };
    draw();
  };

  const handleStartRecording = async () => {
    setRecError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicPermission("unsupported");
      setRecError("Microphone recording requires a modern browser with MediaRecorder & secure context (localhost or HTTPS).");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      setMicPermission("granted");
      mediaStreamRef.current = stream;
      recChunksRef.current = [];

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mime = recorder.mimeType || "audio/webm";
        const blob = new Blob(recChunksRef.current, { type: mime });
        if (recPreviewUrl) URL.revokeObjectURL(recPreviewUrl);
        setRecBlob(blob);
        setRecPreviewUrl(URL.createObjectURL(blob));
        setRecState("recorded");
        if (recTimerRef.current) clearInterval(recTimerRef.current);
        if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
        stream.getTracks().forEach((t) => t.stop());
        audioCtxRef.current?.close().catch(() => {});
      };

      recorder.start(250);
      setRecDurationSec(0);
      setRecState("recording");
      startLiveVisualizer(stream);
      recTimerRef.current = setInterval(() => {
        setRecDurationSec((d) => d + 1);
      }, 1000);
    } catch (err) {
      setMicPermission("denied");
      setRecError(
        err instanceof Error
          ? `Microphone permission error: ${err.message}. Allow microphone access in browser settings and retry.`
          : "Microphone access was denied."
      );
    }
  };

  const handlePauseResumeRecording = () => {
    const r = mediaRecorderRef.current;
    if (!r) return;
    if (r.state === "recording") {
      r.pause();
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      setRecState("paused");
    } else if (r.state === "paused") {
      r.resume();
      recTimerRef.current = setInterval(() => setRecDurationSec((d) => d + 1), 1000);
      setRecState("recording");
    }
  };

  const handleStopRecording = () => {
    const r = mediaRecorderRef.current;
    if (r && r.state !== "inactive") r.stop();
  };

  const handleSaveRecordingToLibrary = async () => {
    if (!recBlob) return;
    setSavingRecording(true);
    setRecError(null);
    try {
      const form = new FormData();
      const ext = recBlob.type.includes("ogg") ? "ogg" : "webm";
      form.append("file", new File([recBlob], `mic_recording_${Date.now()}.${ext}`, { type: recBlob.type }));
      form.append("title", recTitle.trim() || "Mic Voice Take");
      form.append("source_mode", "recording");
      if (recCharId) form.append("character_id", recCharId);

      const res = await fetch(`${apiBase}/api/v1/voice/upload`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Failed to save recording" }));
        throw new Error(err.detail || "Failed to save recording");
      }
      const data = await res.json();
      await loadWorkspaceData();
      if (data.clip?.asset_id) setActiveClipId(data.clip.asset_id);
      setRecState("idle");
      setRecBlob(null);
      pushToast(`Saved recording "${data.clip?.title}" to My Voice Library.`, "success");
    } catch (err) {
      setRecError(err instanceof Error ? err.message : "Failed to save recording");
    } finally {
      setSavingRecording(false);
    }
  };

  // Waveform Editor Playback & FFmpeg Processing
  const handleToggleClipPlayback = () => {
    const el = editorAudioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setIsPlayingClip(true);
    } else {
      el.pause();
      setIsPlayingClip(false);
    }
  };

  const handleSeekClip = (sec: number) => {
    const el = editorAudioRef.current;
    setPlayheadSec(sec);
    if (el) el.currentTime = sec;
  };

  const handleProcessClip = async () => {
    if (!activeClip) return;
    setProcessingEdit(true);
    setEditError(null);
    try {
      const payload =
        editMode === "cut"
          ? {
              asset_id: activeClip.asset_id,
              edit_mode: "cut",
              cut_start_sec: rangeStartSec,
              cut_end_sec: rangeEndSec,
              volume: editVolume,
              speed: editSpeed,
              pitch_st: editPitchSt,
              noise_reduction: noiseReduction,
              noise_reduction_strength: denoiseStrength,
              output_format: editOutFormat,
              title: editTitle.trim() || undefined,
            }
          : {
              asset_id: activeClip.asset_id,
              edit_mode: "trim",
              trim_start_sec: rangeStartSec,
              trim_end_sec: rangeEndSec,
              volume: editVolume,
              speed: editSpeed,
              pitch_st: editPitchSt,
              noise_reduction: noiseReduction,
              noise_reduction_strength: denoiseStrength,
              output_format: editOutFormat,
              title: editTitle.trim() || undefined,
            };

      const res = await fetch(`${apiBase}/api/v1/voice/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "FFmpeg audio edit failed" }));
        throw new Error(err.detail || "FFmpeg audio edit failed");
      }
      const data = await res.json();
      await loadWorkspaceData();
      if (data.clip?.asset_id) setActiveClipId(data.clip.asset_id);
      pushToast(`Processed "${data.clip?.title}" saved to My Voice Library.`, "success");
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Audio processing failed");
    } finally {
      setProcessingEdit(false);
    }
  };

  const handleAssignClipCharacter = async (clipId: string, charId: string) => {
    const res = await fetch(`${apiBase}/api/v1/voice/library/${clipId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ character_id: charId }),
    });
    if (res.ok) {
      await loadWorkspaceData();
      pushToast(charId ? "Assigned voice clip to character." : "Unassigned character from clip.", "success");
    }
  };

  const handleDeleteLibraryClip = async (clipId: string) => {
    const res = await fetch(`${apiBase}/api/v1/voice/library/${clipId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setLibraryClips((prev) => prev.filter((c) => c.id !== clipId));
      if (activeClip?.id === clipId) setActiveClipId(null);
      pushToast("Removed clip from Voice Library.", "info");
    }
  };

  const isRunning =
    activeJob !== null && ["queued", "processing", "running"].includes(activeJob.status);
  const completedAssetId =
    activeJob?.status === "completed" ? activeJob.output_asset_ids?.[0] ?? null : null;

  return (
    <StudioShell
      title="Voice Studio"
      subtitle="Generate AI Voice, Upload Audio, or Record Microphone • Waveform Trim/Cut & Denoise • My Voice Library"
    >
      {/* Top 3 Creation Modes Bar */}
      <div className="flex flex-wrap items-center gap-2 mb-5">
        {(
          [
            { id: "generate", label: "1. Generate AI Voice", icon: Volume2 },
            { id: "upload", label: "2. Upload Existing Voice", icon: Upload },
            { id: "record", label: "3. Record Voice (Mic)", icon: Mic },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = creationMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCreationMode(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold border transition-all ${
                active
                  ? "bg-[#8B5CF6]/20 border-[#8B5CF6]/70 text-white shadow-sm"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? "text-[#38BDF8]" : "opacity-75"}`} />
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT COLUMN: Active Creation Mode + Waveform Audio Editor */}
        <div className="lg:col-span-7 space-y-5">
          {/* MODE 1: GENERATE AI VOICE (Piper CPU + Cloudflare Aura-2 Preserved) */}
          {creationMode === "generate" && (
            <form onSubmit={handleGenerateSpeech} className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {["All", "English", "Hindi", "Marathi", "Hinglish"].map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => handleLanguageTab(lang)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-medium border transition-colors ${
                        languageFilter === lang
                          ? "bg-violet-600/25 border-violet-400/50 text-white"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] font-mono text-[#38BDF8]">0 GPU VRAM (CPU / Edge)</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3">
                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1 flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5 text-violet-400" />
                    Character Voice Profile (Optional)
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      value={selectedCharId}
                      onChange={(e) => handleSelectCharacter(e.target.value)}
                      className="studio-select flex-1 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">No character linked</option>
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.voice_language})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedCharId || savingChar}
                      onClick={handleSaveCharacterVoice}
                      title="Save current voice, speed & pitch to this character"
                      className="studio-btn-secondary px-2.5 py-1.5 text-xs disabled:opacity-40"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingChar ? "..." : "Save"}
                    </button>
                  </div>
                  {charNotice && <p className="text-[10px] text-[#22C55E] mt-1">{charNotice}</p>}
                </div>

                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                    Attach to Project (Optional)
                  </label>
                  <select
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="studio-select w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">No specific project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium flex items-center gap-1.5">
                    <Mic className="w-4 h-4 text-[#38BDF8]" />
                    Dialogue or Narration Script
                  </label>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    {text.length} / 3000 chars
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Enter English, Hindi (देवनागरी), Marathi (मराठी), or Hinglish text..."
                  className="studio-input w-full p-3.5 text-sm leading-relaxed"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={llmProvider}
                      onChange={(e) => setLlmProvider(e.target.value as "auto" | "gemini" | "groq")}
                      className="studio-select px-2 py-1 text-[11px]"
                    >
                      <option value="auto">Hinglish LLM: Auto</option>
                      <option value="gemini">Gemini Free</option>
                      <option value="groq">Groq Free</option>
                    </select>
                    <button
                      type="button"
                      disabled={normalizing || !text.trim()}
                      onClick={handleNormalizeHinglish}
                      className="studio-btn-secondary px-2.5 py-1 text-[11px] disabled:opacity-40"
                    >
                      <Sparkles className="w-3 h-3 text-[#38BDF8]" />
                      {normalizing ? "Normalizing..." : "Convert Roman Hindi -> Devanagari"}
                    </button>
                    {!hinglishLlmAvailable && (
                      <span className="text-amber-300">No LLM key; local passthrough only</span>
                    )}
                    {normalizeInfo && <span className="text-[#22C55E]">{normalizeInfo}</span>}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setText(SAMPLE_LINES[languageFilter === "All" ? "English" : languageFilter] || SAMPLE_LINES.English)
                    }
                    className="text-[var(--text-secondary)] hover:text-white underline"
                  >
                    Load sample line
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3.5">
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-secondary)]">Speaking Speed</span>
                    <span className="font-mono text-[#38BDF8]">{speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-secondary)]">Pitch Shift</span>
                    <span className="font-mono text-[#8B5CF6]">
                      {pitchSt > 0 ? `+${pitchSt}` : pitchSt} st
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-6}
                    max={6}
                    step={0.5}
                    value={pitchSt}
                    onChange={(e) => setPitchSt(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="text-xs text-[var(--text-secondary)] mb-1.5">Primary Format</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["wav", "mp3"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setOutputFormat(fmt)}
                        className={`rounded-lg py-1.5 text-xs font-mono uppercase border ${
                          outputFormat === fmt
                            ? "bg-violet-600/25 border-violet-400/50 text-white"
                            : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {selectedVoice && !selectedVoice.commercial_ok && (
                <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                  <span>
                    <strong>Non-Commercial License Notice:</strong> {selectedVoice.name} carries a{" "}
                    <span className="font-mono">{selectedVoice.license_label}</span> dataset license.
                  </span>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting || isRunning || !text.trim() || !selectedVoice?.configured}
                  className="studio-btn-primary flex-1 py-3 px-5 text-sm"
                >
                  {isRunning || submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {activeJob?.stage || "Synthesizing..."}
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4" />
                      Generate Voice ({selectedVoice?.name || "Select Voice"})
                    </>
                  )}
                </button>

                {isRunning && (
                  <button
                    type="button"
                    onClick={handleCancelActive}
                    className="inline-flex items-center gap-1.5 rounded-xl px-4 py-3 text-xs border border-[#EF4444]/40 text-rose-300"
                  >
                    <XCircle className="w-4 h-4" /> Cancel
                  </button>
                )}
              </div>

              {activeJob && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-black/35 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[#38BDF8] inline-flex items-center gap-1.5">
                      {activeJob.status === "completed" ? (
                        <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                      ) : isRunning ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-400" />
                      )}
                      {activeJob.stage}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Job {activeJob.id} • {activeJob.provider}
                    </span>
                  </div>
                  {activeJob.error && <p className="text-xs text-rose-300">{activeJob.error}</p>}
                  {completedAssetId && (
                    <div className="space-y-3">
                      <audio
                        key={completedAssetId}
                        controls
                        src={`${apiBase}/api/v1/editor/media/${completedAssetId}/file`}
                        className="w-full"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`${apiBase}/api/v1/voice/assets/${completedAssetId}/download?format=wav`}
                          download
                          className="studio-btn-secondary px-3 py-1.5 text-xs"
                        >
                          <Download className="w-3.5 h-3.5" /> Download WAV
                        </a>
                        <a
                          href={`${apiBase}/api/v1/voice/assets/${completedAssetId}/download?format=mp3`}
                          download
                          className="studio-btn-secondary px-3 py-1.5 text-xs"
                        >
                          <Download className="w-3.5 h-3.5" /> Download MP3
                        </a>
                        <Link
                          href={`/studio/editor?addAudioId=${completedAssetId}`}
                          className="studio-btn-primary px-3.5 py-1.5 text-xs"
                        >
                          <Film className="w-3.5 h-3.5" /> Import into Video Merge Editor
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </form>
          )}

          {/* MODE 2: UPLOAD EXISTING VOICE */}
          {creationMode === "upload" && (
            <div className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display font-semibold text-sm flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#38BDF8]" />
                  Upload Existing Voice Clip (MP3, WAV, M4A, OGG)
                </h2>
                <span className="text-[11px] font-mono text-[var(--text-secondary)]">Max 100 MB</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                    Clip Title (Optional)
                  </label>
                  <input
                    type="text"
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder="e.g. Hero Intro Dialogue Take 1"
                    className="studio-input w-full px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                    Assign to Character (Optional)
                  </label>
                  <select
                    value={uploadCharId}
                    onChange={(e) => setUploadCharId(e.target.value)}
                    className="studio-select w-full px-3 py-2 text-xs"
                  >
                    <option value="">Unassigned</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  handleAudioFileUpload(e.dataTransfer.files?.[0]);
                }}
                className={`studio-dropzone flex flex-col items-center justify-center p-8 text-center cursor-pointer space-y-2 ${
                  dragActive ? "studio-dropzone-active scale-[1.01]" : ""
                }`}
              >
                {uploadingAudio ? (
                  <Loader2 className="w-8 h-8 text-[#38BDF8] animate-spin" />
                ) : (
                  <Upload className="w-8 h-8 text-[#8B5CF6]" />
                )}
                <div className="text-sm font-medium">
                  {uploadingAudio ? "Validating & analyzing waveform..." : "Drag & drop voice audio here, or click to browse"}
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Supports .MP3, .WAV, .M4A, and .OGG • Automatically loads into Waveform Editor &amp; My Voice Library
                </div>
                <input
                  type="file"
                  accept=".mp3,.wav,.m4a,.ogg,audio/*"
                  className="hidden"
                  onChange={(e) => handleAudioFileUpload(e.target.files?.[0])}
                />
              </label>

              {uploadErr && (
                <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {uploadErr}
                </div>
              )}
            </div>
          )}

          {/* MODE 3: RECORD VOICE USING MICROPHONE */}
          {creationMode === "record" && (
            <div className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-sm flex items-center gap-2">
                  <Mic className="w-4 h-4 text-[#8B5CF6]" />
                  Record Voice With Microphone (Web Audio API)
                </h2>
                <span
                  className={`text-[11px] font-mono px-2.5 py-0.5 rounded-full border ${
                    recState === "recording"
                      ? "bg-[#EF4444]/15 text-rose-300 border-[#EF4444]/40"
                      : micPermission === "granted"
                      ? "bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35"
                      : micPermission === "denied" || micPermission === "unsupported"
                      ? "bg-amber-500/15 text-amber-300 border-amber-400/35"
                      : "bg-white/5 text-[var(--text-secondary)] border-[var(--border-subtle)]"
                  }`}
                >
                  {recState === "recording"
                    ? `REC ${String(Math.floor(recDurationSec / 60)).padStart(2, "0")}:${String(
                        recDurationSec % 60
                      ).padStart(2, "0")}`
                    : recState === "paused"
                    ? "PAUSED"
                    : micPermission === "granted"
                    ? "Mic Ready"
                    : micPermission === "denied"
                    ? "Permission Denied"
                    : micPermission === "unsupported"
                    ? "Mic Unsupported"
                    : "Mic Idle"}
                </span>
              </div>

              <canvas
                ref={liveCanvasRef}
                width={640}
                height={84}
                className="w-full h-[84px] rounded-xl border border-[var(--border-subtle)] bg-[#0c0c14]"
              />

              {recError && (
                <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {recError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                {recState === "idle" || recState === "recorded" ? (
                  <button
                    type="button"
                    onClick={handleStartRecording}
                    className="studio-btn-primary px-4 py-2.5 text-xs"
                  >
                    <Mic className="w-4 h-4" />
                    {recState === "recorded" ? "Re-record" : "Start Microphone Recording"}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handlePauseResumeRecording}
                      className="studio-btn-secondary px-4 py-2.5 text-xs"
                    >
                      {recState === "recording" ? (
                        <><Pause className="w-4 h-4" /> Pause</>
                      ) : (
                        <><Play className="w-4 h-4" /> Resume</>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold bg-[#EF4444] text-white"
                    >
                      <Square className="w-3.5 h-3.5" /> Stop Recording
                    </button>
                  </>
                )}
              </div>

              {recPreviewUrl && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-black/25 p-4 space-y-3">
                  <audio controls src={recPreviewUrl} className="w-full" />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={recTitle}
                      onChange={(e) => setRecTitle(e.target.value)}
                      placeholder="Recording title"
                      className="studio-input px-3 py-2 text-xs"
                    />
                    <select
                      value={recCharId}
                      onChange={(e) => setRecCharId(e.target.value)}
                      className="studio-select px-3 py-2 text-xs"
                    >
                      <option value="">Assign character (optional)</option>
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={savingRecording}
                    onClick={handleSaveRecordingToLibrary}
                    className="studio-btn-primary w-full py-2.5 text-xs"
                  >
                    {savingRecording ? (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Finalizing WAV &amp; Saving...</>
                    ) : (
                      <><Save className="w-3.5 h-3.5" /> Save Recording to My Voice Library</>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* INTERACTIVE WAVEFORM & FFMPEG AUDIO EDITOR */}
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-sm flex items-center gap-2">
                <AudioWaveform className="w-4 h-4 text-[#38BDF8]" />
                Waveform &amp; FFmpeg Audio Editor
              </h2>
              {activeClip && (
                <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                  {activeClip.title} • {activeClip.duration_sec.toFixed(2)}s ({activeClip.format.toUpperCase()})
                </span>
              )}
            </div>

            {!activeClip ? (
              <p className="text-xs text-[var(--text-secondary)] py-6 text-center">
                Generate, upload, record, or pick a clip from My Voice Library to inspect waveform, trim/cut, denoise, and export.
              </p>
            ) : (
              <>
                <VoiceWaveformCanvas
                  peaks={activeClip.waveform_peaks}
                  durationSec={activeClip.duration_sec}
                  currentTimeSec={playheadSec}
                  editMode={editMode}
                  rangeStartSec={rangeStartSec}
                  rangeEndSec={rangeEndSec}
                  onSeek={handleSeekClip}
                />

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleToggleClipPlayback}
                    className="studio-btn-secondary px-3 py-1.5 text-xs"
                  >
                    {isPlayingClip ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlayingClip ? "Pause" : "Play"}
                  </button>
                  <audio
                    ref={editorAudioRef}
                    key={activeClip.asset_id}
                    controls
                    src={`${apiBase}${activeClip.media_url}`}
                    onTimeUpdate={(e) => setPlayheadSec(e.currentTarget.currentTime)}
                    onPlay={() => setIsPlayingClip(true)}
                    onPause={() => setIsPlayingClip(false)}
                    onEnded={() => setIsPlayingClip(false)}
                    className="flex-1 min-w-[200px] h-9"
                  />
                </div>

                {/* Trim vs Cut Selector & Range Inputs */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1.5">
                      {(["trim", "cut"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setEditMode(m)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs border ${
                            editMode === m
                              ? m === "cut"
                                ? "bg-[#EF4444]/15 border-[#EF4444]/50 text-rose-200"
                                : "bg-[#8B5CF6]/20 border-[#8B5CF6]/60 text-white"
                              : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <Scissors className="w-3 h-3" />
                          {m === "trim" ? "Trim (Keep Range)" : "Cut (Remove Middle)"}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setRangeStartSec(Number(playheadSec.toFixed(2)))}
                        className="px-2 py-1 rounded border border-[var(--border-subtle)] hover:border-[#38BDF8]/50"
                      >
                        Mark Start ({playheadSec.toFixed(1)}s)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRangeEndSec(
                            Math.max(rangeStartSec + 0.1, Number(playheadSec.toFixed(2)))
                          )
                        }
                        className="px-2 py-1 rounded border border-[var(--border-subtle)] hover:border-[#8B5CF6]/50"
                      >
                        Mark End
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[10px] font-mono text-[var(--text-secondary)] mb-1">
                        {editMode === "trim" ? "Trim Start (s)" : "Cut Start (s)"}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={activeClip.duration_sec}
                        value={rangeStartSec}
                        onChange={(e) => setRangeStartSec(Math.max(0, parseFloat(e.target.value) || 0))}
                        className="studio-input w-full px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-[var(--text-secondary)] mb-1">
                        {editMode === "trim" ? "Trim End (s)" : "Cut End (s)"}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min={0.1}
                        max={activeClip.duration_sec}
                        value={rangeEndSec}
                        onChange={(e) =>
                          setRangeEndSec(
                            Math.min(activeClip.duration_sec, parseFloat(e.target.value) || activeClip.duration_sec)
                          )
                        }
                        className="studio-input w-full px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-[var(--text-secondary)] mb-1">
                        Export Format
                      </label>
                      <select
                        value={editOutFormat}
                        onChange={(e) => setEditOutFormat(e.target.value as "wav" | "mp3")}
                        className="studio-select w-full px-2.5 py-1.5 text-xs font-mono uppercase"
                      >
                        <option value="wav">WAV (Lossless)</option>
                        <option value="mp3">MP3</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-[var(--text-secondary)] mb-1">
                        Edited Title
                      </label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="studio-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Volume, Speed, Pitch & FFmpeg Denoise */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-[var(--border-subtle)] bg-black/25 p-3.5 text-xs">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">Volume</span>
                      <span className="font-mono text-[#22C55E]">{Math.round(editVolume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={2.2}
                      step={0.05}
                      value={editVolume}
                      onChange={(e) => setEditVolume(parseFloat(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">Speed</span>
                      <span className="font-mono text-[#38BDF8]">{editSpeed.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={editSpeed}
                      onChange={(e) => setEditSpeed(parseFloat(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">Pitch</span>
                      <span className="font-mono text-[#8B5CF6]">
                        {editPitchSt > 0 ? `+${editPitchSt}` : editPitchSt} st
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-6}
                      max={6}
                      step={0.5}
                      value={editPitchSt}
                      onChange={(e) => setEditPitchSt(parseFloat(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-black/20 px-3.5 py-2.5 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noiseReduction}
                      onChange={(e) => setNoiseReduction(e.target.checked)}
                      className="accent-[#38BDF8]"
                    />
                    <Sliders className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>FFmpeg Background Noise Reduction (`highpass + afftdn`)</span>
                  </label>
                  {noiseReduction && (
                    <select
                      value={denoiseStrength}
                      onChange={(e) => setDenoiseStrength(e.target.value as "light" | "medium" | "strong")}
                      className="studio-select px-2.5 py-1 text-xs"
                    >
                      <option value="light">Light (-18 dB)</option>
                      <option value="medium">Medium (-25 dB)</option>
                      <option value="strong">Strong (-32 dB)</option>
                    </select>
                  )}
                </div>

                {editError && (
                  <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-rose-200">
                    {editError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={processingEdit}
                    onClick={handleProcessClip}
                    className="studio-btn-primary px-4 py-2.5 text-xs"
                  >
                    {processingEdit ? (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Processing Audio...</>
                    ) : (
                      <><Scissors className="w-3.5 h-3.5" /> Apply Edits &amp; Save New Clip</>
                    )}
                  </button>
                  <a
                    href={`${apiBase}/api/v1/voice/assets/${activeClip.asset_id}/download?format=wav`}
                    download
                    className="studio-btn-secondary px-3 py-2 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" /> WAV
                  </a>
                  <a
                    href={`${apiBase}/api/v1/voice/assets/${activeClip.asset_id}/download?format=mp3`}
                    download
                    className="studio-btn-secondary px-3 py-2 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" /> MP3
                  </a>
                  <Link
                    href={`/studio/editor?addAudioId=${activeClip.asset_id}`}
                    className="studio-btn-secondary px-3 py-2 text-xs text-[#38BDF8]"
                  >
                    <Film className="w-3.5 h-3.5" /> Merge Editor
                  </Link>
                  <Link
                    href={`/studio/subtitles?assetId=${activeClip.asset_id}`}
                    className="studio-btn-secondary px-3 py-2 text-xs text-[#22C55E]"
                  >
                    <Subtitles className="w-3.5 h-3.5" /> Subtitles / STT
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Voice Models (in Generate Mode) + My Voice Library */}
        <div className="lg:col-span-5 space-y-5">
          {creationMode === "generate" && (
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display font-semibold text-sm">Licensed Voice Models</h2>
                <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                  {filteredVoices.length} shown
                </span>
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {filteredVoices.map((voice) => {
                  const isSelected = voice.id === selectedVoiceId;
                  return (
                    <button
                      key={voice.id}
                      type="button"
                      disabled={!voice.configured}
                      onClick={() => setSelectedVoiceId(voice.id)}
                      className={`w-full text-left rounded-xl p-3 border transition-all space-y-1.5 ${
                        isSelected
                          ? "border-[#8B5CF6]/70 bg-[#8B5CF6]/15"
                          : "border-[var(--border-subtle)] bg-black/25 hover:border-white/25"
                      } ${!voice.configured ? "opacity-45 cursor-not-allowed" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{voice.name}</span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                            voice.commercial_ok
                              ? "bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/35"
                              : "bg-amber-500/10 text-amber-300 border-amber-400/35"
                          }`}
                        >
                          {voice.commercial_ok ? "Commercial OK" : "Non-Commercial"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[var(--text-secondary)]">
                        <span className="text-[#38BDF8]">{voice.language}</span>
                        <span>•</span>
                        <span>{voice.gender}</span>
                        <span>•</span>
                        <span>{voice.provider}</span>
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)]">{voice.notes}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* MY VOICE LIBRARY */}
          <div className="glass-card rounded-2xl p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-sm flex items-center gap-2">
                <AudioWaveform className="w-4 h-4 text-[#8B5CF6]" />
                My Voice Library ({visibleLibraryClips.length})
              </h2>
              <div className="flex items-center gap-2">
                <select
                  value={libraryCharFilter}
                  onChange={(e) => setLibraryCharFilter(e.target.value)}
                  aria-label="Filter library by character"
                  className="studio-select px-2 py-1 text-[11px]"
                >
                  <option value="">All Characters</option>
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={loadWorkspaceData}
                  aria-label="Refresh voice library"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] text-[#38BDF8]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {visibleLibraryClips.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-6 text-center">
                No clips in My Voice Library yet. Generate AI voice, upload audio, or record with your microphone.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                {visibleLibraryClips.map((clip) => {
                  const isActive = activeClip?.asset_id === clip.asset_id;
                  return (
                    <div
                      key={clip.id}
                      className={`rounded-xl border p-3 space-y-2.5 transition-all ${
                        isActive
                          ? "border-[#38BDF8]/65 bg-[#38BDF8]/10"
                          : "border-[var(--border-subtle)] bg-black/25 hover:border-white/25"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveClipId(clip.asset_id)}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="text-xs font-semibold truncate">{clip.title}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-[var(--text-secondary)] mt-0.5">
                            <span className="px-1.5 py-0.5 rounded bg-[#8B5CF6]/15 text-violet-300 uppercase">
                              {clip.source_mode.replace("_", " ")}
                            </span>
                            <span>{clip.duration_sec.toFixed(2)}s</span>
                            <span>•</span>
                            <span className="uppercase">{clip.format}</span>
                            <span>•</span>
                            <span>{formatBytes(clip.file_size_bytes)}</span>
                          </div>
                        </button>

                        <button
                          type="button"
                          aria-label={`Delete ${clip.title}`}
                          onClick={() => handleDeleteLibraryClip(clip.id)}
                          className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Mini Waveform Bars */}
                      <div
                        onClick={() => setActiveClipId(clip.asset_id)}
                        className="flex items-center gap-[2px] h-6 cursor-pointer"
                      >
                        {(clip.waveform_peaks.length ? clip.waveform_peaks.slice(0, 44) : Array(32).fill(0.3)).map(
                          (bar, idx) => (
                            <span
                              key={idx}
                              style={{ height: `${Math.max(15, Math.round(bar * 100))}%` }}
                              className={`flex-1 rounded-full ${
                                isActive ? "bg-[#38BDF8]" : "bg-[#8B5CF6]/65"
                              }`}
                            />
                          )
                        )}
                      </div>

                      {/* Character Assignment + Integrations */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)] text-[11px]">
                        <select
                          value={clip.character_id || ""}
                          onChange={(e) => handleAssignClipCharacter(clip.id, e.target.value)}
                          aria-label={`Assign character for ${clip.title}`}
                          className="studio-select px-2 py-1 text-[11px] max-w-[155px]"
                        >
                          <option value="">Assign Character...</option>
                          {characters.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActiveClipId(clip.asset_id)}
                            className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] hover:border-[#8B5CF6]/50"
                          >
                            Edit
                          </button>
                          <a
                            href={`${apiBase}/api/v1/voice/assets/${clip.asset_id}/download?format=wav`}
                            download
                            className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] text-sky-300"
                          >
                            WAV
                          </a>
                          <a
                            href={`${apiBase}/api/v1/voice/assets/${clip.asset_id}/download?format=mp3`}
                            download
                            className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] text-violet-300"
                          >
                            MP3
                          </a>
                          <Link
                            href={`/studio/editor?addAudioId=${clip.asset_id}`}
                            className="px-2 py-1 rounded-lg border border-[#38BDF8]/40 text-[#38BDF8]"
                          >
                            Editor
                          </Link>
                          <Link
                            href={`/studio/subtitles?assetId=${clip.asset_id}`}
                            className="px-2 py-1 rounded-lg border border-[#22C55E]/40 text-[#22C55E]"
                          >
                            Subtitles
                          </Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-[10px] text-[var(--text-secondary)]">
              Saved clips are ready for Merge Videos Audio Track, Groq Whisper Subtitles, and upcoming Phase 3C 3D Lip-Sync.
            </p>
          </div>
        </div>
      </div>
    </StudioShell>
  );
}
