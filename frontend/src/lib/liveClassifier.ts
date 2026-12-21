import { Chess } from "chess.js";
import { MoveAnalysis, MoveClassification } from "../types/chess";
import { isSacrificeMove } from "./offlineReviewEngine";

export function scoreToCpWhite(evalCp: number | null | undefined, mate: number | null | undefined): number {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 10000 : -10000;
  }
  return evalCp ?? 0;
}

export function cpToWinProbWhite(cpWhite: number): number {
  const clamped = Math.max(-3000, Math.min(3000, cpWhite));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function moveAccuracyFromWinLoss(winLoss: number): number {
  if (winLoss <= 0) return 100;
  const acc = 103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669 + 1.0;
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
  const acplScore = 2500 - 540 * Math.log1p(Math.max(0, acpl) / 3.5);
  let perf = 0.62 * accScore + 0.38 * acplScore;

  const smoothedBlunderRate =
    moveCount > 0 && moveCount < 15 ? blunderRate * (moveCount / 15.0) : blunderRate;
  perf -= Math.min(700, smoothedBlunderRate * 1400 + mistakeRate * 380);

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
  inBook?: boolean;
  prevOpponentClassification?: MoveClassification | null;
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

  const isForcedMateBefore =
    params.mateBefore !== null &&
    params.mateBefore !== undefined &&
    ((params.color === "white" && params.mateBefore > 0) || (params.color === "black" && params.mateBefore < 0));
  const isForcedMateAfter =
    effectiveMateAfter !== null &&
    effectiveMateAfter !== undefined &&
    ((params.color === "white" && effectiveMateAfter > 0) || (params.color === "black" && effectiveMateAfter < 0));
  const prevOppWasErr =
    params.prevOpponentClassification === "inaccuracy" ||
    params.prevOpponentClassification === "mistake" ||
    params.prevOpponentClassification === "blunder";

  let classification: MoveClassification;
  if (isCheckmateAfter) {
    classification = "best";
  } else if (params.inBook && winLoss <= 30.0) {
    classification = "book";
  } else if (
    (isBest || effectiveWinLoss <= 1.0) &&
    winMoverBefore < 92.0 &&
    winMoverAfter >= 55.0 &&
    isSacrificeMove(params.fenBefore, params.moveUci)
  ) {
    classification = "brilliant";
  } else if ((isBest || effectiveWinLoss <= 1.5) && winMoverBefore <= 85 && secondGap >= 8.0) {
    classification = "great";
  } else if (isBest || effectiveWinLoss <= 1.0) {
    classification = "best";
  } else if (
    (isForcedMateBefore && !isForcedMateAfter) ||
    (prevOppWasErr && winMoverBefore >= 60.0 && effectiveWinLoss >= 15.0) ||
    (winMoverBefore >= 68.0 && effectiveWinLoss >= 15.0 && winMoverAfter >= 40.0)
  ) {
    classification = "missed_win";
  } else if (effectiveWinLoss <= 2.5) {
    classification = "excellent";
  } else if (effectiveWinLoss <= 5.5) {
    classification = "good";
  } else if (effectiveWinLoss <= 10.5) {
    classification = "inaccuracy";
  } else if (effectiveWinLoss <= 20.0) {
    classification = "mistake";
  } else {
    classification = "blunder";
  }

  let acc = moveAccuracyFromWinLoss(effectiveWinLoss);
  if (winMoverBefore <= 25.0 && winLoss < 8.0 && effectiveCpLoss >= 80) {
    acc = Math.max(0, acc - Math.min(55, (effectiveCpLoss - 50) * 0.14));
  }
  acc = Math.round(acc * 10) / 10;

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
    accuracy: acc,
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
