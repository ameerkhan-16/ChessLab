import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleOfflineApiRequest } from "../lib/offlineBackend";
import {
  getBotDefaults,
  getBotStarsMap,
  getCompletedDrillIds,
  getPendingPuzzleIds,
  getPuzzleJourneyStats,
  getPuzzleResumeState,
  getPuzzleStarsMap,
  getPuzzleStreak,
  markDrillCompleted,
  markPuzzlePending,
  recordBotVictory,
  recordPuzzleStars,
  removePuzzlePending,
  saveBotDefaults,
  savePuzzleResumeState,
  setOfflineStandaloneMode,
  setPuzzleStreak,
} from "../lib/offlineStorage";
import {
  buildPieceOnlyHint,
  calcBotVictoryStars,
  calcPuzzleStars,
  formatStarsText,
} from "../lib/textUtils";

describe("ChessLab v4.4 features", () => {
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

  it("bundles 2,500+ strictly unique puzzles balanced across White and Black", async () => {
    const meta = await handleOfflineApiRequest<any>("/api/training/puzzles-meta");
    expect(meta.total).toBeGreaterThanOrEqual(2500);
    expect(meta.by_side.white).toBeGreaterThan(1000);
    expect(meta.by_side.black).toBeGreaterThan(1000);

    const whitePuzzles = await handleOfflineApiRequest<any[]>(
      "/api/training/general-puzzles?side=white"
    );
    const blackPuzzles = await handleOfflineApiRequest<any[]>(
      "/api/training/general-puzzles?side=black"
    );
    expect(whitePuzzles.length).toBe(meta.by_side.white);
    expect(blackPuzzles.length).toBe(meta.by_side.black);
    expect(whitePuzzles.every((p) => p.side_to_move === "white")).toBe(true);
    expect(blackPuzzles.every((p) => p.side_to_move === "black")).toBe(true);

    const all = [...whitePuzzles, ...blackPuzzles];
    const uniqueIds = new Set(all.map((p) => p.puzzle_id));
    const uniqueFens = new Set(all.map((p) => p.fen.split(" ").slice(0, 2).join(" ")));
    expect(uniqueIds.size).toBe(meta.total);
    expect(uniqueFens.size).toBe(meta.total);
  });

  it("builds piece-only hints without leaking destination squares or SAN", () => {
    const fen = "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
    expect(buildPieceOnlyHint(fen, "f3")).toBe("Look at your Knight on f3");
    expect(buildPieceOnlyHint(fen, "c4")).toBe("Look at your Bishop on c4");
    expect(buildPieceOnlyHint(fen, "e1")).toBe("Look at your King on e1");
    expect(buildPieceOnlyHint(fen, "d1")).toBe("Look at your Queen on d1");
    expect(buildPieceOnlyHint(fen, "f3")).not.toContain("g5");
  });

  it("scores 3-2-1 puzzle stars accurately and keeps highest star per puzzle", () => {
    expect(calcPuzzleStars({ usedHint: false, usedShowMove: false })).toBe(3);
    expect(calcPuzzleStars({ usedHint: true, usedShowMove: false })).toBe(2);
    expect(calcPuzzleStars({ usedHint: false, usedShowMove: true })).toBe(1);
    expect(calcPuzzleStars({ usedHint: true, usedShowMove: true })).toBe(1);
    expect(formatStarsText(3)).toBe("★★★");
    expect(formatStarsText(2)).toBe("★★☆");
    expect(formatStarsText(1)).toBe("★☆☆");

    recordPuzzleStars("p1", 1);
    recordPuzzleStars("p1", 3);
    recordPuzzleStars("p1", 2); // lower score must NOT overwrite 3
    recordPuzzleStars("p2", 2);
    setPuzzleStreak(4);

    const starsMap = getPuzzleStarsMap();
    expect(starsMap.p1).toBe(3);
    expect(starsMap.p2).toBe(2);
    expect(getPuzzleStreak()).toBe(4);

    const journey = getPuzzleJourneyStats();
    expect(journey.solvedCount).toBe(2);
    expect(journey.totalStars).toBe(5);
    expect(journey.threeStars).toBe(1);
    expect(journey.twoStars).toBe(1);
    expect(journey.oneStar).toBe(0);

    savePuzzleResumeState({ tier: "advanced", modeTheme: "mate:3", side: "black", genIdx: 12, genPuzzleKey: "p2" });
    expect(getPuzzleResumeState()).toEqual({
      tier: "advanced",
      modeTheme: "mate:3",
      side: "black",
      genIdx: 12,
      genPuzzleKey: "p2",
    });
  });

  it("scores 3-2-1 bot victory stars and persists highest star + defaults", () => {
    expect(
      calcBotVictoryStars({ usedTakeback: false, usedHint: false, usedShowMove: false, usedEvalBar: false })
    ).toBe(3);
    expect(
      calcBotVictoryStars({ usedTakeback: false, usedHint: false, usedShowMove: false, usedEvalBar: true })
    ).toBe(2);
    expect(
      calcBotVictoryStars({ usedTakeback: true, usedHint: false, usedShowMove: false, usedEvalBar: false })
    ).toBe(2);
    expect(
      calcBotVictoryStars({ usedTakeback: false, usedHint: true, usedShowMove: false, usedEvalBar: false })
    ).toBe(2);
    expect(
      calcBotVictoryStars({ usedTakeback: false, usedHint: false, usedShowMove: true, usedEvalBar: false })
    ).toBe(1);

    recordBotVictory("bot-rusty", 2);
    recordBotVictory("bot-rusty", 3);
    recordBotVictory("bot-rusty", 1); // must retain highest star = 3
    const botMap = getBotStarsMap();
    expect(botMap["bot-rusty"].stars).toBe(3);
    expect(botMap["bot-rusty"].wins).toBe(3);

    // Default Eval Bar must be OFF
    expect(getBotDefaults().showEvalBar).toBe(false);
    expect(getBotDefaults().allowTakebacks).toBe(false);
    saveBotDefaults({ allowTakebacks: true, sidePreference: "black" });
    expect(getBotDefaults()).toEqual({ showEvalBar: false, allowTakebacks: true, sidePreference: "black" });
  });

  it("tracks pending/in-progress puzzles and clears them automatically when solved", () => {
    markPuzzlePending("pending-a");
    markPuzzlePending("pending-b");
    expect(getPendingPuzzleIds().has("pending-a")).toBe(true);
    expect(getPendingPuzzleIds().has("pending-b")).toBe(true);

    // Solving a puzzle automatically clears it from pending
    recordPuzzleStars("pending-a", 2);
    expect(getPendingPuzzleIds().has("pending-a")).toBe(false);
    expect(getPendingPuzzleIds().has("pending-b")).toBe(true);

    // Solved puzzle cannot be re-added as pending
    markPuzzlePending("pending-a");
    expect(getPendingPuzzleIds().has("pending-a")).toBe(false);

    removePuzzlePending("pending-b");
    expect(getPendingPuzzleIds().size).toBe(0);

    savePuzzleResumeState({
      tier: "all",
      modeTheme: "all",
      side: "white",
      statusFilter: "pending",
      genIdx: 3,
      genPuzzleKey: "pending-b",
    });
    expect(getPuzzleResumeState()?.statusFilter).toBe("pending");
  });

  it("bundles 100+ unique balanced drills and persists completed drill IDs", async () => {
    const drills = await handleOfflineApiRequest<any[]>("/api/training/drills");
    expect(drills.length).toBeGreaterThanOrEqual(100);
    const byCat = drills.reduce((acc: Record<string, number>, d) => {
      acc[d.category] = (acc[d.category] || 0) + 1;
      return acc;
    }, {});
    expect(byCat.endgame).toBeGreaterThanOrEqual(30);
    expect(byCat.tactical).toBeGreaterThanOrEqual(30);
    expect(byCat.positional).toBeGreaterThanOrEqual(30);
    expect(new Set(drills.map((d) => d.id)).size).toBe(drills.length);

    markDrillCompleted(drills[0].id);
    expect(getCompletedDrillIds().has(drills[0].id)).toBe(true);
  });
});
