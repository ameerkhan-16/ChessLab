import { Chess } from "chess.js";
import {
  EngineEvalResult,
  EngineId,
  EngineLine,
  EngineProfile,
  MoveRecord,
  ReviewSpeedPreset,
} from "../types/chess";
import { getCachedEval, putCachedEval } from "./evalCache";
import {
  cpToWinProbWhite,
  detectOpeningFromEpds,
  EvalInput,
  fenToEpd,
  isSacrificeMove,
  scoreToCpWhite,
} from "./offlineReviewEngine";

export function getReviewPresetDepths(
  preset: ReviewSpeedPreset = "balanced",
  overrideDeepDepth?: number
): { preset: ReviewSpeedPreset; quickDepth: number; deepDepth: number; label: string } {
  const map: Record<ReviewSpeedPreset, { quickDepth: number; deepDepth: number; label: string }> = {
    fast: { quickDepth: 10, deepDepth: 16, label: "Fast" },
    balanced: { quickDepth: 12, deepDepth: 18, label: "Balanced" },
    deep: { quickDepth: 14, deepDepth: 22, label: "Deep" },
  };
  const cfg = map[preset] || map.balanced;
  return {
    preset,
    quickDepth: cfg.quickDepth,
    deepDepth: overrideDeepDepth ? Math.max(6, Math.min(60, overrideDeepDepth)) : cfg.deepDepth,
    label: cfg.label,
  };
}

export interface FullGameReviewStats {
  totalMs: number;
  quickSearched: number;
  deepSearched: number;
  cacheHits: number;
  skipped: number;
  workerCount: number;
  msPerPos: number;
}

export interface EngineOptionInfo {
  id: EngineId;
  name: string;
  shortName: string;
  description: string;
  requiresCrossOriginIsolation: boolean;
  license: string;
}

export const ENGINE_CATALOG: EngineOptionInfo[] = [
  {
    id: "stockfish-19-lite",
    name: "Stockfish 19 WASM (Default)",
    shortName: "Stockfish 19",
    description: "Fast single-threaded NNUE engine (~1.8 MB). Best for 4 GB RAM laptops.",
    requiresCrossOriginIsolation: false,
    license: "GPLv3",
  },
  {
    id: "fairy-stockfish",
    name: "Fairy-Stockfish NNUE WASM",
    shortName: "Fairy-Stockfish",
    description: "Alternative open-source NNUE engine with distinct evaluation & variant support.",
    requiresCrossOriginIsolation: true,
    license: "GPLv3",
  },
  {
    id: "stockfish-19-mt",
    name: "Stockfish 19 Multi-Thread WASM",
    shortName: "Stockfish 19 MT",
    description: "Multi-core Stockfish 19 using SharedArrayBuffer for deeper searches.",
    requiresCrossOriginIsolation: true,
    license: "GPLv3",
  },
  {
    id: "stockfish-19-asm",
    name: "Stockfish 19 Classic JS (Fallback)",
    shortName: "Stockfish JS",
    description: "Universal asm.js fallback requiring zero WASM/COOP features.",
    requiresCrossOriginIsolation: false,
    license: "GPLv3",
  },
];

export function uciPvToSan(fen: string, pvUci: string[], maxMoves = 8): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pvUci.slice(0, maxMoves)) {
    try {
      const m = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

export function normalizeUciScore(
  cpRaw: number | null,
  mateRaw: number | null,
  sideToMove: "w" | "b"
): { eval_cp: number | null; mate: number | null } {
  const sign = sideToMove === "b" ? -1 : 1;
  const eval_cp = cpRaw !== null ? cpRaw * sign || 0 : null;
  const mate = mateRaw !== null ? mateRaw * sign || 0 : null;
  return { eval_cp, mate };
}

export function parseUciInfoLine(
  line: string,
  sideToMove: "w" | "b"
): EngineLine | null {
  if (!line.startsWith("info ") || !line.includes(" pv ")) return null;
  // Ignore unstable fail-high / fail-low aspiration bounds
  if (/\b(upperbound|lowerbound)\b/.test(line)) return null;

  const depthMatch = line.match(/\bdepth (\d+)/);
  const mpvMatch = line.match(/\bmultipv (\d+)/);
  const cpMatch = line.match(/\bscore cp (-?\d+)/);
  const mateMatch = line.match(/\bscore mate (-?\d+)/);
  const pvMatch = line.match(/\bpv (.+)$/);
  const npsMatch = line.match(/\bnps (\d+)/);
  const wdlMatch = line.match(/\bwdl\s+(\d+)\s+(\d+)\s+(\d+)/);

  if (!depthMatch || !pvMatch || (!cpMatch && !mateMatch)) return null;
  const depth = parseInt(depthMatch[1], 10);
  if (!depth || depth < 1) return null;

  const multipv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;
  const pv_uci = pvMatch[1].trim().split(/\s+/).filter(Boolean);
  if (pv_uci.length === 0) return null;

  const { eval_cp, mate } = normalizeUciScore(
    cpMatch ? parseInt(cpMatch[1], 10) : null,
    mateMatch ? parseInt(mateMatch[1], 10) : null,
    sideToMove
  );

  // Parse WDL line: "wdl <w> <d> <l>" normalized to White's perspective
  let whiteWinPct: number | null = null;
  let drawPct: number | null = null;
  if (wdlMatch) {
    const w = parseInt(wdlMatch[1], 10);  // Win for side to move
    const d = parseInt(wdlMatch[2], 10);  // Draw
    const l = parseInt(wdlMatch[3], 10);  // Loss for side to move
    // Normalize to White's perspective
    const sign = sideToMove === "b" ? -1 : 1;
    // White's win % = (w * sign + d * 0.5 * sign + l * sign) adjusted
    // Actually WDL is from the side to move's perspective
    // If side to move is White: whiteWinPct = w, drawPct = d
    // If side to move is Black: whiteWinPct = l, drawPct = d (but draw is same for both)
    if (sideToMove === "w") {
      whiteWinPct = w;
      drawPct = d;
    } else {
      // Side to move is Black - White's win % = Black's loss %
      whiteWinPct = l;
      drawPct = d;
    }
  }

  return {
    multipv,
    depth,
    eval_cp,
    mate,
    pv_uci,
    nps: npsMatch ? parseInt(npsMatch[1], 10) : undefined,
    whiteWinPct,
    drawPct,
  };
}

export class StockfishEngineClient {
  private worker: Worker | null = null;
  private ready = false;
  private readyPromise: Promise<void> | null = null;
  private useMultiThread = false;
  private engineId: EngineId = "stockfish-19-lite";
  private profile: EngineProfile = "balanced";
  private loadedIdName = "";
  private uciOk = false;
  private activeScriptPath = "";
  private searchSeq = 0;
  private queueLock: Promise<void> = Promise.resolve();
  private currentCancel: (() => void) | null = null;
  private messageListeners = new Set<(line: string) => void>();

  constructor(useMultiThread = false, engineId: EngineId = "stockfish-19-lite") {
    this.useMultiThread = useMultiThread && Boolean(window.crossOriginIsolated);
    this.engineId = engineId;
  }

  public isMultiThreaded(): boolean {
    return (
      (this.useMultiThread ||
        this.engineId === "stockfish-19-mt" ||
        this.engineId === "fairy-stockfish") &&
      Boolean(window.crossOriginIsolated)
    );
  }

  public getEngineId(): EngineId {
    return this.engineId;
  }

  public getEngineDisplayName(): string {
    return ENGINE_CATALOG.find((e) => e.id === this.engineId)?.shortName || "Stockfish 19";
  }

  public getEngineStatus() {
    return {
      engineId: this.engineId,
      shortName: this.getEngineDisplayName(),
      loadedIdName: this.loadedIdName || this.getEngineDisplayName(),
      uciOk: this.uciOk,
      isMultiThread: this.useMultiThread,
      scriptPath: this.activeScriptPath,
    };
  }

  private waitForReady(worker: Worker, timeoutMs = 6000): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let done = false;
      const finishReady = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        this.messageListeners.delete(onReadyLine);
        resolve();
      };
      const onReadyLine = (line: string) => {
        if (line === "readyok") {
          finishReady();
        } else if (line.includes("CRITICAL ERROR")) {
          done = true;
          window.clearTimeout(timer);
          this.messageListeners.delete(onReadyLine);
          reject(new Error("Stockfish CRITICAL ERROR: " + line));
        }
      };
      const timer = window.setTimeout(() => {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          this.messageListeners.delete(onReadyLine);
          reject(new Error(`Stockfish ready timeout after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      this.messageListeners.add(onReadyLine);
      worker.postMessage("isready");
    });
  }

  private resolveScriptPath(engineId: EngineId, wantsMulti: boolean): {
    effectiveId: EngineId;
    scriptPath: string;
    isMt: boolean;
  } {
    const coi = Boolean(window.crossOriginIsolated);
    if (engineId === "fairy-stockfish") {
      if (coi) {
        return {
          effectiveId: "fairy-stockfish",
          scriptPath: "/engines/fairy-stockfish/worker.js",
          isMt: true,
        };
      }
      return {
        effectiveId: "stockfish-19-lite",
        scriptPath: "/stockfish/stockfish-19-lite-single.js",
        isMt: false,
      };
    }
    if (engineId === "stockfish-19-mt" || (engineId === "stockfish-19-lite" && wantsMulti)) {
      if (coi) {
        return {
          effectiveId: "stockfish-19-mt",
          scriptPath: "/stockfish/stockfish-19-lite.js",
          isMt: true,
        };
      }
      return {
        effectiveId: "stockfish-19-lite",
        scriptPath: "/stockfish/stockfish-19-lite-single.js",
        isMt: false,
      };
    }
    if (engineId === "stockfish-19-asm") {
      return {
        effectiveId: "stockfish-19-asm",
        scriptPath: "/stockfish/stockfish-19-asm.js",
        isMt: false,
      };
    }
    return {
      effectiveId: "stockfish-19-lite",
      scriptPath: "/stockfish/stockfish-19-lite-single.js",
      isMt: false,
    };
  }

  public async init(
    useMultiThread = this.useMultiThread,
    engineId: EngineId = this.engineId,
    profile: EngineProfile = this.profile
  ): Promise<void> {
    const startWorker = (resolved: {
      effectiveId: EngineId;
      scriptPath: string;
      isMt: boolean;
    }): Promise<void> => {
      if (this.worker) {
        this.terminate();
      }
      this.useMultiThread = resolved.isMt;
      this.engineId = resolved.effectiveId;
      this.profile = profile;
      this.loadedIdName = "";
      this.uciOk = false;
      this.activeScriptPath = resolved.scriptPath;

      return new Promise<void>((resolve, reject) => {
        try {
          const worker = new Worker(resolved.scriptPath);
          this.worker = worker;
          let seenUciOk = false;

          const timeout = window.setTimeout(() => {
            reject(new Error(`${this.getEngineDisplayName()} worker timed out during initialization.`));
          }, 22000);

          const onLine = (ev: MessageEvent) => {
            const text = typeof ev.data === "string" ? ev.data : String(ev.data || "");
            for (const line of text.split(/\r?\n/)) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              if (trimmed.startsWith("id name ")) {
                this.loadedIdName = trimmed.slice(8).trim();
              } else if (trimmed === "uciok" && !seenUciOk) {
                seenUciOk = true;
                this.uciOk = true;
                console.info(
                  `[ChessLab Engine] Loaded ${this.loadedIdName || this.getEngineDisplayName()} (${resolved.scriptPath}) -> uciok`
                );
                worker.postMessage("setoption name MultiPV value 3");
                worker.postMessage("setoption name UCI_LimitStrength value false");
                worker.postMessage("setoption name Skill Level value 20");
                // Request WDL support if available
                worker.postMessage("setoption name UCI_ShowWDL value true");
                const devMem = (typeof navigator !== "undefined" && (navigator as any).deviceMemory) || 8;
                const hashMb = devMem <= 4 ? 32 : 64;
                worker.postMessage(`setoption name Hash value ${hashMb}`);
                if (resolved.isMt) {
                  const threads = Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
                  worker.postMessage(`setoption name Threads value ${threads}`);
                }
                worker.postMessage("isready");
              } else if (trimmed === "readyok" && !this.ready) {
                this.ready = true;
                window.clearTimeout(timeout);
                resolve();
              }
              this.messageListeners.forEach((cb) => cb(trimmed));
            }
          };

          worker.onmessage = onLine;
          worker.onerror = (err) => {
            window.clearTimeout(timeout);
            reject(new Error(err.message || "Chess engine worker failed to load"));
          };
          worker.postMessage("uci");
        } catch (err: any) {
          reject(err);
        }
      });
    };

    const resolved = this.resolveScriptPath(engineId, useMultiThread);
    if (
      this.worker &&
      this.engineId === resolved.effectiveId &&
      this.useMultiThread === resolved.isMt &&
      this.ready
    ) {
      this.profile = profile;
      return;
    }

    this.readyPromise = startWorker(resolved).catch(async (err) => {
      // Automatic fallback to single-threaded Stockfish 19 Lite if MT / Fairy worker fails
      if (resolved.effectiveId !== "stockfish-19-lite") {
        console.warn(`${resolved.effectiveId} init failed, falling back to stockfish-19-lite:`, err);
        return startWorker({
          effectiveId: "stockfish-19-lite",
          scriptPath: "/stockfish/stockfish-19-lite-single.js",
          isMt: false,
        });
      }
      throw err;
    });

    return this.readyPromise;
  }

  public stopSearch() {
    this.searchSeq += 1;
    if (this.worker) {
      this.worker.postMessage("stop");
    }
    if (this.currentCancel) {
      this.currentCancel();
      this.currentCancel = null;
    }
  }

  public terminate() {
    this.stopSearch();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.readyPromise = null;
    this.uciOk = false;
    this.loadedIdName = "";
    this.messageListeners.clear();
  }

  public async analyzePosition(
    fen: string,
    opts: {
      depth?: number;
      movetimeMs?: number;
      multiPv?: number;
      skillLevel?: number;
      limitStrength?: boolean;
      uciElo?: number;
      engineId?: EngineId;
      profile?: EngineProfile;
      useMultiThread?: boolean;
      onUpdate?: (result: EngineEvalResult) => void;
    } = {}
  ): Promise<EngineEvalResult> {
    const mySearchId = ++this.searchSeq;
    // Cancel any currently running search immediately before waiting on queue
    if (this.worker) {
      this.worker.postMessage("stop");
    }
    if (this.currentCancel) {
      this.currentCancel();
      this.currentCancel = null;
    }

    const runSerialized = async (): Promise<EngineEvalResult> => {
      const targetEngine = opts.engineId ?? this.engineId;
      const targetProfile = opts.profile ?? this.profile;
      const targetMt = opts.useMultiThread ?? this.useMultiThread;
      await this.init(targetMt, targetEngine, targetProfile);

      if (mySearchId !== this.searchSeq || !this.worker) {
        return {
          fen,
          depth: 0,
          eval_cp: null,
          mate: null,
          best_move_uci: null,
          pv_uci: [],
          multipv: [],
        };
      }

      const worker = this.worker;
      // Ensure prior search completely stopped & flushed stale bestmove/info lines
      worker.postMessage("stop");
      await this.waitForReady(worker);

      if (mySearchId !== this.searchSeq || this.worker !== worker) {
        return {
          fen,
          depth: 0,
          eval_cp: null,
          mate: null,
          best_move_uci: null,
          pv_uci: [],
          multipv: [],
        };
      }

      const depth = Math.max(1, Math.min(60, opts.depth ?? 18));
      const movetimeMs = opts.movetimeMs !== undefined ? opts.movetimeMs : 0;
      const multiPv = Math.max(1, Math.min(5, opts.multiPv ?? 3));
      const sideToMove: "w" | "b" = (fen.trim().split(/\s+/)[1] || "w") === "b" ? "b" : "w";

      worker.postMessage(`setoption name MultiPV value ${multiPv}`);
      if (opts.limitStrength && opts.uciElo !== undefined) {
        // Stockfish UCI_Elo valid range is typically 1320..3190
        const clampedElo = Math.max(1320, Math.min(3190, Math.round(opts.uciElo)));
        worker.postMessage("setoption name UCI_LimitStrength value true");
        worker.postMessage(`setoption name UCI_Elo value ${clampedElo}`);
        if (opts.skillLevel !== undefined) {
          worker.postMessage(
            `setoption name Skill Level value ${Math.max(0, Math.min(20, opts.skillLevel))}`
          );
        }
      } else if (opts.skillLevel !== undefined && opts.skillLevel < 20) {
        worker.postMessage("setoption name UCI_LimitStrength value false");
        worker.postMessage(
          `setoption name Skill Level value ${Math.max(0, Math.min(20, opts.skillLevel))}`
        );
      } else {
        // Always explicitly restore full analysis strength so bot settings never leak into Analysis
        worker.postMessage("setoption name UCI_LimitStrength value false");
        worker.postMessage("setoption name Skill Level value 20");
      }



      // Commit options cleanly before position/go (stockfish.js queues setoption behind search state)
      await this.waitForReady(worker);
      if (mySearchId !== this.searchSeq || this.worker !== worker) {
        return {
          fen,
          depth: 0,
          eval_cp: null,
          mate: null,
          best_move_uci: null,
          pv_uci: [],
          multipv: [],
        };
      }

      worker.postMessage(`position fen ${fen}`);

      const linesMap = new Map<number, EngineLine>();
      let bestMoveUci: string | null = null;
      let highestDepth = 0;
      let lastReportedDepth = 0;
      let lastEmitTs = 0;

      return new Promise<EngineEvalResult>((resolve) => {
        let settled = false;

        const buildSnapshot = (): EngineEvalResult => {
          const sorted = Array.from(linesMap.values())
            .filter((l) => l.multipv >= 1 && l.multipv <= multiPv)
            .sort((a, b) => a.multipv - b.multipv);
          const top = sorted[0];
          return {
            fen,
            depth: highestDepth || top?.depth || 0,
            eval_cp: top?.eval_cp ?? null,
            mate: top?.mate ?? null,
            whiteWinPct: top?.whiteWinPct ?? null,
            drawPct: top?.drawPct ?? null,
            best_move_uci: bestMoveUci || top?.pv_uci?.[0] || null,
            pv_uci: top?.pv_uci ?? [],
            multipv: sorted,
          };
        };

        const finish = () => {
          if (settled) return;
          settled = true;
          this.messageListeners.delete(listener);
          if (this.currentCancel === finish) {
            this.currentCancel = null;
          }
          resolve(buildSnapshot());
        };

        this.currentCancel = finish;

        const listener = (line: string) => {
          if (settled || mySearchId !== this.searchSeq) return;
          if (line.startsWith("info ")) {
            const parsed = parseUciInfoLine(line, sideToMove);
            if (!parsed) return;
            if (parsed.depth > highestDepth) {
              highestDepth = parsed.depth;
            }
            linesMap.set(parsed.multipv, parsed);
            if (opts.onUpdate) {
              const now = performance.now();
              if (highestDepth > lastReportedDepth || now - lastEmitTs >= 90) {
                lastReportedDepth = highestDepth;
                lastEmitTs = now;
                opts.onUpdate(buildSnapshot());
              }
            }
          } else if (line.startsWith("bestmove ")) {
            const parts = line.split(/\s+/);
            if (parts[1] && parts[1] !== "(none)") {
              bestMoveUci = parts[1];
            }
            finish();
          }
        };

        this.messageListeners.add(listener);
        if (movetimeMs > 0) {
          worker.postMessage(`go depth ${depth} movetime ${movetimeMs}`);
        } else {
          worker.postMessage(`go depth ${depth}`);
        }
      });
    };

    const runPromise = this.queueLock.then(runSerialized, runSerialized);
    this.queueLock = runPromise.then(
      () => {},
      () => {}
    );
    return runPromise;
  }

  public async analyzeFullGame(
    moves: MoveRecord[],
    initialFen: string,
    opts: {
      depth?: number;
      quickDepth?: number;
      movetimeMs?: number;
      engineId?: EngineId;
      profile?: EngineProfile;
      ecoByEpd?: Record<string, { eco: string; name: string; ply: number }>;
      onProgress?: (completed: number, total: number) => void;
      onPass1Complete?: (
        evaluations: EvalInput[],
        stats: { quickSearched: number; cacheHits: number; skipped: number }
      ) => void;
      shouldCancel?: () => boolean;
    } = {}
  ): Promise<EvalInput[]> {
    const { evaluations } = await this.analyzeFullGameWithStats(moves, initialFen, opts);
    return evaluations;
  }

  public async analyzeFullGameWithStats(
    moves: MoveRecord[],
    initialFen: string,
    opts: {
      depth?: number;
      quickDepth?: number;
      movetimeMs?: number;
      engineId?: EngineId;
      profile?: EngineProfile;
      ecoByEpd?: Record<string, { eco: string; name: string; ply: number }>;
      onProgress?: (completed: number, total: number) => void;
      onPass1Complete?: (
        evaluations: EvalInput[],
        stats: { quickSearched: number; cacheHits: number; skipped: number }
      ) => void;
      shouldCancel?: () => boolean;
    } = {}
  ): Promise<{ evaluations: EvalInput[]; stats: FullGameReviewStats }> {
    const startedAt = performance.now();
    const positions: Array<{ ply: number; fen: string }> = [{ ply: 0, fen: initialFen }];
    for (const m of moves) {
      positions.push({ ply: m.ply, fen: m.fen_after });
    }

    const total = positions.length;
    const quickDepth = Math.max(6, Math.min(30, opts.quickDepth ?? 12));
    const deepDepth = Math.max(quickDepth, Math.min(60, opts.depth ?? 18));
    const isMobileUa =
      typeof navigator !== "undefined" &&
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
    const targetMovetime = opts.movetimeMs !== undefined ? opts.movetimeMs : isMobileUa ? 1500 : 3000;
    const engineKey = opts.engineId || "stockfish-19-lite";

    const coi = typeof window !== "undefined" ? Boolean(window.crossOriginIsolated) : false;
    console.info(`[ChessLab Review] crossOriginIsolated=${coi}`);

    // Detect book stretch if ecoByEpd is provided
    let bookDepth = 0;
    if (opts.ecoByEpd && moves.length > 0) {
      const epds = moves.map((m) => m.epd_after || fenToEpd(m.fen_after));
      bookDepth = detectOpeningFromEpds(epds, opts.ecoByEpd).bookDepth;
    }

    // Pre-classify every position: checkmate/stalemate, forced single legal move, book, or normal
    const results: Array<EvalInput | null> = new Array(total).fill(null);
    const isTerminal = new Array<boolean>(total).fill(false);
    const copyFromNext = new Array<boolean>(total).fill(false);
    const forcedMoveUci = new Array<string | null>(total).fill(null);
    const isBookPos = new Array<boolean>(total).fill(false);

    let skipped = 0;
    for (let i = 0; i < total; i++) {
      const pos = positions[i];
      if (i > 0 && i <= bookDepth && opts.ecoByEpd?.[fenToEpd(pos.fen)]) {
        isBookPos[i] = true;
      }
      try {
        const b = new Chess(pos.fen);
        if (b.isCheckmate()) {
          results[i] = { ply: pos.ply, eval_cp: null, mate: 0, best_move_uci: null, pv_uci: [], multipv: [] };
          isTerminal[i] = true;
          skipped++;
          continue;
        }
        if (b.isStalemate() || b.isInsufficientMaterial()) {
          results[i] = { ply: pos.ply, eval_cp: 0, mate: null, best_move_uci: null, pv_uci: [], multipv: [] };
          isTerminal[i] = true;
          skipped++;
          continue;
        }
        const legal = b.moves({ verbose: true });
        if (legal.length === 1 && i < total - 1) {
          copyFromNext[i] = true;
          forcedMoveUci[i] = `${legal[0].from}${legal[0].to}${legal[0].promotion || ""}`;
          skipped++;
        }
      } catch {
        // ignore invalid fen
      }
    }

    const hw = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2;
    const desiredPool = Math.min(4, Math.max(1, hw - 1));
    const poolClients: StockfishEngineClient[] = [];
    const extraClients: StockfishEngineClient[] = [];

    let quickSearched = 0;
    let deepSearched = 0;
    let cacheHits = 0;

    const searchOneOnClient = async (
      client: StockfishEngineClient,
      fen: string,
      depth: number,
      multiPv: number
    ): Promise<{ evalItem: Omit<EvalInput, "ply">; fromCache: boolean }> => {
      const cached = await getCachedEval(fen, depth, multiPv, engineKey);
      if (cached) {
        cacheHits++;
        return {
          evalItem: {
            eval_cp: cached.eval_cp,
            mate: cached.mate,
            best_move_uci: cached.best_move_uci,
            pv_uci: cached.pv_uci,
            multipv: cached.multipv,
          },
          fromCache: true,
        };
      }
      const res = await client.analyzePosition(fen, {
        depth,
        movetimeMs: targetMovetime,
        multiPv,
        skillLevel: 20,
        limitStrength: false,
        engineId: engineKey,
        profile: opts.profile,
      });
      const evalItem = {
        eval_cp: res.eval_cp,
        mate: res.mate,
        best_move_uci: res.best_move_uci,
        pv_uci: res.pv_uci,
        multipv: res.multipv.map((l) => ({
          eval_cp: l.eval_cp,
          mate: l.mate,
          pv_uci: l.pv_uci,
        })),
      };
      await putCachedEval(fen, res.depth || depth, multiPv, engineKey, evalItem);
      return { evalItem, fromCache: false };
    };

    const runContiguousPool = async (
      tasks: Array<{ idx: number; depth: number; multiPv: number }>,
      isDeepPass: boolean
    ) => {
      if (tasks.length === 0) return;
      const workerCount = Math.min(desiredPool, tasks.length);
      while (poolClients.length < workerCount) {
        if (poolClients.length === 0) {
          await this.init(false, "stockfish-19-lite", opts.profile);
          poolClients.push(this);
        } else {
          const c = new StockfishEngineClient(false, "stockfish-19-lite");
          await c.init(false, "stockfish-19-lite", opts.profile);
          poolClients.push(c);
          extraClients.push(c);
        }
      }
      // Send ucinewgame once per game/pass start on active workers
      for (let w = 0; w < workerCount; w++) {
        poolClients[w].worker?.postMessage("ucinewgame");
      }

      const chunkSize = Math.ceil(tasks.length / workerCount);
      let completedInPass = 0;

      await Promise.all(
        Array.from({ length: workerCount }, async (_, wIdx) => {
          const client = poolClients[wIdx];
          const slice = tasks.slice(wIdx * chunkSize, (wIdx + 1) * chunkSize);
          for (const task of slice) {
            if (opts.shouldCancel && opts.shouldCancel()) {
              throw new Error("Analysis cancelled");
            }
            const pos = positions[task.idx];
            const { evalItem, fromCache } = await searchOneOnClient(
              client,
              pos.fen,
              task.depth,
              task.multiPv
            );
            if (!fromCache) {
              if (isDeepPass) deepSearched++;
              else quickSearched++;
            }
            results[task.idx] = { ply: pos.ply, ...evalItem };
            completedInPass++;
            if (opts.onProgress && !isDeepPass) {
              opts.onProgress(Math.min(total, skipped + completedInPass), total);
            }
          }
        })
      );
    };

    const fillForcedMoves = () => {
      for (let i = total - 2; i >= 0; i--) {
        if (!copyFromNext[i]) continue;
        const nextEv = results[i + 1];
        if (nextEv) {
          results[i] = {
            ply: positions[i].ply,
            eval_cp: nextEv.eval_cp ?? null,
            mate: nextEv.mate ?? null,
            best_move_uci: forcedMoveUci[i],
            pv_uci: forcedMoveUci[i] ? [forcedMoveUci[i]!] : [],
            multipv: [
              {
                eval_cp: nextEv.eval_cp ?? null,
                mate: nextEv.mate ?? null,
                pv_uci: forcedMoveUci[i] ? [forcedMoveUci[i]!] : [],
              },
            ],
          };
        }
      }
    };

    try {
      // Pass 1: quick search
      const pass1Tasks: Array<{ idx: number; depth: number; multiPv: number }> = [];
      for (let i = 0; i < total; i++) {
        if (isTerminal[i] || copyFromNext[i]) continue;
        pass1Tasks.push({
          idx: i,
          depth: isBookPos[i] ? Math.min(10, quickDepth) : quickDepth,
          multiPv: 1,
        });
      }
      await runContiguousPool(pass1Tasks, false);
      fillForcedMoves();

      const pass1Evals: EvalInput[] = results.map(
        (r, i) => r || { ply: positions[i].ply, eval_cp: 0, mate: null, best_move_uci: null, pv_uci: [], multipv: [] }
      );
      if (opts.onPass1Complete) {
        opts.onPass1Complete(pass1Evals, { quickSearched, cacheHits, skipped });
      }

      // Pass 2: select positions needing deep MultiPV 2 search
      const deepIndices = new Set<number>();
      for (let i = 1; i < total; i++) {
        if (isTerminal[i] || isBookPos[i]) continue;
        const evBefore = results[i - 1];
        const evAfter = results[i];
        const move = moves[i - 1];
        if (!evBefore || !evAfter || !move) continue;

        const cpBefore = scoreToCpWhite(evBefore.eval_cp, evBefore.mate);
        const cpAfter = scoreToCpWhite(evAfter.eval_cp, evAfter.mate);
        const wBefore = cpToWinProbWhite(cpBefore);
        const wAfter = cpToWinProbWhite(cpAfter);
        const moverBefore = move.color === "white" ? wBefore : 100 - wBefore;
        const moverAfter = move.color === "white" ? wAfter : 100 - wAfter;
        const winLoss = Math.max(0, moverBefore - moverAfter);
        const swing = Math.abs(wAfter - wBefore);

        const playedNorm = (move.uci || "").trim().toLowerCase();
        const bestNorm = (evBefore.best_move_uci || "").trim().toLowerCase();
        const notBestWithLoss = Boolean(bestNorm && playedNorm !== bestNorm && winLoss >= 2.0);
        const possibleBrillOrGreat =
          swing >= 10.0 || isSacrificeMove(move.fen_before, move.uci);

        if (notBestWithLoss || possibleBrillOrGreat) {
          if (!isTerminal[i] && !copyFromNext[i] && !isBookPos[i]) {
            deepIndices.add(i);
          }
          if (!isTerminal[i - 1] && !copyFromNext[i - 1] && !isBookPos[i - 1]) {
            deepIndices.add(i - 1);
          }
        }
      }

      const pass2Tasks = Array.from(deepIndices)
        .sort((a, b) => a - b)
        .map((idx) => ({ idx, depth: deepDepth, multiPv: 2 }));

      if (pass2Tasks.length > 0) {
        await runContiguousPool(pass2Tasks, true);
        fillForcedMoves();
      }

      const finalEvals: EvalInput[] = results.map(
        (r, i) => r || { ply: positions[i].ply, eval_cp: 0, mate: null, best_move_uci: null, pv_uci: [], multipv: [] }
      );
      const totalMs = Math.round(performance.now() - startedAt);
      const workerCount = Math.max(1, poolClients.length);
      const msPerPos = total > 0 ? totalMs / total : 0;
      const stats: FullGameReviewStats = {
        totalMs,
        quickSearched,
        deepSearched,
        cacheHits,
        skipped,
        workerCount,
        msPerPos,
      };
      console.info(
        `[ChessLab Review] ${total} positions in ${totalMs}ms (${msPerPos.toFixed(1)} ms/pos, workers=${workerCount}, quick=${quickSearched}, deep=${deepSearched}, cacheHits=${cacheHits}, skipped=${skipped})`
      );
      return { evaluations: finalEvals, stats };
    } finally {
      for (const extra of extraClients) {
        extra.terminate();
      }
    }
  }
}

export const sharedEngine = new StockfishEngineClient(false, "stockfish-19-lite");
