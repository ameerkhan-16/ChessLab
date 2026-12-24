import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  analyzeGameReviewLocal,
  cpToWinProbWhite,
  moveAccuracyFromWinLoss,
  estimateGameRating,
} from "../lib/offlineReviewEngine";
import { handleOfflineApiRequest } from "../lib/offlineBackend";
import { setOfflineStandaloneMode } from "../lib/offlineStorage";

describe("offline review engine", () => {
  it("computes valid win probability and accuracy bounds", () => {
    expect(cpToWinProbWhite(0)).toBeCloseTo(50, 1);
    // v3.1: 100 / (1 + exp(-0.0025 * 1000)) ≈ 92.41
    expect(cpToWinProbWhite(1000)).toBeGreaterThan(90);
    expect(moveAccuracyFromWinLoss(0)).toBe(100);
    // v3.1: 100 / (1 + 0.033 * 25^2) ≈ 4.62
    expect(moveAccuracyFromWinLoss(25)).toBeLessThan(10);
  });

  it("analyzes a short game review accurately offline", () => {
    const moves = [
      {
        ply: 1,
        move_number: 1,
        color: "white" as const,
        san: "e4",
        uci: "e2e4",
        fen_before: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        fen_after: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
        epd_before: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -",
        epd_after: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -",
      },
      {
        ply: 2,
        move_number: 1,
        color: "black" as const,
        san: "e5",
        uci: "e7e5",
        fen_before: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
        fen_after: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2",
        epd_before: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -",
        epd_after: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -",
      },
    ];
    const res = analyzeGameReviewLocal(
      moves,
      [
        { ply: 0, eval_cp: 20, best_move_uci: "e2e4" },
        { ply: 1, eval_cp: 25, best_move_uci: "e7e5" },
        { ply: 2, eval_cp: 20 },
      ],
      {}
    );
    expect(res.moves_analysis).toHaveLength(2);
    expect(res.summary.white_accuracy).toBeGreaterThan(90);
    expect(res.summary.black_accuracy).toBeGreaterThan(90);
  });
});

describe("offline backend router", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    setOfflineStandaloneMode(true);
    const trainingPath = resolve(__dirname, "../../public/offline-data/training_bundle.json");
    const openingsPath = resolve(__dirname, "../../public/offline-data/openings_bundle.json");
    const trainingJson = JSON.parse(readFileSync(trainingPath, "utf-8"));
    const openingsJson = JSON.parse(readFileSync(openingsPath, "utf-8"));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("training_bundle.json")) {
          return new Response(JSON.stringify(trainingJson), { status: 200 });
        }
        if (url.includes("openings_bundle.json")) {
          return new Response(JSON.stringify(openingsJson), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      })
    );
  });

  it("loads bundled training puzzles, drills, and opening trees", async () => {
    const puzzles = await handleOfflineApiRequest<any[]>(
      "/api/training/general-puzzles?tier=beginner"
    );
    expect(puzzles.length).toBeGreaterThan(0);

    const matePuzzles = await handleOfflineApiRequest<any[]>(
      "/api/training/general-puzzles?mate_in=2_plus"
    );
    expect(matePuzzles.length).toBeGreaterThan(0);
    expect(matePuzzles.every((p) => p.mate_in >= 2)).toBe(true);

    const drills = await handleOfflineApiRequest<any[]>("/api/training/drills");
    expect(drills.length).toBeGreaterThan(0);

    const tree = await handleOfflineApiRequest<any>(
      "/api/explorer/families/caro-kann-defense/tree"
    );
    expect(tree.major_variations.length).toBeGreaterThan(0);
  });

  it("imports a PGN game, saves review, and computes analytics locally", async () => {
    const imported = await handleOfflineApiRequest<{ imported_count: number; games: any[] }>(
      "/api/games/import/pgn-paste",
      {
        method: "POST",
        body: JSON.stringify({
          pgn: `[Event "Offline Test"]\n[White "ameer"]\n[Black "Bot"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`,
          user_color: "white",
        }),
      }
    );
    expect(imported.imported_count).toBe(1);
    const gid = imported.games[0].id;

    const reviewRes = await handleOfflineApiRequest<any>(`/api/reviews/${gid}`, {
      method: "POST",
      body: JSON.stringify({
        engine_name: "Stockfish 19",
        depth: 12,
        evaluations: [{ ply: 0, eval_cp: 20, best_move_uci: "e2e4" }],
        generate_puzzles: false,
      }),
    });
    expect(reviewRes.review.summary.white_accuracy).toBeGreaterThanOrEqual(0);

    const analytics = await handleOfflineApiRequest<any>(
      "/api/analytics/player?time_class=all&color=all&player=all"
    );
    expect(analytics.totals.games).toBeGreaterThanOrEqual(1);
    expect(analytics.bot_analytics).toBeTruthy();
  });
});
