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
  const acc = 103.1668 * Math.exp(-0.04354 * Math.max(0, winLoss)) - 3.1669;
  return Math.round(Math.max(0, Math.min(100, acc)) * 10) / 10;
}

export function estimateGameRatingClient(
  accuracy: number,
  acpl: number,
  moveCount: number,
  opponentElo?: number | null,
  resultForSide?: "win" | "loss" | "draw" | null
): number {
  const accScore = 450 + (Math.max(0, Math.min(100, accuracy)) / 100) * 2150;
  const acplScore = 2680 - 280 * Math.log1p(Math.max(0, acpl));
  let perf = 0.55 * accScore + 0.45 * acplScore;

  if (opponentElo && opponentElo >= 400 && opponentElo <= 3200) {
    const bonus = resultForSide === "win" ? 90 : resultForSide === "loss" ? -70 : 10;
    perf = 0.72 * perf + 0.28 * (opponentElo + bonus);
  }

  if (moveCount < 15) {
    const weight = Math.max(0.25, moveCount / 15);
    const baseline = opponentElo && opponentElo >= 400 && opponentElo <= 3200 ? opponentElo : 1450;
    perf = weight * perf + (1 - weight) * baseline;
  }

  return Math.max(400, Math.min(3000, Math.round(perf / 10) * 10));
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
  const cpWhiteBefore = scoreToCpWhite(params.evalBeforeCp, params.mateBefore);
  const cpWhiteAfter = scoreToCpWhite(params.evalAfterCp, params.mateAfter);

  const winWhiteBefore = cpToWinProbWhite(cpWhiteBefore);
  const winWhiteAfter = cpToWinProbWhite(cpWhiteAfter);

  const winMoverBefore = params.color === "white" ? winWhiteBefore : 100 - winWhiteBefore;
  const winMoverAfter = params.color === "white" ? winWhiteAfter : 100 - winWhiteAfter;
  const winLoss = Math.max(0, winMoverBefore - winMoverAfter);

  const cpLoss = Math.min(1000, Math.max(0, cpWhiteBefore * sign - cpWhiteAfter * sign));
  const isBest = Boolean(params.bestMoveUciBefore && params.moveUci === params.bestMoveUciBefore);
  const secondGap = params.secondLineWinGap ?? 0;

  let classification: MoveClassification;
  if ((isBest || winLoss <= 1.2) && winMoverBefore <= 85 && secondGap >= 8.0) {
    classification = "great";
  } else if (isBest || winLoss <= 0.6) {
    classification = "best";
  } else if (winLoss <= 2.2) {
    classification = "excellent";
  } else if (winLoss <= 5.0) {
    classification = "good";
  } else if (winMoverBefore >= 75 && winMoverAfter < 60 && winLoss >= 12.0) {
    classification = "missed_win";
  } else if (winLoss <= 10.0) {
    classification = "inaccuracy";
  } else if (winLoss <= 20.0) {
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
    accuracy: moveAccuracyFromWinLoss(winLoss),
    cp_loss: cpLoss,
    win_loss: Math.round(winLoss * 100) / 100,
    win_prob_before: Math.round(winMoverBefore * 100) / 100,
    win_prob_after: Math.round(winMoverAfter * 100) / 100,
    eval_before_cp: cpWhiteBefore,
    eval_after_cp: cpWhiteAfter,
    mate_before: params.mateBefore,
    mate_after: params.mateAfter,
    best_move_uci: params.bestMoveUciBefore,
    best_move_san: params.bestMoveSanBefore,
    pv_uci: params.bestMoveUciBefore ? [params.bestMoveUciBefore] : [],
    multipv: [],
  };
}
