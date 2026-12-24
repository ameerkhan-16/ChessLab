import { Chess } from "chess.js";
import {
  EngineEvalResult,
  EngineId,
  EngineLine,
  EngineProfile,
  MoveRecord,
} from "../types/chess";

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
      movetimeMs?: number;
      engineId?: EngineId;
      profile?: EngineProfile;
      onProgress?: (completed: number, total: number) => void;
      shouldCancel?: () => boolean;
    } = {}
  ) {
    const positions: Array<{ ply: number; fen: string }> = [{ ply: 0, fen: initialFen }];
    for (const m of moves) {
      positions.push({ ply: m.ply, fen: m.fen_after });
    }

    const evaluations: Array<{
      ply: number;
      eval_cp: number | null;
      mate: number | null;
      best_move_uci: string | null;
      pv_uci: string[];
      multipv: Array<{ eval_cp: number | null; mate: number | null; pv_uci: string[] }>;
    }> = [];

    const targetDepth = Math.max(1, Math.min(60, opts.depth ?? 16));
    const targetMovetime = opts.movetimeMs !== undefined ? opts.movetimeMs : 0;

    const total = positions.length;
    for (let i = 0; i < total; i++) {
      if (opts.shouldCancel && opts.shouldCancel()) {
        throw new Error("Analysis cancelled");
      }
      const pos = positions[i];
      const res = await this.analyzePosition(pos.fen, {
        depth: targetDepth,
        movetimeMs: targetMovetime,
        multiPv: 2,
        skillLevel: 20,
        limitStrength: false,
        engineId: opts.engineId,
        profile: opts.profile,
      });
      evaluations.push({
        ply: pos.ply,
        eval_cp: res.eval_cp,
        mate: res.mate,
        best_move_uci: res.best_move_uci,
        pv_uci: res.pv_uci,
        multipv: res.multipv.map((l) => ({
          eval_cp: l.eval_cp,
          mate: l.mate,
          pv_uci: l.pv_uci,
        })),
      });
      if (opts.onProgress) {
        opts.onProgress(i + 1, total);
      }
    }
    return evaluations;
  }
}

export const sharedEngine = new StockfishEngineClient(false, "stockfish-19-lite");
