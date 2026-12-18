import { Collection, GameDetail, GameReview, SavedVariation, TrainingPuzzle, User } from "../types/chess";

const DB_NAME = "chesslab_offline_db";
const DB_VERSION = 1;

export const STORAGE_KEYS = {
  SERVER_URL: "chesslab_server_url",
  OFFLINE_MODE: "chesslab_offline_mode",
  OFFLINE_USER: "chesslab_offline_user",
  LICHESS_CACHE: "chesslab_lichess_explorer_cache",
};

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
  const saved = (localStorage.getItem(STORAGE_KEYS.SERVER_URL) || "").trim();
  const base = saved || (import.meta.env.VITE_API_BASE || "").trim();
  return base.replace(/\/+$/, "");
}

export function setServerUrl(url: string) {
  const clean = url.trim().replace(/\/+$/, "");
  if (!clean) {
    localStorage.removeItem(STORAGE_KEYS.SERVER_URL);
  } else {
    localStorage.setItem(STORAGE_KEYS.SERVER_URL, clean);
  }
}

export function isOfflineStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const flag = localStorage.getItem(STORAGE_KEYS.OFFLINE_MODE);
  if (flag === "1") return true;
  if (flag === "0") return false;
  // On Capacitor Android/iOS with no explicit remote server URL, default to 100% standalone offline mode.
  return isCapacitorNative() && !getServerUrl();
}

export function setOfflineStandaloneMode(enabled: boolean) {
  localStorage.setItem(STORAGE_KEYS.OFFLINE_MODE, enabled ? "1" : "0");
}

export function getDefaultOfflineUser(): User {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.OFFLINE_USER);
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
  try {
    localStorage.setItem(STORAGE_KEYS.OFFLINE_USER, JSON.stringify(fresh));
  } catch {
    // ignore
  }
  return fresh;
}

export function saveOfflineUser(user: User) {
  try {
    localStorage.setItem(STORAGE_KEYS.OFFLINE_USER, JSON.stringify(user));
  } catch {
    // ignore
  }
}

export interface PuzzleProgressRecord {
  puzzle_key: string;
  attempts: number;
  solved_count: number;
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
  | "puzzle_progress";

const memFallback: Record<StoreName, Map<string, any>> = {
  games: new Map(),
  collections: new Map(),
  reviews: new Map(),
  variations: new Map(),
  user_puzzles: new Map(),
  puzzle_progress: new Map(),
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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
    });
  }
  return dbPromise;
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
    const k = keyHint || rec.id || rec.game_id || rec.puzzle_key;
    if (k) memFallback[store].set(k, item);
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
