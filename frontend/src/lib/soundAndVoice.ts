/**
 * Offline-safe Web Audio API chess sound effects + SpeechSynthesis TTS helper + subtle haptics.
 *
 * No external audio files required — works identically in Web and Capacitor Android APK.
 */

export type ChessSoundKind =
  | "move"
  | "capture"
  | "castle"
  | "check"
  | "game_over"
  | "puzzle_correct"
  | "puzzle_wrong";

import { writePersistedValue } from "./offlineStorage";

export const AUDIO_STORAGE_KEYS = {
  SOUND_ENABLED: "chesslab_sound_enabled",
  SOUND_VOLUME: "chesslab_sound_volume",
  COACH_VOICE_ENABLED: "chesslab_coach_voice_enabled",
  OPENING_VOICE_ENABLED: "chesslab_opening_voice_enabled",
  VOICE_VOLUME: "chesslab_voice_volume",
  HAPTICS_ENABLED: "chesslab_haptics_enabled",
};

function readBoolPref(key: string, defaultVal: boolean): boolean {
  if (typeof window === "undefined") return defaultVal;
  try {
    const v = localStorage.getItem(key);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    // ignore
  }
  return defaultVal;
}

function readNumPref(key: string, defaultVal: number): number {
  if (typeof window === "undefined") return defaultVal;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return defaultVal;
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.max(0, Math.min(1, n));
  } catch {
    // ignore
  }
  return defaultVal;
}

export function isSoundEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.SOUND_ENABLED, true);
}

export function setSoundEnabled(enabled: boolean): void {
  writePersistedValue(AUDIO_STORAGE_KEYS.SOUND_ENABLED, enabled ? "1" : "0");
}

export function getSoundVolume(): number {
  return readNumPref(AUDIO_STORAGE_KEYS.SOUND_VOLUME, 0.9);
}

export function setSoundVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, vol));
  writePersistedValue(AUDIO_STORAGE_KEYS.SOUND_VOLUME, String(clamped));
}

export function isCoachVoiceEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.COACH_VOICE_ENABLED, false);
}

export function setCoachVoiceEnabled(enabled: boolean): void {
  writePersistedValue(AUDIO_STORAGE_KEYS.COACH_VOICE_ENABLED, enabled ? "1" : "0");
  if (!enabled) stopSpeaking();
}

export function isOpeningVoiceEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.OPENING_VOICE_ENABLED, false);
}

export function setOpeningVoiceEnabled(enabled: boolean): void {
  writePersistedValue(AUDIO_STORAGE_KEYS.OPENING_VOICE_ENABLED, enabled ? "1" : "0");
  if (!enabled) stopSpeaking();
}

export function getVoiceVolume(): number {
  return readNumPref(AUDIO_STORAGE_KEYS.VOICE_VOLUME, 1.0);
}

export function setVoiceVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, vol));
  writePersistedValue(AUDIO_STORAGE_KEYS.VOICE_VOLUME, String(clamped));
}

export function isHapticsEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.HAPTICS_ENABLED, true);
}

export function setHapticsEnabled(enabled: boolean): void {
  writePersistedValue(AUDIO_STORAGE_KEYS.HAPTICS_ENABLED, enabled ? "1" : "0");
}

export function triggerHaptic(pattern: number | number[] = 12): void {
  if (!isHapticsEnabled()) return;
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // ignore
  }
}

let audioCtx: AudioContext | null = null;
let masterGainNode: GainNode | null = null;

function getAudioChain(): { ctx: AudioContext; out: AudioNode } | null {
  if (typeof window === "undefined") return null;
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
      if (audioCtx) {
        const comp = audioCtx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.002;
        comp.release.value = 0.12;
        masterGainNode = audioCtx.createGain();
        masterGainNode.connect(comp);
        comp.connect(audioCtx.destination);
      }
    } catch {
      return null;
    }
  }
  if (!audioCtx || !masterGainNode) return null;
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return { ctx: audioCtx, out: masterGainNode };
}

function playTone(
  ctx: AudioContext,
  out: AudioNode,
  freqStart: number,
  freqEnd: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = "triangle",
  delaySec = 0
): void {
  const start = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), start + durationSec);

  const peak = Math.max(0.001, Math.min(0.95, gainPeak));
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.006, durationSec * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(out);
  osc.start(start);
  osc.stop(start + durationSec + 0.025);
}

function playNoiseBurst(
  ctx: AudioContext,
  out: AudioNode,
  durationSec: number,
  gainPeak: number,
  delaySec = 0
): void {
  const sampleRate = ctx.sampleRate || 44100;
  const frameCount = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, frameCount, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / frameCount);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 1550;
  filter.Q.value = 1.1;

  const gain = ctx.createGain();
  const start = ctx.currentTime + delaySec;
  gain.gain.setValueAtTime(Math.max(0.001, Math.min(0.95, gainPeak)), start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  source.start(start);
  source.stop(start + durationSec + 0.025);
}

export function playChessSound(kind: ChessSoundKind, forceVolume?: number): void {
  // Subtle mobile haptics on notable events
  if (kind === "capture" || kind === "check") triggerHaptic(12);
  else if (kind === "puzzle_correct") triggerHaptic([14, 40, 18]);
  else if (kind === "puzzle_wrong") triggerHaptic([28, 35, 28]);
  else if (kind === "game_over") triggerHaptic([18, 45, 28]);

  const vol = forceVolume !== undefined ? forceVolume : getSoundVolume();
  if (!isSoundEnabled() && forceVolume === undefined) return;
  if (vol <= 0.001) return;

  const chain = getAudioChain();
  if (!chain) return;
  const { ctx, out } = chain;
  if (masterGainNode) {
    masterGainNode.gain.setValueAtTime(Math.max(0, Math.min(1, vol)), ctx.currentTime);
  }

  try {
    switch (kind) {
      case "move":
        // Loud, crisp wooden click clearly audible on phone speakers
        playTone(ctx, out, 340, 130, 0.07, 0.58, "triangle");
        playNoiseBurst(ctx, out, 0.038, 0.34);
        break;
      case "capture":
        // Punchy double-thud capture
        playTone(ctx, out, 460, 145, 0.09, 0.72, "triangle");
        playNoiseBurst(ctx, out, 0.06, 0.52);
        break;
      case "castle":
        playTone(ctx, out, 320, 125, 0.065, 0.55, "triangle", 0);
        playTone(ctx, out, 370, 140, 0.07, 0.62, "triangle", 0.09);
        break;
      case "check":
        playTone(ctx, out, 330, 135, 0.06, 0.52, "triangle", 0);
        playTone(ctx, out, 780, 640, 0.17, 0.55, "sine", 0.02);
        break;
      case "game_over":
        playTone(ctx, out, 523.25, 523.25, 0.15, 0.48, "sine", 0);
        playTone(ctx, out, 659.25, 659.25, 0.15, 0.5, "sine", 0.13);
        playTone(ctx, out, 783.99, 783.99, 0.28, 0.55, "sine", 0.26);
        break;
      case "puzzle_correct":
        playTone(ctx, out, 523.25, 523.25, 0.12, 0.5, "sine", 0);
        playTone(ctx, out, 659.25, 659.25, 0.14, 0.54, "sine", 0.1);
        playTone(ctx, out, 1046.5, 1046.5, 0.24, 0.55, "sine", 0.2);
        break;
      case "puzzle_wrong":
        playTone(ctx, out, 230, 160, 0.2, 0.52, "sawtooth", 0);
        playTone(ctx, out, 180, 125, 0.18, 0.42, "triangle", 0.09);
        break;
    }
  } catch {
    // ignore Web Audio failures on restricted environments
  }
}

export function classifyMoveSound(opts: {
  san?: string | null;
  flags?: string | null;
  captured?: string | null;
  isCheck?: boolean;
  isGameOver?: boolean;
}): ChessSoundKind {
  if (opts.isGameOver) return "game_over";
  const san = opts.san || "";
  if (opts.isCheck || san.includes("+") || san.includes("#")) return "check";
  if (
    san.startsWith("O-O") ||
    san.startsWith("0-0") ||
    (opts.flags && (opts.flags.includes("k") || opts.flags.includes("q")))
  ) {
    return "castle";
  }
  if (opts.captured || san.includes("x")) return "capture";
  return "move";
}

interface NativeTtsBridge {
  isAvailable?: () => boolean;
  speak?: (text: string, volume: number, rate: number, pitch: number) => void;
  stop?: () => void;
}

function getNativeTts(): NativeTtsBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { ChessLabNativeTTS?: NativeTtsBridge }).ChessLabNativeTTS;
  if (!bridge || typeof bridge.speak !== "function") return null;
  try {
    if (typeof bridge.isAvailable === "function" && !bridge.isAvailable()) return null;
  } catch {
    return null;
  }
  return bridge;
}

let pendingSpeakTimer: ReturnType<typeof setTimeout> | null = null;
let lastSpokenKey = "";

export function isVoiceAvailable(): boolean {
  if (getNativeTts()) return true;
  if (typeof window !== "undefined" && "speechSynthesis" in window) return true;
  return false;
}

export function stopSpeaking(): void {
  if (pendingSpeakTimer !== null) {
    clearTimeout(pendingSpeakTimer);
    pendingSpeakTimer = null;
  }
  const nativeTts = getNativeTts();
  if (nativeTts && typeof nativeTts.stop === "function") {
    try {
      nativeTts.stop();
    } catch {
      // ignore
    }
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function speakText(
  text: string,
  channel: "coach" | "opening",
  dedupKey?: string,
  options?: { force?: boolean; volumeOverride?: number }
): void {
  if (typeof window === "undefined") return;
  if (!options?.force) {
    const enabled = channel === "coach" ? isCoachVoiceEnabled() : isOpeningVoiceEnabled();
    if (!enabled) return;
  }

  const vol = options?.volumeOverride !== undefined ? options.volumeOverride : getVoiceVolume();
  if (vol <= 0.001) return;

  const clean = text.replace(/[#*_`>]+/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return;
  if (!options?.force && dedupKey && dedupKey === lastSpokenKey) return;
  lastSpokenKey = dedupKey || clean;

  // Cancel any queued/in-flight utterance cleanly before starting the new one
  stopSpeaking();

  const safeVol = Math.max(0, Math.min(1, vol));
  const nativeTts = getNativeTts();
  if (nativeTts && typeof nativeTts.speak === "function") {
    try {
      nativeTts.speak(clean, safeVol, 1.02, 1.0);
      return;
    } catch {
      // Fall through to Web SpeechSynthesis
    }
  }

  if (!("speechSynthesis" in window)) return;

  // Small delay after cancel() avoids the Chromium/WebView bug where synchronous
  // cancel() + speak() silently drops the utterance.
  pendingSpeakTimer = setTimeout(() => {
    pendingSpeakTimer = null;
    try {
      const synth = window.speechSynthesis;
      if (synth.paused) {
        synth.resume();
      }
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = 1.02;
      utter.pitch = 1.0;
      utter.volume = safeVol;
      utter.lang = "en-US";
      try {
        const voices = synth.getVoices ? synth.getVoices() : [];
        const preferred =
          voices.find((v) => v.lang && v.lang.toLowerCase() === "en-us") ||
          voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
        if (preferred) utter.voice = preferred;
      } catch {
        // ignore voice selection failures
      }
      synth.speak(utter);
    } catch {
      // ignore TTS failures
    }
  }, 40);
}

export function resetSpeechDedup(): void {
  lastSpokenKey = "";
}
