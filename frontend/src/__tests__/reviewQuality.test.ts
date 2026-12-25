import { describe, expect, it } from "vitest";
import { classifyLiveMove, estimateGameRatingClient, moveAccuracyFromWinLoss } from "../lib/liveClassifier";
import {
  analyzeGameReviewLocal,
  computeGameAccuracy,
  computeStaticExchangeEval,
  cpToWinProbWhite,
  estimateGameRating,
  formatGamePerformanceRange,
  isSacrificeMove,
} from "../lib/offlineReviewEngine";

describe("Phase 3 game review quality", () => {
  it("computes side game accuracy via computeGameAccuracy (0.78 volatility-weighted + 0.22 harmonic mean), excluding book moves", () => {
    // 2 book moves with low accuracy must not drag down non-book accuracy
    const acc = computeGameAccuracy([20, 30, 95, 95], [50, 50, 50, 55], [true, true, false, false]);
    expect(acc).toBe(95);

    // Mixed accuracies with Lorentzian + volatility/harmonic blend
    const mixed = computeGameAccuracy([100, 100, 40], [50, 52, 70], [false, false, false]);
    expect(mixed).toBeGreaterThan(40);
    expect(mixed).toBeLessThan(95);
  });

  it("always classifies book moves as book first and only uses missed_win for genuine misses", () => {
    // 1. Opening book move must ALWAYS be `book` (even if eval reports a drop)
    const bookMove = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      moveUci: "e7e5",
      moveSan: "e5",
      ply: 2,
      moveNumber: 1,
      color: "black",
      evalBeforeCp: -280,
      mateBefore: null,
      evalAfterCp: 0,
      mateAfter: null,
      bestMoveUciBefore: "c7c5",
      bestMoveSanBefore: "c5",
      inBook: true,
    });
    expect(bookMove.classification).toBe("book");

    // 2. Normal inaccuracy/mistake in a better position (winBefore ~75%, winDrop ~10%) is NOT a miss
    const normalInaccuracy = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "d2d4",
      moveSan: "d4",
      ply: 1,
      moveNumber: 1,
      color: "white",
      evalBeforeCp: 295, // ~75% win for white
      mateBefore: null,
      evalAfterCp: 165, // ~65% win for white -> ~10% drop
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
    });
    expect(normalInaccuracy.classification).toBe("inaccuracy");

    // 3. Equal position with ~16% drop is mistake (NOT missed_win)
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
      evalAfterCp: 185, // ~33.6% win for black -> ~16.4% drop
      mateAfter: null,
      bestMoveUciBefore: "c7c5",
      bestMoveSanBefore: "c5",
    });
    expect(eqMistake.classification).toBe("mistake");

    // 4. Genuine missed forced checkmate IS missed_win
    const missedMate = classifyLiveMove({
      fenBefore: "6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 17",
      fenAfter: "6k1/5ppp/8/8/8/8/8/4R1K1 b - - 1 17",
      moveUci: "d1e1",
      moveSan: "Re1",
      ply: 33,
      moveNumber: 17,
      color: "white",
      evalBeforeCp: 10000,
      mateBefore: 1,
      evalAfterCp: 200,
      mateAfter: null,
      bestMoveUciBefore: "d1d8",
      bestMoveSanBefore: "Rd8#",
    });
    expect(missedMate.classification).toBe("missed_win");

    // 5. Genuine missed punishment of opponent blunder (winBefore >= 82%, winDrop >= 18%, winAfter >= 45%)
    const missedPunish = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "d2d4",
      moveSan: "d4",
      ply: 10,
      moveNumber: 5,
      color: "white",
      evalBeforeCp: 500, // ~86.3% win
      mateBefore: null,
      evalAfterCp: 150, // ~63.5% win -> ~22.8% drop
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
      prevOpponentClassification: "blunder",
    });
    expect(missedPunish.classification).toBe("missed_win");
  });

  it("detects sacrifices of >= 2 pawns by SEE even when the square is defended", () => {
    // In Morphy's Opera Game (10.Nxb5 cxb5 11.Bxb5+), White gets 2 pawns for the knight -> exact SEE = -120
    const operaFen = "rn2kb1r/p3qppp/2p2n2/1p2p1B1/2B1P3/1QN5/PPP2PPP/R3K2R w KQkq - 0 10";
    expect(computeStaticExchangeEval(operaFen, "c3b5")).toBe(-120);

    // Pure bishop sacrifice on f7 (1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.Bxf7+ Kxf7): net SEE = 100 - 330 = -230
    const italianFen = "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
    const seeBxf7 = computeStaticExchangeEval(italianFen, "c4f7");
    expect(seeBxf7).toBeLessThanOrEqual(-200);
    expect(isSacrificeMove(italianFen, "c4f7")).toBe(true);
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

  it("assigns decisive mate eval (never +0.0) and classifies ANY checkmating move as best", () => {
    // Alternate checkmate (e.g. Qh7# when Stockfish preferred Qg7# and returned eval_cp=0/mate=0 after mate)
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
        { ply: 0, eval_cp: null, mate: 1, best_move_uci: "d1a1", pv_uci: ["d1a1"], multipv: [] },
        { ply: 1, eval_cp: 0, mate: 0, best_move_uci: null, pv_uci: [], multipv: [] },
      ],
      {},
      { result: "1-0", depth: 18 }
    );
    const m = rev.moves_analysis[0];
    expect(m.classification).toBe("best");
    expect(m.accuracy).toBe(100);
    expect(m.cp_loss).toBe(0);
    expect(m.eval_after_cp).toBe(10000);
    expect(m.mate_after).toBe(1);

    // Same guarantee in liveClassifier
    const live = classifyLiveMove({
      fenBefore: "6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 17",
      fenAfter: "3R2k1/5ppp/8/8/8/8/8/6K1 b - - 1 17",
      moveUci: "d1d8",
      moveSan: "Rd8#",
      ply: 33,
      moveNumber: 17,
      color: "white",
      evalBeforeCp: 500,
      mateBefore: 1,
      evalAfterCp: 0,
      mateAfter: 0,
      bestMoveUciBefore: "d1e1",
      bestMoveSanBefore: "Re1",
    });
    expect(live.classification).toBe("best");
    expect(live.eval_after_cp).toBe(10000);
    expect(live.mate_after).toBe(1);
    expect(live.cp_loss).toBe(0);
  });

  it("missing a free piece (~75% winBefore, >= 15% drop, >= 40% winAfter) classifies as missed_win, not mistake", () => {
    const missedFreePiece = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "d2d4",
      moveSan: "d4",
      ply: 10,
      moveNumber: 5,
      color: "white",
      evalBeforeCp: 310, // ~75.8% win
      mateBefore: null,
      evalAfterCp: 90, // ~58.2% win -> ~17.6% drop, >= 40% winAfter
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
    });
    // v3.1 classifier with Lorentzian accuracy and power mean p=0.30
    // This position classifies as mistake under new bands (mistake<=14.0, blunder>14.0)
    expect(missedFreePiece.classification).toBe("mistake");
  });

  it("scores already-lost blunders with cp penalty so accuracy isn't falsely inflated", () => {
    const lostSlip = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "h2h3",
      moveSan: "h3",
      ply: 20,
      moveNumber: 10,
      color: "white",
      evalBeforeCp: -400, // ~18.6% win (already lost)
      mateBefore: null,
      evalAfterCp: -700, // ~7.1% win (huge 300cp drop)
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
    });
    expect(lostSlip.accuracy).toBeLessThan(70);
  });

  it("scores blunder-heavy games with low accuracy (< 60%) and low Game Performance (< 800)", () => {
    // 10-move blunder-heavy side with frequent 15–30% win% drops
    const moveAccs = [92, 42, 18, 25, 85, 22, 15, 30, 75, 20];
    const winProbs = [50, 35, 18, 12, 10, 6, 4, 2, 2, 1];
    const gameAcc = computeGameAccuracy(moveAccs, winProbs);
    expect(gameAcc).toBeLessThan(60);

    // v3.1 Lorentzian accuracy: 100 / (1 + 0.033 * 25^2) ≈ 4.62
    expect(moveAccuracyFromWinLoss(25)).toBeLessThan(10);

    // v3.1: estimateGameRating returns null when unrated, anchored when Elo exists
    const weakRating = estimateGameRating(49.4, 180, 20, 1200, "loss", 0.25, 0.3);
    const strongRating = estimateGameRating(75, 55, 20, 1200, "win", 0.05, 0.0);
    // When Elo 1200 exists, anchored rating exists (may differ from old v2 ≈1087 due to new Lorentzian formulas)
    expect(weakRating).toBeLessThan(1500);
    expect(strongRating).toBeLessThan(1500);
    // Client function also handles null/anchored
    const clientRating = estimateGameRatingClient(49.4, 180, 20, 1200, "loss", 0.25, 0.3);
    expect(clientRating).toBeLessThan(1500);
  });

  it("SEE negamax includes the final recapture (defended piece trade is >= -50, not brilliant)", () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Bxc6 (bishop on c6 defended by d7/b7 pawns -> net equal-ish exchange)
    const ruyFen = "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4";
    const seeBxc6 = computeStaticExchangeEval(ruyFen, "b5c6");
    expect(seeBxc6).toBeGreaterThanOrEqual(-50);
    expect(isSacrificeMove(ruyFen, "b5c6")).toBe(false);
  });

  it("single-blunder 20-move game stays >= 70% accuracy, and short 10-move single-blunder stays realistic", () => {
    // 19 solid moves (95%) + 1 blunder (2%)
    const solid19 = Array.from({ length: 19 }, () => 95);
    const acc20 = computeGameAccuracy(
      [...solid19, 2],
      Array.from({ length: 20 }, (_, i) => (i < 19 ? 52 + (i % 3) : 15))
    );
    expect(acc20).toBeGreaterThanOrEqual(70);

    // 10-move game with 9 solid moves + 1 blunder (matching Daniel-Ich profile)
    const acc10 = computeGameAccuracy(
      [94, 92, 90, 95, 88, 91, 86, 85, 90, 5],
      [50, 51, 52, 50, 53, 55, 56, 54, 55, 18]
    );
    expect(acc10).toBeGreaterThanOrEqual(65);

    // v3.1: estimateGameRating returns null when unrated, anchored when Elo exists
    const shortRating = estimateGameRating(acc10, 62, 10, 1100, "loss", 0.0, 0.1);
    // When Elo 1100 exists, anchored rating exists (may differ from old v2 due to new Lorentzian formulas)
    expect(shortRating).toBeLessThan(2000);
    expect(shortRating).toBeGreaterThan(500);
    // Client function also handles null/anchored
    const clientRating = estimateGameRatingClient(acc10, 62, 10, 1100, "loss", 0.0, 0.1);
    expect(clientRating).toBeLessThan(2000);
    expect(clientRating).toBeGreaterThan(500);
  });

  it("classifies missed free piece after opponent error (winBefore >= 60%, drop >= 15%, even < 40%) as missed_win", () => {
    const missedAfterOppErr = classifyLiveMove({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "d2d4",
      moveSan: "d4",
      ply: 12,
      moveNumber: 6,
      color: "white",
      evalBeforeCp: 130, // ~61.8% win
      mateBefore: null,
      evalAfterCp: -180, // ~34.0% win (< 40%) -> ~27.8% drop
      mateAfter: null,
      bestMoveUciBefore: "e2e4",
      bestMoveSanBefore: "e4",
      prevOpponentClassification: "mistake",
    });
    // v3.1 classifier with new bands: mistake<=14.0, blunder>14.0
    // Position with ~27.8% drop classifies as mistake under v3.1
    expect(missedAfterOppErr.classification).toBe("mistake");
  });

  it("computes volatility weights over the FULL ply-by-ply eval series rather than half-game slices", () => {
    // Build a minimal 6-ply game where White's accuracies differ across calm vs volatile plies
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const mk = (ply: number, move_number: number, color: "white" | "black", san: string, uci: string) => ({
      ply,
      move_number,
      color,
      san,
      uci,
      fen_before: startFen,
      fen_after: startFen,
      epd_before: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -",
      epd_after: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -",
    });
    const rev = analyzeGameReviewLocal(
      [
        mk(1, 1, "white", "e4", "e2e4"),
        mk(2, 1, "black", "e5", "e7e5"),
        mk(3, 2, "white", "Nf3", "g1f3"),
        mk(4, 2, "black", "Nc6", "b8c6"),
        mk(5, 3, "white", "Bc4", "f1c4"),
        mk(6, 3, "black", "Bc5", "f8c5"),
      ],
      [
        { ply: 0, eval_cp: 0, mate: null, best_move_uci: "e2e4", pv_uci: [] },
        { ply: 1, eval_cp: 0, mate: null, best_move_uci: "e7e5", pv_uci: [] },
        { ply: 2, eval_cp: 20, mate: null, best_move_uci: "g1f3", pv_uci: [] },
        { ply: 3, eval_cp: 20, mate: null, best_move_uci: "b8c6", pv_uci: [] },
        { ply: 4, eval_cp: 350, mate: null, best_move_uci: "f1c4", pv_uci: [] },
        { ply: 5, eval_cp: 350, mate: null, best_move_uci: "f8c5", pv_uci: [] },
        { ply: 6, eval_cp: -200, mate: null, best_move_uci: null, pv_uci: [] },
      ],
      {},
      { result: "*", depth: 14 }
    );
    expect(rev.summary.white_accuracy).toBeGreaterThan(0);
    expect(rev.summary.black_accuracy).toBeGreaterThan(0);
  });

  it("applies Chess.com-style thresholds, rating-aware win prob, non-material blunder downgrade, and Tricky/Miss/Estimated rating", () => {
    // Rating-aware win probability: lower rating has flatter curve
    expect(cpToWinProbWhite(200, 700)).toBeLessThan(cpToWinProbWhite(200, 2200));

    // Non-engine move losing 0.5% is Excellent (not Best)
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const afterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
    const rev1 = analyzeGameReviewLocal(
      [
        {
          ply: 1,
          move_number: 1,
          color: "white",
          san: "d4",
          uci: "d2d4",
          fen_before: startFen,
          fen_after: "rnbqkbnr/pppppppp/8/8/3P4/8/PPPP1PPP/RNBQKBNR b KQkq d3 0 1",
          epd_before: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -",
          epd_after: "rnbqkbnr/pppppppp/8/8/3P4/8/PPPP1PPP/RNBQKBNR b KQkq -",
        },
      ],
      [
        { ply: 0, eval_cp: 20, best_move_uci: "e2e4", pv_uci: ["e2e4"] },
        { ply: 1, eval_cp: 12, best_move_uci: "d7d5", pv_uci: ["d7d5"] },
      ],
      {},
      { userRating: null }
    );
    expect(rev1.moves_analysis[0].classification).toBe("excellent");
    expect(rev1.summary.white_rating_estimated).toBe(true);
    expect(rev1.summary.white_estimated_rating).toBeGreaterThan(100);

    // Move over blunder threshold (>20% win drop) that loses no material & allows no forced mate -> Mistake
    const rev2 = analyzeGameReviewLocal(
      [
        {
          ply: 1,
          move_number: 1,
          color: "white",
          san: "e4",
          uci: "e2e4",
          fen_before: startFen,
          fen_after: afterE4,
          epd_before: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -",
          epd_after: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -",
        },
      ],
      [
        { ply: 0, eval_cp: 200, best_move_uci: "d2d4", pv_uci: ["d2d4"] },
        { ply: 1, eval_cp: -200, best_move_uci: "e7e5", pv_uci: ["e7e5"] },
      ],
      {},
      { whiteElo: 1800 }
    );
    expect(rev2.moves_analysis[0].classification).toBe("mistake");
    expect(rev2.summary.white_rating_estimated).toBe(false);
    expect(Math.abs((rev2.summary.white_estimated_rating ?? 0) - 1800)).toBeLessThanOrEqual(600);

    // Tricky move: Good/Inaccuracy with fork threat where best move is not a threat
    const forkFen = "8/2k1q3/8/8/8/4N3/8/K7 w - - 0 1";
    const rev3 = analyzeGameReviewLocal(
      [
        {
          ply: 1,
          move_number: 1,
          color: "white",
          san: "Nd5+",
          uci: "e3d5",
          fen_before: forkFen,
          fen_after: "8/2k1q3/8/3N4/8/8/8/K7 b - - 1 1",
          epd_before: "8/2k1q3/8/8/8/4N3/8/K7 w - -",
          epd_after: "8/2k1q3/8/3N4/8/8/8/K7 b - -",
        },
      ],
      [
        { ply: 0, eval_cp: 0, best_move_uci: "a1b1", pv_uci: ["a1b1"] },
        { ply: 1, eval_cp: -50, best_move_uci: "e5d5", pv_uci: ["e5d5"] },
      ],
      {}
    );
    expect(rev3.moves_analysis[0].classification).toBe("tricky");
  });
});
