/**
 * Offline-safe Web Audio API chess sound effects + SpeechSynthesis TTS helper.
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

export const AUDIO_STORAGE_KEYS = {
  SOUND_ENABLED: "chesslab_sound_enabled",
  COACH_VOICE_ENABLED: "chesslab_coach_voice_enabled",
  OPENING_VOICE_ENABLED: "chesslab_opening_voice_enabled",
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

export function isSoundEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.SOUND_ENABLED, true);
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUDIO_STORAGE_KEYS.SOUND_ENABLED, enabled ? "1" : "0");
  } catch {
    // ignore
  }
}

export function isCoachVoiceEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.COACH_VOICE_ENABLED, false);
}

export function setCoachVoiceEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUDIO_STORAGE_KEYS.COACH_VOICE_ENABLED, enabled ? "1" : "0");
    if (!enabled) stopSpeaking();
  } catch {
    // ignore
  }
}

export function isOpeningVoiceEnabled(): boolean {
  return readBoolPref(AUDIO_STORAGE_KEYS.OPENING_VOICE_ENABLED, false);
}

export function setOpeningVoiceEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUDIO_STORAGE_KEYS.OPENING_VOICE_ENABLED, enabled ? "1" : "0");
    if (!enabled) stopSpeaking();
  } catch {
    // ignore
  }
}

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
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

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainPeak, start + Math.min(0.008, durationSec * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

function playNoiseBurst(ctx: AudioContext, durationSec: number, gainPeak: number, delaySec = 0): void {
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
  filter.frequency.value = 1400;
  filter.Q.value = 1.4;

  const gain = ctx.createGain();
  const start = ctx.currentTime + delaySec;
  gain.gain.setValueAtTime(gainPeak, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  source.start(start);
  source.stop(start + durationSec + 0.02);
}

export function playChessSound(kind: ChessSoundKind): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    switch (kind) {
      case "move":
        // Crisp wooden click
        playTone(ctx, 290, 115, 0.055, 0.16, "triangle");
        playNoiseBurst(ctx, 0.03, 0.06);
        break;
      case "capture":
        // Sharper double-thud capture
        playTone(ctx, 420, 140, 0.075, 0.22, "triangle");
        playNoiseBurst(ctx, 0.05, 0.16);
        break;
      case "castle":
        // Two quick wood clicks
        playTone(ctx, 280, 115, 0.05, 0.15, "triangle", 0);
        playTone(ctx, 320, 130, 0.055, 0.17, "triangle", 0.085);
        break;
      case "check":
        // Crisp alert ping + thud
        playTone(ctx, 300, 130, 0.05, 0.14, "triangle", 0);
        playTone(ctx, 740, 620, 0.14, 0.14, "sine", 0.02);
        break;
      case "game_over":
        playTone(ctx, 523.25, 523.25, 0.13, 0.14, "sine", 0);
        playTone(ctx, 659.25, 659.25, 0.13, 0.14, "sine", 0.12);
        playTone(ctx, 783.99, 783.99, 0.24, 0.16, "sine", 0.24);
        break;
      case "puzzle_correct":
        playTone(ctx, 523.25, 523.25, 0.1, 0.14, "sine", 0);
        playTone(ctx, 659.25, 659.25, 0.12, 0.15, "sine", 0.09);
        playTone(ctx, 1046.5, 1046.5, 0.2, 0.14, "sine", 0.18);
        break;
      case "puzzle_wrong":
        playTone(ctx, 220, 155, 0.18, 0.16, "sawtooth", 0);
        playTone(ctx, 175, 125, 0.16, 0.12, "triangle", 0.08);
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

export function stopSpeaking(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

let lastSpokenKey = "";

export function speakText(
  text: string,
  channel: "coach" | "opening",
  dedupKey?: string
): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const enabled = channel === "coach" ? isCoachVoiceEnabled() : isOpeningVoiceEnabled();
  if (!enabled) return;

  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return;
  if (dedupKey && dedupKey === lastSpokenKey) return;
  lastSpokenKey = dedupKey || clean;

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = 1.02;
    utter.pitch = 1.0;
    utter.lang = "en-US";
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore TTS failures
  }
}

export function resetSpeechDedup(): void {
  lastSpokenKey = "";
}
