import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { APP_THEMES, formatEvalScore } from "../lib/themes";
import { explainMoveLocally } from "../lib/offlineCoach";
import { BOT_ROSTER, getBotChatMessage } from "../lib/bots";
import {
  ENGINE_CATALOG,
  normalizeUciScore,
  parseUciInfoLine,
  uciPvToSan,
} from "../lib/stockfishWorker";
import { classifyLiveMove, estimateGameRatingClient, tryScoreToCpWhite } from "../lib/liveClassifier";
import {
  annotateNodeInTree,
  createInitialTree,
  deleteVariationBranch,
  insertEngineLineIntoTree,
  insertMoveIntoTree,
  STANDARD_FEN,
} from "../lib/variationTree";

describe("Variation tree & chess utilities", () => {
  it("preserves original mainline when adding custom & engine variations", () => {
    const chess = new Chess();
    const m1 = chess.move("e4");
    const fen1 = chess.fen();
    const m2 = chess.move("e5");
    const fen2 = chess.fen();

    const tree = createInitialTree(STANDARD_FEN, [
      {
        ply: 1,
        move_number: 1,
        color: "white",
        san: m1.san,
        uci: "e2e4",
        fen_before: STANDARD_FEN,
        fen_after: fen1,
        epd_before: "",
        epd_after: "",
      },
      {
        ply: 2,
        move_number: 1,
        color: "black",
        san: m2.san,
        uci: "e7e5",
        fen_before: fen1,
        fen_after: fen2,
        epd_before: "",
        epd_after: "",
      },
    ]);

    // Branch off ply 1 with 1...c5
    const sicilian = new Chess(fen1);
    const c5 = sicilian.move("c5");
    const res = insertMoveIntoTree(tree, "main-1", {
      uci: "c7c5",
      san: c5.san,
      fenAfter: sicilian.fen(),
      source: "custom",
    });

    expect(res.tree.children[0].children.length).toBe(2);
    expect(res.tree.children[0].children[0].san).toBe("e5");
    expect(res.tree.children[0].children[1].san).toBe("c5");

    // Annotate custom node & verify mainline cannot be deleted
    const annotated = annotateNodeInTree(res.tree, res.insertedNodeId, {
      comment: "Sicilian alternative",
      nag: "!",
    });
    expect(annotated.children[0].children[1].comment).toBe("Sicilian alternative");

    const afterTryDeleteMain = deleteVariationBranch(annotated, "main-2");
    expect(afterTryDeleteMain.children[0].children.length).toBe(2);

    const afterDeleteCustom = deleteVariationBranch(annotated, res.insertedNodeId);
    expect(afterDeleteCustom.children[0].children.length).toBe(1);
  });

  it("inserts Stockfish PV lines and converts UCI to SAN", () => {
    const sans = uciPvToSan(STANDARD_FEN, ["e2e4", "c7c5", "g1f3"]);
    expect(sans).toEqual(["e4", "c5", "Nf3"]);

    const base = createInitialTree(STANDARD_FEN, []);
    const { tree } = insertEngineLineIntoTree(base, "root", STANDARD_FEN, ["d2d4", "d7d5"], 25, null);
    expect(tree.children[0].san).toBe("d4");
    expect(tree.children[0].children[0].san).toBe("d5");
  });

  it("formats centipawn and mate evaluation scores", () => {
    expect(formatEvalScore(150, null)).toBe("+1.5");
    expect(formatEvalScore(-80, null)).toBe("-0.8");
    expect(formatEvalScore(null, 3)).toBe("+M3");
    expect(formatEvalScore(null, -2)).toBe("-M2");
  });

  it("generates offline coach explanations and bot chat without API keys", () => {
    const exp = explainMoveLocally({
      fenBefore: STANDARD_FEN,
      moveUci: "d2d4",
      moveSan: "d4",
      ply: 1,
      openingName: "Queen's Pawn Game",
    });
    expect(exp.headline).toContain("d4");
    expect(exp.explanation).toContain("Queen's Pawn Game");

    const blunderExp = explainMoveLocally({
      fenBefore: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
      moveUci: "f3e5",
      moveSan: "Nxe5",
      bestMoveUci: "f1b5",
      moveAnalysis: {
        ply: 5,
        move_number: 3,
        color: "white",
        san: "Nxe5",
        uci: "f3e5",
        fen_before: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
        fen_after: "",
        phase: "opening",
        classification: "blunder",
        accuracy: 10,
        cp_loss: 350,
        win_loss: 25,
        win_prob_before: 52,
        win_prob_after: 27,
        eval_before_cp: 20,
        eval_after_cp: -330,
        best_move_uci: "f1b5",
        best_move_san: "Bb5",
        pv_uci: ["f1b5"],
        multipv: [],
      },
    });
    expect(blunderExp.explanation).toContain("Bb5 was better");

    expect(BOT_ROSTER.length).toBeGreaterThanOrEqual(12);
    const chat = getBotChatMessage(BOT_ROSTER[0], "greeting");
    expect(chat.length).toBeGreaterThan(5);
    expect(APP_THEMES.length).toBeGreaterThanOrEqual(6);
    expect(ENGINE_CATALOG.some((e) => e.id === "fairy-stockfish")).toBe(true);
  });

  it("normalizes Stockfish UCI scores to White perspective and rejects bound spikes", () => {
    expect(normalizeUciScore(920, null, "w")).toEqual({ eval_cp: 920, mate: null });
    expect(normalizeUciScore(920, null, "b")).toEqual({ eval_cp: -920, mate: null });
    expect(normalizeUciScore(null, 1, "w")).toEqual({ eval_cp: null, mate: 1 });
    expect(normalizeUciScore(null, 1, "b")).toEqual({ eval_cp: null, mate: -1 });
    expect(normalizeUciScore(null, -2, "b")).toEqual({ eval_cp: null, mate: 2 });

    const blackMateInfo = parseUciInfoLine(
      "info depth 14 seldepth 18 multipv 1 score mate -1 nps 420000 pv e2e4",
      "b"
    );
    expect(blackMateInfo?.mate).toBe(1);
    expect(blackMateInfo?.depth).toBe(14);
    expect(blackMateInfo?.multipv).toBe(1);

    const upperboundIgnored = parseUciInfoLine(
      "info depth 19 seldepth 24 multipv 1 score cp 550 upperbound nps 500000 pv g1f3",
      "w"
    );
    expect(upperboundIgnored).toBeNull();
  });

  it("tryScoreToCpWhite returns null on missing/NaN evals and preserves genuine 0 cp", () => {
    // Missing evalCp should return null
    expect(tryScoreToCpWhite(undefined, null)).toBeNull();
    expect(tryScoreToCpWhite(null, null)).toBeNull();
    // NaN should return null
    expect(tryScoreToCpWhite(NaN, null)).toBeNull();
    // Genuine 0 cp should be preserved
    expect(tryScoreToCpWhite(0, null)).toBe(0);
    // Mate takes precedence over evalCp
    expect(tryScoreToCpWhite(50, 1)).toBe(10000);
    expect(tryScoreToCpWhite(-50, -1)).toBe(-10000);
  });

  it("normalizeUciScore preserves null when cpRaw/mateRaw is null", () => {
    expect(normalizeUciScore(920, null, "w")).toEqual({ eval_cp: 920, mate: null });
    expect(normalizeUciScore(920, null, "b")).toEqual({ eval_cp: -920, mate: null });
    expect(normalizeUciScore(null, 1, "w")).toEqual({ eval_cp: null, mate: 1 });
    expect(normalizeUciScore(null, 1, "b")).toEqual({ eval_cp: null, mate: -1 });
    expect(normalizeUciScore(null, -2, "b")).toEqual({ eval_cp: null, mate: 2 });
    expect(normalizeUciScore(0, null, "w")).toEqual({ eval_cp: 0, mate: null });
    expect(normalizeUciScore(0, null, "b")).toEqual({ eval_cp: 0, mate: null });
  });

  it("classifies custom what-if moves and estimates single-game rating", () => {
    const blunderMove = classifyLiveMove({
      fenBefore: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
      fenAfter: "",
      moveUci: "f3e5",
      moveSan: "Nxe5",
      ply: 5,
      moveNumber: 3,
      color: "white",
      evalBeforeCp: 25,
      mateBefore: null,
      evalAfterCp: -320,
      mateAfter: null,
      bestMoveUciBefore: "f1b5",
      bestMoveSanBefore: "Bb5",
    });
    expect(blunderMove.classification).toBe("blunder");
    expect(blunderMove.best_move_san).toBe("Bb5");

    const bestMove = classifyLiveMove({
      fenBefore: STANDARD_FEN,
      fenAfter: "",
      moveUci: "e2e4",
      moveSan: "e4",
      ply: 1,
      moveNumber: 1,
      color: "white",
      evalBeforeCp: 20,
      mateBefore: null,
      evalAfterCp: 22,
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
    });
    expect(bestMove.classification).toBe("best");

    const strongPerf = estimateGameRatingClient(95, 10, 32, 1850, "win");
    const weakPerf = estimateGameRatingClient(52, 110, 32, 1250, "loss");
    // v3.1: estimateGameRatingClient returns null when unrated, anchored rating when Elo exists
    expect(strongPerf).toBeGreaterThan(400);
    expect(weakPerf).toBeLessThan(1500);
  });

  it("detects threefold repetition when full game history is preserved", () => {
    const chess = new Chess();
    const seq = ["Nf3", "Nf6", "Ng1", "Ng8", "Nf3", "Nf6", "Ng1", "Ng8"];
    for (const san of seq) {
      chess.move(san);
    }
    expect(chess.isThreefoldRepetition()).toBe(true);
    expect(chess.isDraw()).toBe(true);
  });

  it("includes expanded bots across all 4 tiers with valid opening books", () => {
    expect(BOT_ROSTER.length).toBeGreaterThanOrEqual(24);
    for (const tier of ["beginner", "intermediate", "advanced", "master"] as const) {
      const inTier = BOT_ROSTER.filter((b) => b.tier === tier);
      expect(inTier.length).toBeGreaterThanOrEqual(6);
    }
    for (const bot of BOT_ROSTER) {
      expect(bot.openingPreference.length).toBeGreaterThan(2);
      if (bot.openingBook?.length) {
        const c = new Chess();
        for (const san of bot.openingBook) {
          const mv = c.move(san);
          expect(mv).not.toBeNull();
        }
      }
    }
  });
});
