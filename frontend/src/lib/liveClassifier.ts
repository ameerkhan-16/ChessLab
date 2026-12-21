import { Chess } from "chess.js";
import { MoveAnalysis, MoveClassification } from "../types/chess";

export function scoreToCpWhite(evalCp: number | null | undefined, mate: number | null | undefined): number {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 10000 - Math.min(900, Math.abs(mate) * 10) : -10000 + Math.min(900, Math.abs(mate) * 10);
  }
  return evalCp ?? 0;
}

export function cpToWinProbWhite(cpWhite: number): number {
  const clamped = Math.max(-1500, Math.min(1500, cpWhite));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function moveAccuracyFromWinLoss(winLoss: number): number {
  const acc = 103.1668 * Math.exp(-0.068 * Math.max(0, winLoss)) - 3.1669;
  return Math.round(Math.max(0, Math.min(100, acc)) * 10) / 10;
}

export function estimateGameRatingClient(
  accuracy: number,
  acpl: number,
  moveCount: number,
  opponentElo?: number | null,
  resultForSide?: "win" | "loss" | "draw" | null,
  mistakeRate = 0,
  blunderRate = 0
): number {
  const acc = Math.max(0, Math.min(100, accuracy));
  const accScore = 100 + Math.pow(acc / 100, 2.35) * 2650;
  const acplScore = 2600 - 460 * Math.log1p(Math.max(0, acpl) / 2.0);
  let perf = 0.62 * accScore + 0.38 * acplScore;

  perf -= Math.min(700, blunderRate * 1400 + mistakeRate * 380);

  if (opponentElo && opponentElo >= 200 && opponentElo <= 3200) {
    const bonus = resultForSide === "win" ? 90 : resultForSide === "loss" ? -80 : 5;
    perf = 0.85 * perf + 0.15 * (opponentElo + bonus);
  }

  if (moveCount < 10 && accuracy >= 60) {
    const weight = Math.max(0.45, moveCount / 10);
    const baseline = opponentElo && opponentElo >= 200 && opponentElo <= 3200 ? opponentElo : 1200;
    perf = weight * perf + (1 - weight) * baseline;
  }

  return Math.max(200, Math.min(3000, Math.round(perf / 10) * 10));
}

export function classifyLiveMove(params: {
  fenBefore: string;
  fenAfter: string;
  moveUci: string;
  moveSan: string;
  ply: number;
  moveNumber: number;
  color: "white" | "black";
  evalBeforeCp: number | null | undefined;
  mateBefore: number | null | undefined;
  evalAfterCp: number | null | undefined;
  mateAfter: number | null | undefined;
  bestMoveUciBefore?: string | null;
  bestMoveSanBefore?: string | null;
  secondLineWinGap?: number;
}): MoveAnalysis {
  const sign = params.color === "white" ? 1 : -1;
  let isCheckmateAfter = (params.moveSan || "").endsWith("#");
  if (!isCheckmateAfter && params.fenAfter) {
    try {
      isCheckmateAfter = new Chess(params.fenAfter).isCheckmate();
    } catch {
      // ignore
    }
  }
  const cpWhiteBefore = scoreToCpWhite(params.evalBeforeCp, params.mateBefore);
  const cpWhiteAfter = isCheckmateAfter
    ? params.color === "white"
      ? 10000
      : -10000
    : scoreToCpWhite(params.evalAfterCp, params.mateAfter);
  const effectiveMateAfter = isCheckmateAfter
    ? params.color === "white"
      ? 1
      : -1
    : params.mateAfter;

  const winWhiteBefore = cpToWinProbWhite(cpWhiteBefore);
  const winWhiteAfter = cpToWinProbWhite(cpWhiteAfter);

  const winMoverBefore = params.color === "white" ? winWhiteBefore : 100 - winWhiteBefore;
  const winMoverAfter = params.color === "white" ? winWhiteAfter : 100 - winWhiteAfter;
  const winLoss = isCheckmateAfter ? 0 : Math.max(0, winMoverBefore - winMoverAfter);

  const cpLoss = isCheckmateAfter
    ? 0
    : Math.min(1000, Math.max(0, cpWhiteBefore * sign - cpWhiteAfter * sign));
  const normalizedPlayedUci = (params.moveUci || "").trim().toLowerCase();
  const normalizedBestUci = (params.bestMoveUciBefore || "").trim().toLowerCase();
  const isBest = isCheckmateAfter || Boolean(normalizedBestUci && normalizedPlayedUci === normalizedBestUci);
  const effectiveWinLoss = isBest ? 0 : winLoss;
  const effectiveCpLoss = isBest ? 0 : cpLoss;
  const secondGap = params.secondLineWinGap ?? 0;

  let classification: MoveClassification;
  if (isCheckmateAfter) {
    classification = "best";
  } else if ((isBest || effectiveWinLoss <= 1.2) && winMoverBefore <= 85 && secondGap >= 8.0) {
    classification = "great";
  } else if (isBest || effectiveWinLoss <= 0.6) {
    classification = "best";
  } else if (effectiveWinLoss <= 2.2) {
    classification = "excellent";
  } else if (effectiveWinLoss <= 5.0) {
    classification = "good";
  } else if (winMoverBefore >= 75 && winMoverAfter < 60 && effectiveWinLoss >= 12.0) {
    classification = "missed_win";
  } else if (winMoverBefore >= 70 && effectiveWinLoss >= 8.0 && effectiveWinLoss <= 15.0 && !isBest) {
    classification = "missed_opportunity";
  } else if (effectiveWinLoss <= 10.0) {
    classification = "inaccuracy";
  } else if (effectiveWinLoss <= 20.0) {
    classification = "mistake";
  } else {
    classification = "blunder";
  }

  return {
    ply: params.ply,
    move_number: params.moveNumber,
    color: params.color,
    san: params.moveSan,
    uci: params.moveUci,
    fen_before: params.fenBefore,
    fen_after: params.fenAfter,
    phase: params.ply <= 16 ? "opening" : params.ply <= 56 ? "middlegame" : "endgame",
    classification,
    accuracy: moveAccuracyFromWinLoss(effectiveWinLoss),
    cp_loss: effectiveCpLoss,
    win_loss: Math.round(effectiveWinLoss * 100) / 100,
    win_prob_before: Math.round(winMoverBefore * 100) / 100,
    win_prob_after: Math.round(winMoverAfter * 100) / 100,
    eval_before_cp: cpWhiteBefore,
    eval_after_cp: cpWhiteAfter,
    mate_before: params.mateBefore,
    mate_after: effectiveMateAfter,
    best_move_uci: isCheckmateAfter ? params.moveUci : params.bestMoveUciBefore,
    best_move_san: isCheckmateAfter ? params.moveSan : params.bestMoveSanBefore,
    pv_uci: params.bestMoveUciBefore ? [params.bestMoveUciBefore] : [],
    multipv: [],
  };
}
