import { describe, expect, it } from "vitest";
import { classifyLiveMove, estimateGameRatingClient, moveAccuracyFromWinLoss } from "../lib/liveClassifier";
import {
  analyzeGameReviewLocal,
  computeLichessGameAccuracy,
  computeStaticExchangeEval,
  estimateGameRating,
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
    expect(missedFreePiece.classification).toBe("missed_win");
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
    const gameAcc = computeLichessGameAccuracy(moveAccs, winProbs);
    expect(gameAcc).toBeLessThan(60);

    // Standard Lichess -0.04354 decay: 25% drop -> ~31.5% (no longer crushed to ~3%)
    expect(moveAccuracyFromWinLoss(25)).toBeGreaterThan(25);
    expect(moveAccuracyFromWinLoss(25)).toBeLessThan(40);

    const weakRating = estimateGameRating(49.4, 180, 20, 1200, "loss", 0.25, 0.3);
    const strongRating = estimateGameRating(75, 55, 20, 1200, "win", 0.05, 0.0);
    expect(weakRating).toBeLessThan(800);
    expect(strongRating - weakRating).toBeGreaterThan(500);
    expect(estimateGameRatingClient(49.4, 180, 20, 1200, "loss", 0.25, 0.3)).toBe(weakRating);
  });
});
