import { Chess } from "chess.js";
import { MoveAnalysis, MoveClassification } from "../types/chess";
import {
  computeStaticExchangeEval,
  cpToWinProbWhite as reviewCpToWinProbWhite,
  estimateGameRating,
  hasDirectTacticalThreat,
  isSacrificeMove,
  moveAccuracyFromWinLoss as reviewMoveAccuracyFromWinLoss,
  scoreToCpWhite as reviewScoreToCpWhite,
  tryScoreToCpWhite as reviewTryScoreToCpWhite,
} from "./offlineReviewEngine";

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

export const scoreToCpWhite = reviewScoreToCpWhite;
export const tryScoreToCpWhite = reviewTryScoreToCpWhite;
export const cpToWinProbWhite = reviewCpToWinProbWhite;

export const moveAccuracyFromWinLoss = reviewMoveAccuracyFromWinLoss;

export function estimateGameRatingClient(
  accuracy: number,
  acpl: number,
  moveCount: number,
  opponentElo?: number | null,
  resultForSide?: "win" | "loss" | "draw" | null,
  mistakeRate = 0,
  blunderRate = 0,
  playerElo?: number | null,
  userSettingsRating?: number | null
): number | null {
  return estimateGameRating(
    accuracy,
    acpl,
    moveCount,
    opponentElo,
    resultForSide,
    mistakeRate,
    blunderRate,
    playerElo,
    userSettingsRating
  );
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
  const allowsForcedMate =
    effectiveMateAfter !== null &&
    effectiveMateAfter !== undefined &&
    ((params.color === "white" && effectiveMateAfter < 0) || (params.color === "black" && effectiveMateAfter > 0));
  const isTrickyPlayed =
    !isBest &&
    effectiveWinLoss > 2.0 &&
    effectiveWinLoss <= 10.0 &&
    (isSacrificeMove(params.fenBefore, params.moveUci) || hasDirectTacticalThreat(params.fenBefore, params.moveUci)) &&
    !(
      params.bestMoveUciBefore &&
      (isSacrificeMove(params.fenBefore, params.bestMoveUciBefore) ||
        hasDirectTacticalThreat(params.fenBefore, params.bestMoveUciBefore))
    );

  if (isCheckmateAfter) {
    classification = "best";
  } else if (params.inBook && winLoss <= 30.0) {
    classification = "book";
  } else if (
    (isBest || effectiveWinLoss <= 2.0) &&
    winMoverBefore < 90.0 &&
    winMoverAfter >= 45.0 &&
    isSacrificeMove(params.fenBefore, params.moveUci)
  ) {
    classification = "brilliant";
  } else if (
    ((isBest || effectiveWinLoss <= 2.0) && winMoverBefore < 30.0 && winMoverAfter >= 40.0) ||
    ((isBest || effectiveWinLoss <= 2.0) && winMoverBefore >= 40.0 && winMoverBefore <= 60.0 && winMoverAfter > 70.0) ||
    ((isBest || effectiveWinLoss <= 10.0) && secondGap >= 15.0)
  ) {
    classification = "great";
  } else if (isBest || effectiveWinLoss <= 0.0) {
    classification = "best";
  } else if (
    (isForcedMateBefore && !isForcedMateAfter) ||
    (prevOppWasErr && winMoverBefore >= 70.0 && effectiveWinLoss >= 10.0)
  ) {
    classification = "missed_win";
  } else if (effectiveWinLoss <= 2.0) {
    classification = "excellent";
  } else if (isTrickyPlayed) {
    classification = "tricky";
  } else if (effectiveWinLoss <= 5.0) {
    classification = "good";
  } else if (effectiveWinLoss <= 10.0) {
    classification = "inaccuracy";
  } else if (effectiveWinLoss <= 20.0) {
    classification = "mistake";
  } else {
    classification =
      allowsForcedMate || computeStaticExchangeEval(params.fenBefore, params.moveUci) <= -100
        ? "blunder"
        : "mistake";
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
