import { Chess } from "chess.js";
import { MoveAnalysis, MoveClassification } from "../types/chess";
import { isSacrificeMove } from "./offlineReviewEngine";

// Phase detection matching offlineReviewEngine.ts v3.1
function determinePhase(fen: string, ply: number): "opening" | "middlegame" | "endgame" {
  const board = new Chess(fen);
  let npm = 0;
  let queens = 0;
  for (const row of board.board()) {
    for (const p of row) {
      if (p && p.type !== "k") {
        if (p.type !== "p") npm++;
        if (p.type === "q") queens++;
      }
    }
  }
  if (ply <= 16 && npm >= 4600 && queens >= 2) return "opening";
  if (npm <= 2600 || (queens === 0 && npm <= 3200)) return "endgame";
  return "middlegame";
}

// v3.1 constants
const WIN_PROB_K = 0.0025;
const CP_CLAMP = 3000;

export function scoreToCpWhite(evalCp: number | null | undefined, mate: number | null | undefined): number {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 10000 : -10000;
  }
  return evalCp ?? 0;
}

export function tryScoreToCpWhite(evalCp: number | null | undefined, mate: number | null | undefined): number | null {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 10000 : -10000;
  }
  if (evalCp === null || evalCp === undefined || isNaN(evalCp)) return null;
  return evalCp;
}

export function cpToWinProbWhite(cpWhite: number): number {
  const clamped = Math.max(-CP_CLAMP, Math.min(CP_CLAMP, cpWhite));
  return 100 / (1 + Math.exp(-WIN_PROB_K * clamped));
}

const LORENTZ_ALPHA = 0.033;
const LORENTZ_EXPONENT = 2.0;
const ACC_FLOOR = 1.0;
const ACC_CAP = 100.0;

export function moveAccuracyFromWinLoss(winLoss: number): number {
  // Lorentzian per-move accuracy: clamp(100 / (1 + alpha * winLoss^2), 1.0, 100.0)
  // Checkmate delivery = 100.0
  if (winLoss <= 0) return 100.0;
  const raw = 100 / (1 + LORENTZ_ALPHA * Math.pow(winLoss, LORENTZ_EXPONENT));
  return Math.round(Math.max(ACC_FLOOR, Math.min(ACC_CAP, raw)) * 100) / 100;
}

export function estimateGameRatingClient(
  accuracy: number,
  acpl: number,
  moveCount: number,
  opponentElo?: number | null,
  resultForSide?: "win" | "loss" | "draw" | null,
  mistakeRate = 0,
  blunderRate = 0
): number | null {
  const acc = Math.max(0.0, Math.min(100.0, accuracy));

  // Anchored Elo mode: when valid Elo exists, use anchored formula
  if (opponentElo && opponentElo >= 200 && opponentElo <= 3200) {
    const refElo = opponentElo;
    const expectedAcc = 66.40 + 0.00575 * refElo; // EXPECTED_ACC_INTERCEPT + EXPECTED_ACC_SLOPE * refElo
    const ratingDelta = 45.0 * (acc - expectedAcc);
    const perf = refElo + ratingDelta;
    // 0 result bonus, clamped [100, 3400], rounded to nearest 10
    const rating = Math.round(perf / 10.0) * 10;
    return Math.max(100, Math.min(3400, rating));
  }

  // Return null when unrated (no rough-estimate fallback unless explicitly flagged)
  return null;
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
  acc = Math.round(acc * 100) / 100;

  return {
    ply: params.ply,
    move_number: params.moveNumber,
    color: params.color,
    san: params.moveSan,
    uci: params.moveUci,
    fen_before: params.fenBefore,
    fen_after: params.fenAfter,
    phase: determinePhase(params.fenBefore, params.ply),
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
