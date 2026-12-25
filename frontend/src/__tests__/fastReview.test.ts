import { beforeEach, describe, expect, it, vi } from "vitest";
import { Chess } from "chess.js";
import {
  clearEvalMemCache,
  fenToCacheEpd,
  getCachedEval,
  putCachedEval,
} from "../lib/evalCache";
import { getReviewPresetDepths, StockfishEngineClient } from "../lib/stockfishWorker";
import { MoveRecord } from "../types/chess";

describe("fast game review pipeline", () => {
  beforeEach(() => {
    clearEvalMemCache();
  });

  it("maps review speed presets to quick/deep depths", () => {
    expect(getReviewPresetDepths("fast")).toEqual({
      preset: "fast",
      quickDepth: 10,
      deepDepth: 16,
      label: "Fast",
    });
    expect(getReviewPresetDepths("balanced")).toEqual({
      preset: "balanced",
      quickDepth: 12,
      deepDepth: 18,
      label: "Balanced",
    });
    expect(getReviewPresetDepths("deep")).toEqual({
      preset: "deep",
      quickDepth: 14,
      deepDepth: 22,
      label: "Deep",
    });
  });

  it("caches evaluations by EPD + multiPv + engineId and satisfies >= depth lookups", async () => {
    const fen1 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
    const fen2 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 5 12";
    expect(fenToCacheEpd(fen1)).toBe(fenToCacheEpd(fen2));

    await putCachedEval(fen1, 18, 2, "stockfish-19-lite", {
      eval_cp: 25,
      mate: null,
      best_move_uci: "e7e5",
      pv_uci: ["e7e5", "g1f3"],
      multipv: [{ eval_cp: 25, mate: null, pv_uci: ["e7e5"] }],
    });

    const hit12 = await getCachedEval(fen2, 12, 2, "stockfish-19-lite");
    expect(hit12).not.toBeNull();
    expect(hit12?.eval_cp).toBe(25);

    const miss22 = await getCachedEval(fen2, 22, 2, "stockfish-19-lite");
    expect(miss22).toBeNull();
  });

  it("skips terminal/forced-1-move plies, runs pass 1 + selective pass 2, and reports stats", async () => {
    const client = new StockfishEngineClient(false, "stockfish-19-lite");
    const searchedCalls: Array<{ fen: string; depth: number; multiPv: number }> = [];

    vi.spyOn(StockfishEngineClient.prototype, "init").mockResolvedValue(undefined);
    vi.spyOn(StockfishEngineClient.prototype, "analyzePosition").mockImplementation(
      async (fen, opts) => {
        const depth = opts?.depth ?? 12;
        const multiPv = opts?.multiPv ?? 1;
        searchedCalls.push({ fen, depth, multiPv });
        // Return a sharp drop on ply 3 to trigger Pass 2
        const isAfterBlunder = fen.includes("4Q3");
        const evalCp = isAfterBlunder ? -400 : 20;
        return {
          fen,
          depth,
          eval_cp: evalCp,
          mate: null,
          best_move_uci: "e2e4",
          pv_uci: ["e2e4"],
          multipv: [{ multipv: 1, depth, eval_cp: evalCp, mate: null, pv_uci: ["e2e4"] }],
        };
      }
    );

    // Build a 3-ply sequence ending in Fool's Mate (terminal checkmate at ply 3 is skipped!)
    const chess = new Chess();
    const sans = ["f3", "e5", "g4", "Qh4#"];
    const moves: MoveRecord[] = [];
    for (let i = 0; i < sans.length; i++) {
      const fenBefore = chess.fen();
      const mv = chess.move(sans[i]);
      const fenAfter = chess.fen();
      moves.push({
        ply: i + 1,
        move_number: Math.floor(i / 2) + 1,
        color: mv.color === "w" ? "white" : "black",
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion || ""}`,
        fen_before: fenBefore,
        fen_after: fenAfter,
        epd_before: fenBefore.split(" ").slice(0, 4).join(" "),
        epd_after: fenAfter.split(" ").slice(0, 4).join(" "),
      });
    }

    let pass1Fired = false;
    const { evaluations, stats } = await client.analyzeFullGameWithStats(
      moves,
      new Chess().fen(),
      {
        quickDepth: 12,
        depth: 18,
        movetimeMs: 1500,
        onPass1Complete: (evals) => {
          pass1Fired = true;
          expect(evals).toHaveLength(5);
        },
      }
    );

    expect(pass1Fired).toBe(true);
    expect(evaluations).toHaveLength(5);
    // Checkmate position (ply 4) must be skipped (mate: 0, not searched)
    expect(evaluations[4].mate).toBe(0);
    expect(stats.skipped).toBeGreaterThanOrEqual(1);
    expect(stats.quickSearched).toBeGreaterThan(0);
    expect(searchedCalls.every((c) => !c.fen.includes("7q") || c.depth > 0)).toBe(true);
  });
});
