import { describe, expect, it } from "vitest";
import { classifyLiveMove } from "../lib/liveClassifier";
import {
  analyzeGameReviewLocal,
  computeLichessGameAccuracy,
  computeStaticExchangeEval,
  formatGamePerformanceRange,
  isSacrificeMove,
} from "../lib/offlineReviewEngine";

describe("Phase 3 game review quality", () => {
  it("computes Lichess-style accuracy as mean of volatility-weighted average and harmonic mean, excluding book moves", () => {
    // 2 book moves with low accuracy must not drag down non-book accuracy
    const acc = computeLichessGameAccuracy([20, 30, 95, 95], [50, 50, 50, 55], [true, true, false, false]);
    expect(acc).toBe(95);

    // Mixed accuracies produce a value below plain arithmetic mean because of harmonic mean
    const mixed = computeLichessGameAccuracy([100, 100, 40], [50, 52, 70], [false, false, false]);
    const plainAvg = (100 + 100 + 40) / 3;
    expect(mixed).toBeLessThan(plainAvg);
    expect(mixed).toBeGreaterThan(40);
  });

  it("only assigns missed_opportunity when best move win% >= 70 and drop is 8-15%", () => {
    // Equal position (win% ~50) with 12% drop should be mistake, NOT missed_opportunity
    const eqMistake = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      moveUci: "e7e5",
      moveSan: "e5",
      ply: 2,
      moveNumber: 1,
      color: "black",
      evalBeforeCp: 0, // 50% win for black
      mateBefore: null,
      evalAfterCp: 140, // ~37% win for black -> ~13% drop
      mateAfter: null,
      bestMoveUciBefore: "c7c5",
      bestMoveSanBefore: "c5",
    });
    expect(eqMistake.classification).toBe("mistake");

    // Winning position (win% >= 70) with 8-15% drop should be missed_opportunity
    const missedOpp = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "d2d4",
      moveSan: "d4",
      ply: 1,
      moveNumber: 1,
      color: "white",
      evalBeforeCp: 280, // ~73.7% win for white
      mateBefore: null,
      evalAfterCp: 140, // ~62.6% win for white -> ~11.1% drop
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
    });
    expect(missedOpp.classification).toBe("missed_opportunity");
  });

  it("detects sacrifices of >= 2 pawns by SEE even when the square is defended (Morphy 10.Nxb5)", () => {
    // Position before 10.Nxb5 in Morphy's Opera Game
    const fen = "rn2kb1r/p3qppp/2p2n2/1p2p1B1/2B1P3/1QN5/PPP2PPP/R3K2R w KQkq - 0 10";
    // Wait: exact Morphy Opera Game position before 10.Nxb5:
    const operaFen = "rn2kb1r/p3qppp/2p2n2/1p2p1B1/2B1P3/1QN5/PPP2PPP/R3K2R w KQkq - 0 10";
    // White knight on c3 captures pawn on b5 defended by c6 pawn (SEE = +100 - 320 = -220)
    const see = computeStaticExchangeEval(operaFen, "c3b5");
    expect(see).toBeLessThanOrEqual(-200);
    expect(isSacrificeMove(operaFen, "c3b5")).toBe(true);
  });

  it("formats Game Performance as a range (±125 normal, ±200 under 25 moves)", () => {
    expect(formatGamePerformanceRange(1500, 30)).toBe("1500 ± 125");
    expect(formatGamePerformanceRange(1500, 20)).toBe("1500 ± 200");
  });

  it("never lists a checkmating move (like 17.Rd8#) as a Critical Moment mistake", () => {
    const rev = analyzeGameReviewLocal(
      [
        {
          ply: 1,
          move_number: 17,
          color: "white",
          san: "Rd8#",
          uci: "d1d8",
          fen_before: "6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 17",
          fen_after: "3R2k1/5ppp/8/8/8/8/8/6K1 b - - 1 17",
          epd_before: "6k1/5ppp/8/8/8/8/8/3R2K1 w - -",
          epd_after: "3R2k1/5ppp/8/8/8/8/8/6K1 b - -",
        },
      ],
      [
        { ply: 0, eval_cp: null, mate: 1, best_move_uci: "d1d8", pv_uci: ["d1d8"], multipv: [] },
        { ply: 1, eval_cp: null, mate: 0, best_move_uci: null, pv_uci: [], multipv: [] },
      ],
      {},
      { result: "1-0", depth: 18 }
    );
    expect(rev.summary.critical_moments.some((cm) => cm.san === "Rd8#")).toBe(false);
    expect(rev.summary.weakest_moves.white.some((m) => m.san === "Rd8#")).toBe(false);
  });
});
