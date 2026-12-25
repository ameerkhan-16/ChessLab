export interface CachedEvalEntry {
  key: string;
  lookupKey: string;
  epd: string;
  depth: number;
  multiPv: number;
  engineId: string;
  eval_cp: number | null;
  mate: number | null;
  best_move_uci: string | null;
  pv_uci: string[];
  multipv: Array<{ eval_cp: number | null; mate: number | null; pv_uci: string[] }>;
  updatedAt: number;
}

const EVAL_DB_NAME = "chesslab_eval_cache_db";
const EVAL_DB_VERSION = 1;
const EVAL_STORE = "evals";
const MAX_CACHE_ENTRIES = 50_000;
const PRUNE_BATCH = 500;

const memCache = new Map<string, CachedEvalEntry>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

export function fenToCacheEpd(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

export function makeEvalLookupKey(epd: string, multiPv: number, engineId: string): string {
  return `${epd}|mpv${multiPv}|${engineId}`;
}

export function makeEvalCacheKey(
  epd: string,
  depth: number,
  multiPv: number,
  engineId: string
): string {
  return `${epd}|d${depth}|mpv${multiPv}|${engineId}`;
}

function openEvalDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(EVAL_DB_NAME, EVAL_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(EVAL_STORE)) {
          const store = db.createObjectStore(EVAL_STORE, { keyPath: "key" });
          store.createIndex("by_lookup", "lookupKey", { unique: false });
          store.createIndex("by_time", "updatedAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function getCachedEval(
  fen: string,
  minDepth: number,
  multiPv: number,
  engineId: string
): Promise<CachedEvalEntry | null> {
  const epd = fenToCacheEpd(fen);
  const lookupKey = makeEvalLookupKey(epd, multiPv, engineId);

  const memHit = memCache.get(lookupKey);
  if (memHit && memHit.depth >= minDepth) {
    return memHit;
  }

  const db = await openEvalDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(EVAL_STORE, "readonly");
      const idx = tx.objectStore(EVAL_STORE).index("by_lookup");
      const req = idx.getAll(lookupKey);
      req.onsuccess = () => {
        const rows = (req.result || []) as CachedEvalEntry[];
        let best: CachedEvalEntry | null = null;
        for (const r of rows) {
          if (r.depth >= minDepth && (!best || r.depth > best.depth)) {
            best = r;
          }
        }
        if (best) {
          memCache.set(lookupKey, best);
        }
        resolve(best);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function pruneOldestIfNeeded(db: IDBDatabase): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(EVAL_STORE, "readwrite");
      const store = tx.objectStore(EVAL_STORE);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const count = countReq.result || 0;
        if (count <= MAX_CACHE_ENTRIES) {
          resolve();
          return;
        }
        const toDelete = Math.max(PRUNE_BATCH, count - MAX_CACHE_ENTRIES);
        let deleted = 0;
        const timeIdx = store.index("by_time");
        const cursorReq = timeIdx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor && deleted < toDelete) {
            cursor.delete();
            deleted++;
            cursor.continue();
          } else {
            resolve();
          }
        };
        cursorReq.onerror = () => resolve();
      };
      countReq.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function putCachedEval(
  fen: string,
  depth: number,
  multiPv: number,
  engineId: string,
  result: {
    eval_cp: number | null;
    mate: number | null;
    best_move_uci: string | null;
    pv_uci: string[];
    multipv: Array<{ eval_cp: number | null; mate: number | null; pv_uci: string[] }>;
  }
): Promise<void> {
  if (depth <= 0 || (result.eval_cp === null && result.mate === null)) return;
  const epd = fenToCacheEpd(fen);
  const lookupKey = makeEvalLookupKey(epd, multiPv, engineId);
  const key = makeEvalCacheKey(epd, depth, multiPv, engineId);
  const entry: CachedEvalEntry = {
    key,
    lookupKey,
    epd,
    depth,
    multiPv,
    engineId,
    eval_cp: result.eval_cp,
    mate: result.mate,
    best_move_uci: result.best_move_uci,
    pv_uci: result.pv_uci,
    multipv: result.multipv,
    updatedAt: Date.now(),
  };

  const prevMem = memCache.get(lookupKey);
  if (!prevMem || entry.depth >= prevMem.depth) {
    memCache.set(lookupKey, entry);
  }

  const db = await openEvalDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(EVAL_STORE, "readwrite");
      tx.objectStore(EVAL_STORE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  if (Math.random() < 0.02) {
    await pruneOldestIfNeeded(db);
  }
}

export function clearEvalMemCache(): void {
  memCache.clear();
}
