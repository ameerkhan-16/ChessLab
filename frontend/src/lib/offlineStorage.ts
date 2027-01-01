import { Collection, GameDetail, GameReview, SavedVariation, TrainingPuzzle, User } from "../types/chess";

const DB_NAME = "chesslab_offline_db";
const DB_VERSION = 2;

export const STORAGE_KEYS = {
  SERVER_URL: "chesslab_server_url",
  OFFLINE_MODE: "chesslab_offline_mode",
  OFFLINE_USER: "chesslab_offline_user",
  OFFLINE_PIN: "chesslab_offline_pin",
  GEMINI_API_KEY: "chesslab_gemini_api_key",
  CHESSCOM_USERNAME: "chesslab_chesscom_username",
  LICHESS_USERNAME: "chesslab_lichess_username",
  USER_RATING: "chesslab_user_rating",
  SOLVED_PUZZLES: "chesslab_solved_puzzle_ids",
  PENDING_PUZZLES: "chesslab_pending_puzzle_ids",
  PUZZLE_STARS: "chesslab_puzzle_stars",
  PUZZLE_STREAK: "chesslab_puzzle_streak",
  PUZZLE_RESUME: "chesslab_puzzle_resume_state",
  BOT_STARS: "chesslab_bot_stars",
  BOT_DEFAULTS: "chesslab_bot_defaults",
  COMPLETED_DRILLS: "chesslab_completed_drill_ids",
  LICHESS_CACHE: "chesslab_lichess_explorer_cache",
};

/**
 * Keys mirrored between localStorage (fast, synchronous) and IndexedDB `app_state`
 * (durable across Android WebView force-closes & cache pressure).
 */
export const MIRRORED_PERSISTENCE_KEYS: string[] = [
  STORAGE_KEYS.OFFLINE_MODE,
  STORAGE_KEYS.OFFLINE_USER,
  STORAGE_KEYS.OFFLINE_PIN,
  STORAGE_KEYS.GEMINI_API_KEY,
  STORAGE_KEYS.CHESSCOM_USERNAME,
  STORAGE_KEYS.LICHESS_USERNAME,
  STORAGE_KEYS.USER_RATING,
  STORAGE_KEYS.SOLVED_PUZZLES,
  STORAGE_KEYS.PENDING_PUZZLES,
  STORAGE_KEYS.PUZZLE_STARS,
  STORAGE_KEYS.PUZZLE_STREAK,
  STORAGE_KEYS.PUZZLE_RESUME,
  STORAGE_KEYS.BOT_STARS,
  STORAGE_KEYS.BOT_DEFAULTS,
  STORAGE_KEYS.COMPLETED_DRILLS,
  "chesslab_theme",
  "chesslab_app_theme",
  "chesslab_board_theme",
  "chesslab_piece_theme",
  "chesslab_engine_id",
  "chesslab_engine_profile",
  "chesslab_engine_depth",
  "chesslab_review_speed_preset",
  "chesslab_review_movetime_ms",
  "chesslab_sound_enabled",
  "chesslab_sound_volume",
  "chesslab_coach_voice_enabled",
  "chesslab_opening_voice_enabled",
  "chesslab_voice_volume",
  "chesslab_haptics_enabled",
  "chesslab_review_show_arrows",
  "chesslab_review_show_classification",
  "chesslab_review_show_coach_bubble",
];

function safeLsGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLsSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore quota errors
  }
  // Fire-and-forget durable mirror to IndexedDB
  mirrorKeyToIdb(key, value);
}

function safeLsRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
  removeKeyFromIdb(key);
}

export function writePersistedValue(key: string, value: string | null): void {
  if (value === null) safeLsRemove(key);
  else safeLsSet(key, value);
}

export function getSavedChesscomUsername(): string {
  return (safeLsGet(STORAGE_KEYS.CHESSCOM_USERNAME) || "").trim();
}

export function setSavedChesscomUsername(username: string): void {
  const clean = username.trim();
  if (clean) safeLsSet(STORAGE_KEYS.CHESSCOM_USERNAME, clean);
}

export function getSavedLichessUsername(): string {
  return (safeLsGet(STORAGE_KEYS.LICHESS_USERNAME) || "").trim();
}

export function setSavedLichessUsername(username: string): void {
  const clean = username.trim();
  if (clean) safeLsSet(STORAGE_KEYS.LICHESS_USERNAME, clean);
}

export function getSavedUserRating(): number | null {
  const raw = safeLsGet(STORAGE_KEYS.USER_RATING);
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 100 || parsed > 3400) return null;
  return Math.round(parsed);
}

export function setSavedUserRating(rating: number | null): void {
  if (rating === null || !Number.isFinite(rating) || rating < 100 || rating > 3400) {
    safeLsRemove(STORAGE_KEYS.USER_RATING);
    return;
  }
  safeLsSet(STORAGE_KEYS.USER_RATING, String(Math.round(rating)));
}

export function getLocalPinHash(): string {
  return safeLsGet(STORAGE_KEYS.OFFLINE_PIN) || "";
}

const PBKDF2_ITERATIONS = 100_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePbkdf2Hex(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as unknown as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

export async function hashLocalPinPbkdf2(pin: string): Promise<string> {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const hashHex = await derivePbkdf2Hex(pin, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hashHex}`;
}

export function hashLocalPin(pin: string): string {
  let h = 2166136261;
  const salted = `chesslab_local_pin_v4::${pin}`;
  for (let i = 0; i < salted.length; i++) {
    h ^= salted.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `p_${(h >>> 0).toString(16)}`;
}

export async function setLocalPinAsync(pin: string): Promise<void> {
  const clean = pin.trim();
  if (!clean) {
    safeLsRemove(STORAGE_KEYS.OFFLINE_PIN);
    return;
  }
  if (globalThis.crypto?.subtle) {
    const hashed = await hashLocalPinPbkdf2(clean);
    safeLsSet(STORAGE_KEYS.OFFLINE_PIN, hashed);
    return;
  }
  safeLsSet(STORAGE_KEYS.OFFLINE_PIN, hashLocalPin(clean));
}

export function setLocalPin(pin: string): void {
  const clean = pin.trim();
  if (!clean) {
    safeLsRemove(STORAGE_KEYS.OFFLINE_PIN);
  } else {
    safeLsSet(STORAGE_KEYS.OFFLINE_PIN, hashLocalPin(clean));
  }
}

export async function verifyLocalPinAsync(pin: string): Promise<boolean> {
  const stored = getLocalPinHash();
  if (!stored) return true;
  const clean = pin.trim();
  if (stored.startsWith("pbkdf2$") && globalThis.crypto?.subtle) {
    const parts = stored.split("$");
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isFinite(iterations) || iterations < 10_000) return false;
    const salt = hexToBytes(parts[2]);
    const expected = parts[3];
    const actual = await derivePbkdf2Hex(clean, salt, iterations);
    return timingSafeEqualStr(actual, expected);
  }
  // Legacy FNV-1a verification + automatic upgrade to PBKDF2 on success
  const ok = hashLocalPin(clean) === stored;
  if (ok && globalThis.crypto?.subtle) {
    const upgraded = await hashLocalPinPbkdf2(clean);
    safeLsSet(STORAGE_KEYS.OFFLINE_PIN, upgraded);
  }
  return ok;
}

export function verifyLocalPin(pin: string): boolean {
  const stored = getLocalPinHash();
  if (!stored) return true;
  if (stored.startsWith("pbkdf2$")) {
    // Callers with PBKDF2 hashes must use verifyLocalPinAsync
    return false;
  }
  return hashLocalPin(pin.trim()) === stored;
}

export function getSolvedPuzzleIds(): Set<string> {
  try {
    const raw = safeLsGet(STORAGE_KEYS.SOLVED_PUZZLES);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function markPuzzleIdSolved(puzzleKey: string): Set<string> {
  const set = getSolvedPuzzleIds();
  if (puzzleKey) {
    set.add(puzzleKey);
    safeLsSet(STORAGE_KEYS.SOLVED_PUZZLES, JSON.stringify(Array.from(set)));
    removePuzzlePending(puzzleKey);
  }
  return set;
}

export function getPendingPuzzleIds(): Set<string> {
  try {
    const raw = safeLsGet(STORAGE_KEYS.PENDING_PUZZLES);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function markPuzzlePending(puzzleKey: string): Set<string> {
  const set = getPendingPuzzleIds();
  if (puzzleKey && !getSolvedPuzzleIds().has(puzzleKey)) {
    set.add(puzzleKey);
    safeLsSet(STORAGE_KEYS.PENDING_PUZZLES, JSON.stringify(Array.from(set)));
  }
  return set;
}

export function removePuzzlePending(puzzleKey: string): Set<string> {
  const set = getPendingPuzzleIds();
  if (puzzleKey && set.has(puzzleKey)) {
    set.delete(puzzleKey);
    safeLsSet(STORAGE_KEYS.PENDING_PUZZLES, JSON.stringify(Array.from(set)));
  }
  return set;
}

export type StarCount = 1 | 2 | 3;

export function getPuzzleStarsMap(): Record<string, StarCount> {
  try {
    const raw = safeLsGet(STORAGE_KEYS.PUZZLE_STARS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, StarCount> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (n >= 1 && n <= 3) out[k] = Math.round(n) as StarCount;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Record stars earned for a puzzle (1..3), always retaining the highest count ever earned.
 * Also marks the puzzle solved in the solved set.
 */
export function recordPuzzleStars(puzzleKey: string, stars: StarCount): Record<string, StarCount> {
  const map = getPuzzleStarsMap();
  if (!puzzleKey) return map;
  const clamped = Math.max(1, Math.min(3, Math.round(stars))) as StarCount;
  const existing = map[puzzleKey] || 0;
  if (clamped > existing) {
    map[puzzleKey] = clamped;
  }
  safeLsSet(STORAGE_KEYS.PUZZLE_STARS, JSON.stringify(map));
  markPuzzleIdSolved(puzzleKey);
  return map;
}

export function getPuzzleStreak(): number {
  const raw = safeLsGet(STORAGE_KEYS.PUZZLE_STREAK);
  const n = Number(raw || 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function setPuzzleStreak(streak: number): void {
  const next = Math.max(0, Math.floor(streak));
  safeLsSet(STORAGE_KEYS.PUZZLE_STREAK, String(next));
}

export function getPuzzleJourneyStats(puzzleStarsMap?: Record<string, StarCount>, solvedIds?: Set<string>) {
  const starsMap = puzzleStarsMap || getPuzzleStarsMap();
  const solved = solvedIds || getSolvedPuzzleIds();
  let totalStars = 0;
  let threeStars = 0;
  let twoStars = 0;
  let oneStar = 0;
  const counted = new Set<string>(Object.keys(starsMap));
  for (const val of Object.values(starsMap)) {
    totalStars += val;
    if (val === 3) threeStars++;
    else if (val === 2) twoStars++;
    else oneStar++;
  }
  // Legacy solved puzzles without star records count as solved (no inflated stars)
  const solvedCount = new Set<string>([...counted, ...Array.from(solved)]).size;
  return {
    solvedCount,
    totalStars,
    threeStars,
    twoStars,
    oneStar,
  };
}

export interface BotVictoryRecord {
  stars: StarCount;
  wins: number;
  bestAt: string;
}

export function getBotStarsMap(): Record<string, BotVictoryRecord> {
  try {
    const raw = safeLsGet(STORAGE_KEYS.BOT_STARS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, BotVictoryRecord> = {};
    for (const [botId, rec] of Object.entries(parsed)) {
      if (rec && typeof rec === "object") {
        const r = rec as any;
        const stars = Math.max(1, Math.min(3, Math.round(Number(r.stars || 0)))) as StarCount;
        const wins = Math.max(1, Math.round(Number(r.wins || 1)));
        if (stars >= 1) {
          out[botId] = {
            stars,
            wins,
            bestAt: typeof r.bestAt === "string" ? r.bestAt : new Date().toISOString(),
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Record a victory against a bot, always keeping the highest star count earned.
 */
export function recordBotVictory(botId: string, stars: StarCount): Record<string, BotVictoryRecord> {
  const map = getBotStarsMap();
  if (!botId) return map;
  const clamped = Math.max(1, Math.min(3, Math.round(stars))) as StarCount;
  const prev = map[botId];
  map[botId] = {
    stars: prev && prev.stars > clamped ? prev.stars : clamped,
    wins: (prev?.wins || 0) + 1,
    bestAt: !prev || clamped > prev.stars ? new Date().toISOString() : prev.bestAt,
  };
  safeLsSet(STORAGE_KEYS.BOT_STARS, JSON.stringify(map));
  return map;
}

export interface BotDefaults {
  showEvalBar: boolean;
  allowTakebacks: boolean;
  sidePreference: "white" | "black" | "random";
}

export function getBotDefaults(): BotDefaults {
  try {
    const raw = safeLsGet(STORAGE_KEYS.BOT_DEFAULTS);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        showEvalBar: Boolean(p?.showEvalBar ?? false),
        allowTakebacks: Boolean(p?.allowTakebacks ?? false),
        sidePreference:
          p?.sidePreference === "black" || p?.sidePreference === "random" ? p.sidePreference : "white",
      };
    }
  } catch {
    // ignore
  }
  return { showEvalBar: false, allowTakebacks: false, sidePreference: "white" };
}

export function saveBotDefaults(patch: Partial<BotDefaults>): BotDefaults {
  const next = { ...getBotDefaults(), ...patch };
  safeLsSet(STORAGE_KEYS.BOT_DEFAULTS, JSON.stringify(next));
  return next;
}

export function getCompletedDrillIds(): Set<string> {
  try {
    const raw = safeLsGet(STORAGE_KEYS.COMPLETED_DRILLS);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function markDrillCompleted(drillId: string): Set<string> {
  const set = getCompletedDrillIds();
  if (drillId) {
    set.add(drillId);
    safeLsSet(STORAGE_KEYS.COMPLETED_DRILLS, JSON.stringify(Array.from(set)));
  }
  return set;
}

export interface PuzzleResumeState {
  tier: string;
  modeTheme: string;
  side?: "all" | "white" | "black";
  statusFilter?: "all" | "pending" | "solved" | "unsolved";
  genIdx: number;
  genPuzzleKey?: string;
}

export function getPuzzleResumeState(): PuzzleResumeState | null {
  try {
    const raw = safeLsGet(STORAGE_KEYS.PUZZLE_RESUME);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        tier: typeof parsed.tier === "string" ? parsed.tier : "all",
        modeTheme: typeof parsed.modeTheme === "string" ? parsed.modeTheme : "all",
        side: parsed.side === "white" || parsed.side === "black" ? parsed.side : "all",
        ...(parsed.statusFilter === "pending" || parsed.statusFilter === "solved" || parsed.statusFilter === "unsolved"
          ? { statusFilter: parsed.statusFilter }
          : {}),
        genIdx: typeof parsed.genIdx === "number" && parsed.genIdx >= 0 ? parsed.genIdx : 0,
        genPuzzleKey: typeof parsed.genPuzzleKey === "string" ? parsed.genPuzzleKey : undefined,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function savePuzzleResumeState(state: PuzzleResumeState): void {
  safeLsSet(STORAGE_KEYS.PUZZLE_RESUME, JSON.stringify(state));
}

export function isCapacitorNative(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as any;
  return (
    window.location.protocol === "capacitor:" ||
    Boolean(w.Capacitor?.isNativePlatform?.()) ||
    Boolean(w.Capacitor?.platform && w.Capacitor.platform !== "web")
  );
}

export function getServerUrl(): string {
  if (typeof window === "undefined") return import.meta.env.VITE_API_BASE || "";
  const saved = (safeLsGet(STORAGE_KEYS.SERVER_URL) || "").trim();
  const base = saved || (import.meta.env.VITE_API_BASE || "").trim();
  return base.replace(/\/+$/, "");
}

export function isPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  // localhost and 127.x.x.x
  if (lower === "localhost" || lower.startsWith("127.")) return true;
  // 10.x.x.x
  if (lower.startsWith("10.")) return true;
  // 172.16.x.x to 172.31.x.x
  if (lower.startsWith("172.")) {
    const parts = lower.split(".");
    if (parts.length >= 2) {
      const second = parseInt(parts[1], 10);
      if (second >= 16 && second <= 31) return true;
    }
  }
  // 192.168.x.x
  if (lower.startsWith("192.168.")) return true;
  // 10.0.2.2 is the Android localhost workaround
  if (lower === "10.0.2.2") return true;
  return false;
}

export function validateServerUrl(raw: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return { valid: true, normalized: "" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalized: "",
      error: "Please enter a valid http:// or https:// address (e.g. http://192.168.1.50:8000).",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      valid: false,
      normalized: "",
      error: "Server URL must start with http:// or https://.",
    };
  }
  if (!parsed.hostname) {
    return {
      valid: false,
      normalized: "",
      error: "Server URL must include a valid host or IP address.",
    };
  }
  // Block http:// to public hosts; allow http:// only for private/loopback addresses
  if (parsed.protocol === "http:" && !isPrivateHost(parsed.hostname)) {
    return {
      valid: false,
      normalized: "",
      error: "Public servers must use https://. Only home network addresses can use http://.",
    };
  }
  return { valid: true, normalized: parsed.origin + parsed.pathname.replace(/\/+$/, "") };
}

export function setServerUrl(url: string) {
  const clean = url.trim().replace(/\/+$/, "");
  if (!clean) {
    safeLsRemove(STORAGE_KEYS.SERVER_URL);
  } else {
    safeLsSet(STORAGE_KEYS.SERVER_URL, clean);
  }
}

export function isOfflineStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const flag = safeLsGet(STORAGE_KEYS.OFFLINE_MODE);
  if (flag === "1") return true;
  if (flag === "0") return false;
  // On Capacitor Android/iOS with no explicit remote server URL, default to 100% standalone offline mode.
  return isCapacitorNative() && !getServerUrl();
}

export function setOfflineStandaloneMode(enabled: boolean) {
  safeLsSet(STORAGE_KEYS.OFFLINE_MODE, enabled ? "1" : "0");
}

export function getDefaultOfflineUser(): User {
  try {
    const raw = safeLsGet(STORAGE_KEYS.OFFLINE_USER);
    if (raw) return JSON.parse(raw) as User;
  } catch {
    // ignore parse error
  }
  const fresh: User = {
    id: "local-player",
    username: "Player",
    email: null,
    phone: null,
    is_verified: true,
    chesscom_username: null,
    lichess_username: null,
    created_at: new Date().toISOString(),
    preferences: {
      theme: "light",
      app_theme: "daylight",
      board_theme: "classic-wood",
      piece_theme: "standard",
      coach_level: "intermediate",
      engine_id: "stockfish-19-lite",
      engine_profile: "balanced",
      engine_depth: 14,
      engine_multipv: 3,
      engine_threads: 1,
    },
  };
  safeLsSet(STORAGE_KEYS.OFFLINE_USER, JSON.stringify(fresh));
  return fresh;
}

export function saveOfflineUser(user: User) {
  safeLsSet(STORAGE_KEYS.OFFLINE_USER, JSON.stringify(user));
}

export interface PuzzleProgressRecord {
  puzzle_key: string;
  attempts: number;
  solved_count: number;
  best_stars?: number;
  last_result: "solved" | "failed" | null;
  repetitions: number;
  interval_days: number;
  ease_factor: number;
  next_review_at: string;
}

type StoreName =
  | "games"
  | "collections"
  | "reviews"
  | "variations"
  | "user_puzzles"
  | "puzzle_progress"
  | "app_state";

interface AppStateEntry {
  key: string;
  value: string;
  updated_at: number;
}

const memFallback: Record<StoreName, Map<string, any>> = {
  games: new Map(),
  collections: new Map(),
  reviews: new Map(),
  variations: new Map(),
  user_puzzles: new Map(),
  puzzle_progress: new Map(),
  app_state: new Map(),
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("games")) db.createObjectStore("games", { keyPath: "id" });
        if (!db.objectStoreNames.contains("collections")) db.createObjectStore("collections", { keyPath: "id" });
        if (!db.objectStoreNames.contains("reviews")) db.createObjectStore("reviews", { keyPath: "game_id" });
        if (!db.objectStoreNames.contains("variations")) db.createObjectStore("variations", { keyPath: "id" });
        if (!db.objectStoreNames.contains("user_puzzles")) db.createObjectStore("user_puzzles", { keyPath: "id" });
        if (!db.objectStoreNames.contains("puzzle_progress")) db.createObjectStore("puzzle_progress", { keyPath: "puzzle_key" });
        if (!db.objectStoreNames.contains("app_state")) db.createObjectStore("app_state", { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
    });
  }
  return dbPromise;
}

function mirrorKeyToIdb(key: string, value: string): void {
  if (!MIRRORED_PERSISTENCE_KEYS.includes(key)) return;
  const entry: AppStateEntry = { key, value, updated_at: Date.now() };
  memFallback.app_state.set(key, entry);
  if (typeof indexedDB === "undefined") return;
  openDb()
    .then((db) => {
      const tx = db.transaction("app_state", "readwrite");
      tx.objectStore("app_state").put(entry);
    })
    .catch(() => {
      // ignore if IDB blocked
    });
}

function removeKeyFromIdb(key: string): void {
  if (!MIRRORED_PERSISTENCE_KEYS.includes(key)) return;
  memFallback.app_state.delete(key);
  if (typeof indexedDB === "undefined") return;
  openDb()
    .then((db) => {
      const tx = db.transaction("app_state", "readwrite");
      tx.objectStore("app_state").delete(key);
    })
    .catch(() => {
      // ignore
    });
}

/**
 * Flush all current mirrored localStorage keys into IndexedDB immediately.
 */
export async function flushMirroredPersistenceToIdb(): Promise<void> {
  if (typeof window === "undefined") return;
  const entries: AppStateEntry[] = [];
  const now = Date.now();
  for (const key of MIRRORED_PERSISTENCE_KEYS) {
    const val = safeLsGet(key);
    if (val !== null) {
      entries.push({ key, value: val, updated_at: now });
    }
  }
  if (!entries.length) return;
  await idbPutBatch("app_state", entries, (e) => e.key);
}

/**
 * Restore any missing mirrored localStorage entries from IndexedDB on app boot,
 * and merge puzzle stars / solved IDs / bot stars conservatively (never losing progress).
 */
export async function hydratePersistenceFromIdb(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    // Request persistent storage quota on Android WebView / browsers where supported
    (navigator as any)?.storage?.persist?.().catch?.(() => {});
  } catch {
    // ignore
  }
  try {
    const entries = await idbGetAll<AppStateEntry>("app_state");
    const idbByKey = new Map(entries.map((e) => [e.key, e.value]));

    for (const key of MIRRORED_PERSISTENCE_KEYS) {
      const lsVal = safeLsGet(key);
      const idbVal = idbByKey.get(key);
      if (lsVal === null && typeof idbVal === "string") {
        try {
          localStorage.setItem(key, idbVal);
        } catch {
          // ignore
        }
      } else if (lsVal !== null && typeof idbVal === "string") {
        // Union/max merge for additive progress keys so neither storage loses earned stars
        if (key === STORAGE_KEYS.SOLVED_PUZZLES) {
          try {
            const a: string[] = JSON.parse(lsVal);
            const b: string[] = JSON.parse(idbVal);
            const merged = JSON.stringify(Array.from(new Set([...(a || []), ...(b || [])])));
            localStorage.setItem(key, merged);
            mirrorKeyToIdb(key, merged);
          } catch {
            // ignore
          }
        } else if (key === STORAGE_KEYS.PUZZLE_STARS) {
          try {
            const a: Record<string, number> = JSON.parse(lsVal) || {};
            const b: Record<string, number> = JSON.parse(idbVal) || {};
            const merged: Record<string, number> = { ...b };
            for (const [pk, sv] of Object.entries(a)) {
              merged[pk] = Math.max(Number(merged[pk] || 0), Number(sv || 0));
            }
            const raw = JSON.stringify(merged);
            localStorage.setItem(key, raw);
            mirrorKeyToIdb(key, raw);
          } catch {
            // ignore
          }
        } else if (key === STORAGE_KEYS.PENDING_PUZZLES) {
          try {
            const a: string[] = JSON.parse(lsVal) || [];
            const b: string[] = JSON.parse(idbVal) || [];
            const solved = getSolvedPuzzleIds();
            const raw = JSON.stringify(Array.from(new Set([...a, ...b])).filter((k) => !solved.has(k)));
            localStorage.setItem(key, raw);
            mirrorKeyToIdb(key, raw);
          } catch {
            // ignore
          }
        } else if (key === STORAGE_KEYS.COMPLETED_DRILLS) {
          try {
            const a: string[] = JSON.parse(lsVal) || [];
            const b: string[] = JSON.parse(idbVal) || [];
            const merged = JSON.stringify(Array.from(new Set([...a, ...b])));
            localStorage.setItem(key, merged);
            mirrorKeyToIdb(key, merged);
          } catch {
            // ignore
          }
        } else if (key === STORAGE_KEYS.BOT_STARS) {
          try {
            const a: Record<string, BotVictoryRecord> = JSON.parse(lsVal) || {};
            const b: Record<string, BotVictoryRecord> = JSON.parse(idbVal) || {};
            const merged: Record<string, BotVictoryRecord> = { ...b };
            for (const [bid, rec] of Object.entries(a)) {
              const prev = merged[bid];
              if (!prev) merged[bid] = rec;
              else {
                merged[bid] = {
                  stars: (Math.max(prev.stars, rec.stars) as StarCount),
                  wins: Math.max(prev.wins, rec.wins),
                  bestAt: rec.stars >= prev.stars ? rec.bestAt : prev.bestAt,
                };
              }
            }
            const raw = JSON.stringify(merged);
            localStorage.setItem(key, raw);
            mirrorKeyToIdb(key, raw);
          } catch {
            // ignore
          }
        }
      } else if (lsVal !== null && idbVal === undefined) {
        mirrorKeyToIdb(key, lsVal);
      }
    }

    // Also pull any solved/star progress stored directly in IDB puzzle_progress store
    const progList = await idbGetAll<PuzzleProgressRecord>("puzzle_progress");
    if (progList.length > 0) {
      const solved = getSolvedPuzzleIds();
      const stars = getPuzzleStarsMap();
      let solvedDirty = false;
      let starsDirty = false;
      for (const pr of progList) {
        if (pr.solved_count > 0 && pr.puzzle_key && !solved.has(pr.puzzle_key)) {
          solved.add(pr.puzzle_key);
          solvedDirty = true;
        }
        if (pr.best_stars && pr.best_stars >= 1 && pr.puzzle_key) {
          const st = Math.max(1, Math.min(3, Math.round(pr.best_stars))) as StarCount;
          if (!stars[pr.puzzle_key] || st > stars[pr.puzzle_key]) {
            stars[pr.puzzle_key] = st;
            starsDirty = true;
          }
        }
      }
      if (solvedDirty) safeLsSet(STORAGE_KEYS.SOLVED_PUZZLES, JSON.stringify(Array.from(solved)));
      if (starsDirty) safeLsSet(STORAGE_KEYS.PUZZLE_STARS, JSON.stringify(stars));
    }
  } catch {
    // ignore
  }
}

async function idbGetAll<T>(store: StoreName): Promise<T[]> {
  try {
    const db = await openDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve((req.result || []) as T[]);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return Array.from(memFallback[store].values()) as T[];
  }
}

async function idbGet<T>(store: StoreName, key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve((req.result as T) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return (memFallback[store].get(key) as T) || null;
  }
}

async function idbPut<T>(store: StoreName, item: T, keyHint?: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const rec = item as any;
    const k = keyHint || rec.id || rec.game_id || rec.puzzle_key || rec.key;
    if (k) memFallback[store].set(k, item);
  }
}

async function idbPutBatch<T>(store: StoreName, items: T[], keyHint?: (item: T) => string): Promise<void> {
  if (!items.length) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      const os = tx.objectStore(store);
      for (const item of items) {
        os.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    for (const item of items) {
      const rec = item as any;
      const k = keyHint ? keyHint(item) : rec.id || rec.game_id || rec.puzzle_key || rec.key;
      if (k) memFallback[store].set(k, item);
    }
  }
}

async function idbDelete(store: StoreName, key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memFallback[store].delete(key);
  }
}

export interface StoredOfflineGame extends GameDetail {
  dedup_hash: string;
  epds: string[];
}

export interface StoredOfflineReview {
  id: string;
  game_id: string;
  engine_name: string;
  depth: number;
  summary: GameReview["summary"];
  moves_analysis: GameReview["moves_analysis"];
  updated_at: string;
}

export const offlineStore = {
  getAllGames: () => idbGetAll<StoredOfflineGame>("games"),
  getGame: (id: string) => idbGet<StoredOfflineGame>("games", id),
  putGame: (g: StoredOfflineGame) => idbPut("games", g, g.id),
  putGamesBatch: (games: StoredOfflineGame[]) => idbPutBatch("games", games, (g) => g.id),
  deleteGame: (id: string) => idbDelete("games", id),

  getAllCollections: () => idbGetAll<Collection>("collections"),
  getCollection: (id: string) => idbGet<Collection>("collections", id),
  putCollection: (c: Collection) => idbPut("collections", c, c.id),
  deleteCollection: (id: string) => idbDelete("collections", id),

  getAllReviews: () => idbGetAll<StoredOfflineReview>("reviews"),
  getReview: (gameId: string) => idbGet<StoredOfflineReview>("reviews", gameId),
  putReview: (r: StoredOfflineReview) => idbPut("reviews", r, r.game_id),
  deleteReview: (gameId: string) => idbDelete("reviews", gameId),

  getAllVariations: () => idbGetAll<SavedVariation>("variations"),
  putVariation: (v: SavedVariation) => idbPut("variations", v, v.id),
  deleteVariation: (id: string) => idbDelete("variations", id),

  getAllUserPuzzles: () => idbGetAll<TrainingPuzzle>("user_puzzles"),
  getUserPuzzle: (id: string) => idbGet<TrainingPuzzle>("user_puzzles", id),
  putUserPuzzle: (p: TrainingPuzzle) => idbPut("user_puzzles", p, p.id),

  getAllPuzzleProgress: () => idbGetAll<PuzzleProgressRecord>("puzzle_progress"),
  getPuzzleProgress: (key: string) => idbGet<PuzzleProgressRecord>("puzzle_progress", key),
  putPuzzleProgress: (p: PuzzleProgressRecord) => idbPut("puzzle_progress", p, p.puzzle_key),
};

/**
 * Wipe all local user data: localStorage, IndexedDB stores, memory fallback,
 * and Capacitor Preferences (on Android/iOS).
 */
export async function clearAllLocalData(): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
  }
  for (const store of Object.keys(memFallback) as StoreName[]) {
    memFallback[store].clear();
  }
  if (typeof indexedDB !== "undefined") {
    try {
      const db = await openDb();
      const storeNames = Array.from(db.objectStoreNames);
      if (storeNames.length > 0) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(storeNames, "readwrite");
          for (const name of storeNames) {
            tx.objectStore(name).clear();
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
      db.close();
      dbPromise = null;
    } catch {
      // ignore
    }
  }
  if (isCapacitorNative()) {
    try {
      const { Preferences } = await import("@capacitor/preferences");
      await Preferences.clear();
    } catch {
      // ignore if plugin unavailable
    }
  }
}

export interface ChessLabBackupPayload {
  format: "chesslab-backup";
  version: 1;
  exportedAt: string;
  settings: Record<string, string>;
  data: {
    games: StoredOfflineGame[];
    collections: Collection[];
    reviews: StoredOfflineReview[];
    variations: SavedVariation[];
    user_puzzles: TrainingPuzzle[];
    puzzle_progress: PuzzleProgressRecord[];
  };
}

/**
 * Export all local games, puzzle progress/stars, daily history, and app settings
 * as a single JSON payload. Never includes any Gemini API key.
 */
export async function exportLocalBackup(): Promise<ChessLabBackupPayload> {
  const settings: Record<string, string> = {};
  const excludedKeys = new Set<string>([STORAGE_KEYS.GEMINI_API_KEY]);

  if (typeof window !== "undefined") {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || excludedKeys.has(key)) continue;
        if (key.startsWith("chesslab_") || MIRRORED_PERSISTENCE_KEYS.includes(key)) {
          const val = localStorage.getItem(key);
          if (val !== null) settings[key] = val;
        }
      }
    } catch {
      // ignore storage read errors
    }
  }

  const [games, collections, reviews, variations, user_puzzles, puzzle_progress] = await Promise.all([
    offlineStore.getAllGames(),
    offlineStore.getAllCollections(),
    offlineStore.getAllReviews(),
    offlineStore.getAllVariations(),
    offlineStore.getAllUserPuzzles(),
    offlineStore.getAllPuzzleProgress(),
  ]);

  return {
    format: "chesslab-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    data: {
      games,
      collections,
      reviews,
      variations,
      user_puzzles,
      puzzle_progress,
    },
  };
}

/**
 * Validate and restore a JSON backup produced by exportLocalBackup().
 */
export async function restoreLocalBackup(
  rawJson: string
): Promise<{ games: number; reviews: number; puzzles: number }> {
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid JSON file. Please select a valid ChessLab backup.");
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.format !== "chesslab-backup" ||
    typeof parsed.version !== "number" ||
    !parsed.data ||
    typeof parsed.data !== "object" ||
    !parsed.settings ||
    typeof parsed.settings !== "object" ||
    Array.isArray(parsed.settings)
  ) {
    throw new Error("Unrecognized or corrupt ChessLab backup file.");
  }

  const arrayFields = [
    "games",
    "collections",
    "reviews",
    "variations",
    "user_puzzles",
    "puzzle_progress",
  ] as const;
  for (const field of arrayFields) {
    if (parsed.data[field] !== undefined && !Array.isArray(parsed.data[field])) {
      throw new Error(`Corrupt backup: "${field}" must be a list.`);
    }
  }

  const games: StoredOfflineGame[] = parsed.data.games || [];
  const collections: Collection[] = parsed.data.collections || [];
  const reviews: StoredOfflineReview[] = parsed.data.reviews || [];
  const variations: SavedVariation[] = parsed.data.variations || [];
  const userPuzzles: TrainingPuzzle[] = parsed.data.user_puzzles || [];
  const puzzleProgress: PuzzleProgressRecord[] = parsed.data.puzzle_progress || [];

  // Preserve any existing Gemini API key on device while replacing other local data
  const existingGeminiKey = safeLsGet(STORAGE_KEYS.GEMINI_API_KEY);
  await clearAllLocalData();
  if (existingGeminiKey) {
    safeLsSet(STORAGE_KEYS.GEMINI_API_KEY, existingGeminiKey);
  }

  for (const [key, val] of Object.entries(parsed.settings)) {
    if (key === STORAGE_KEYS.GEMINI_API_KEY) continue;
    if (typeof val === "string") {
      writePersistedValue(key, val);
    }
  }

  await Promise.all([
    offlineStore.putGamesBatch(games),
    idbPutBatch("collections", collections, (c) => c.id),
    idbPutBatch("reviews", reviews, (r) => r.game_id),
    idbPutBatch("variations", variations, (v) => v.id),
    idbPutBatch("user_puzzles", userPuzzles, (p) => p.id),
    idbPutBatch("puzzle_progress", puzzleProgress, (p) => p.puzzle_key),
  ]);

  return {
    games: games.length,
    reviews: reviews.length,
    puzzles: puzzleProgress.length + userPuzzles.length,
  };
}
