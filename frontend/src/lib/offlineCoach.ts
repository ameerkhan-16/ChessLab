import { Chess, Square } from "chess.js";
import { MoveAnalysis, MoveClassification, OfflineCoachExplanation } from "../types/chess";

const PIECE_NAMES: Record<string, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const CENTER_SQUARES = new Set(["d4", "e4", "d5", "e5"]);

const BOOK_NOTES: Record<string, string> = {
  "1:e4": "claims central space immediately and opens diagonals for the queen and light-squared bishop",
  "1:d4": "establishes strong central control and prepares smooth queenside development",
  "1:c4": "opens with the English Opening, contesting d5 from the flank",
  "1:Nf3": "develops a knight flexibly toward the center without committing central pawns",
  "2:e5": "matches White in the center and fights for e4/d4",
  "2:c5": "fights asymmetrically for d4 in the Sicilian Defense with rich counterattacking potential",
  "2:e6": "prepares a solid ...d5 counter-strike in the French Defense",
  "2:c6": "supports ...d5 while keeping the light-squared bishop free (Caro-Kann)",
  "2:d5": "immediately challenges White's center and opens piece lines",
  "2:Nf6": "develops rapidly while restraining central pawn advances",
  "3:Nf3": "develops the knight with tempo, attacking e5 and preparing to castle",
  "3:c4": "launches the Queen's Gambit to undermine Black's central pawn on d5",
  "4:Nc6": "defends e5 while developing a knight toward the center",
  "5:Bb5": "launches the Ruy Lopez, pressuring the c6-defender of e5",
  "5:Bc4": "targets the vulnerable f7-square in the Italian Game",
};

function getMaterialDiff(chess: Chess, perspective: "w" | "b"): number {
  let diff = 0;
  const b = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p) continue;
      const v = PIECE_VALUES[p.type] || 0;
      diff += p.color === perspective ? v : -v;
    }
  }
  return diff;
}

function analyzeBoardMove(chessBefore: Chess, moveObj: ReturnType<Chess["move"]>): {
  tags: string[];
  reasons: string[];
  undefendedLanding: boolean;
} {
  const tags: string[] = [];
  const reasons: string[] = [];
  const mover = moveObj.color;
  const opp = mover === "w" ? "b" : "w";
  const pieceName = PIECE_NAMES[moveObj.piece] || "piece";
  const dest = moveObj.to;
  const wasInCheck = chessBefore.inCheck();
  const wasAttackedBefore = chessBefore.isAttacked(moveObj.from, opp);
  const matBefore = getMaterialDiff(chessBefore, mover);

  const chessAfter = new Chess(chessBefore.fen());
  chessAfter.move(moveObj.san);

  if (chessAfter.isCheckmate()) {
    tags.push("checkmate");
    reasons.push(`Delivers checkmate on ${dest}, leaving the enemy king with no escape!`);
    return { tags, reasons, undefendedLanding: false };
  }
  if (chessAfter.inCheck()) {
    tags.push("check");
    reasons.push(`Gives check on ${dest}, forcing an immediate defensive response.`);
  }

  if (moveObj.flags.includes("k") || moveObj.flags.includes("q")) {
    tags.push("castling");
    reasons.push(
      `Castles ${moveObj.flags.includes("k") ? "kingside" : "queenside"} to safeguard the king behind a pawn shield and bring the rook into play.`
    );
  }

  if (moveObj.promotion) {
    tags.push("promotion");
    reasons.push(`Promotes the pawn to a ${PIECE_NAMES[moveObj.promotion] || "queen"} on ${dest}!`);
  }

  if (moveObj.captured) {
    tags.push("capture");
    const capName = PIECE_NAMES[moveObj.captured] || "pawn";
    const capVal = PIECE_VALUES[moveObj.captured] || 1;
    const myVal = PIECE_VALUES[moveObj.piece] || 1;
    const defended = chessAfter.isAttacked(dest, opp);
    if (!defended) {
      reasons.push(`Wins the undefended ${capName} on ${dest}.`);
    } else if (capVal > myVal) {
      reasons.push(`Captures the higher-value ${capName} on ${dest} to gain material.`);
    } else if (matBefore >= 2 && capVal >= 3) {
      reasons.push(`Trades ${capName}s on ${dest} to simplify into a winning advantage.`);
    } else {
      reasons.push(`Captures the ${capName} on ${dest} to relieve central tension.`);
    }
  }

  // Detect attacked enemy pieces / forks / undefended targets
  const boardAfter = chessAfter.board();
  const movedVal = PIECE_VALUES[moveObj.piece] || 0;
  const targets: string[] = [];
  const undefendedTargets: string[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = `${"abcdefgh"[c]}${8 - r}` as Square;
      const p = boardAfter[r][c];
      if (!p || p.color !== opp) continue;
      if (chessAfter.isAttacked(sq, mover)) {
        const isHigh = p.type === "k" || PIECE_VALUES[p.type] > movedVal;
        const isUndef = !chessAfter.isAttacked(sq, opp);
        const label = `${PIECE_NAMES[p.type]} on ${sq}`;
        if (isHigh || (isUndef && p.type !== "p")) targets.push(label);
        if (isUndef && p.type !== "k") undefendedTargets.push(label);
      }
    }
  }

  if (targets.length >= 2) {
    tags.push("fork");
    reasons.push(`Applies simultaneous pressure on the ${targets[0]} and the ${targets[1]}.`);
  } else if (undefendedTargets.length > 0 && !tags.includes("capture")) {
    tags.push("threat");
    reasons.push(`Targets the undefended ${undefendedTargets[0]}.`);
  }

  if (wasInCheck) {
    tags.push("defense");
    reasons.push("Resolves the check cleanly.");
  } else if (wasAttackedBefore && !chessAfter.isAttacked(dest, opp)) {
    tags.push("defense");
    reasons.push(`Rescues the threatened ${pieceName} from ${moveObj.from} to a safe square on ${dest}.`);
  }

  if (moveObj.piece === "p") {
    if (CENTER_SQUARES.has(dest) && !tags.includes("capture")) {
      tags.push("center");
      reasons.push(`Claims central territory on ${dest} and opens diagonals for your bishops.`);
    } else if (["g3", "b3", "g6", "b6"].includes(dest)) {
      tags.push("fianchetto");
      reasons.push("Prepares a bishop fianchetto to control the long diagonal.");
    } else if (["h3", "h6"].includes(dest)) {
      tags.push("prophylaxis");
      reasons.push("Creates king luft against back-rank threats and prevents enemy bishop pins.");
    }
  } else if (
    (moveObj.piece === "n" || moveObj.piece === "b") &&
    (moveObj.from.endsWith("1") || moveObj.from.endsWith("8"))
  ) {
    tags.push("development");
    const ctrlCenter: string[] = [];
    for (const csq of CENTER_SQUARES) {
      if (chessAfter.isAttacked(csq as Square, mover) && !chessBefore.isAttacked(csq as Square, mover)) {
        ctrlCenter.push(csq);
      }
    }
    if (ctrlCenter.length > 0) {
      reasons.push(
        `Develops the ${pieceName} actively to ${dest}, adding control over ${ctrlCenter.join(", ")}.`
      );
    } else {
      reasons.push(`Brings the ${pieceName} into active play on ${dest}.`);
    }
  } else if (moveObj.piece === "r") {
    const fileCh = dest[0];
    let hasFriendlyPawn = false;
    let hasEnemyPawn = false;
    for (let r = 0; r < 8; r++) {
      const p = boardAfter[r]["abcdefgh".indexOf(fileCh)];
      if (p && p.type === "p") {
        if (p.color === mover) hasFriendlyPawn = true;
        else hasEnemyPawn = true;
      }
    }
    if ((mover === "w" && dest.endsWith("7")) || (mover === "b" && dest.endsWith("2"))) {
      tags.push("seventh_rank");
      reasons.push(`Invades the 7th/2nd rank on ${dest} to pressure pawns and restrict the enemy king.`);
    } else if (!hasFriendlyPawn && !hasEnemyPawn) {
      tags.push("open_file");
      reasons.push(`Seizes the open ${fileCh}-file with the rook on ${dest}.`);
    } else if (!hasFriendlyPawn) {
      tags.push("semi_open_file");
      reasons.push(`Pressures the semi-open ${fileCh}-file from ${dest}.`);
    }
  }

  const undefendedLanding =
    moveObj.piece !== "k" &&
    chessAfter.isAttacked(dest, opp) &&
    !chessAfter.isAttacked(dest, mover);

  if (reasons.length === 0) {
    reasons.push(`Improves the ${pieceName}'s coordination on ${dest}.`);
  }

  return { tags, reasons, undefendedLanding };
}

export function explainMoveLocally(params: {
  fenBefore: string;
  moveUci?: string | null;
  moveSan?: string | null;
  ply?: number;
  moveAnalysis?: MoveAnalysis | null;
  openingName?: string | null;
  bestMoveUci?: string | null;
}): OfflineCoachExplanation {
  const { fenBefore, moveUci, moveSan, ply, moveAnalysis, openingName, bestMoveUci } = params;

  if (!moveUci && !moveSan) {
    return {
      headline: "Starting Position",
      explanation:
        "Fight for the center with 1. e4, 1. d4, 1. c4, or 1. Nf3, develop minor pieces toward central squares, and castle early.",
      tags: ["opening"],
      opening_name: openingName || null,
    };
  }

  let chessBefore: Chess;
  try {
    chessBefore = new Chess(fenBefore);
  } catch {
    return {
      headline: moveSan || "Move",
      explanation: "Navigate through moves to see instant offline coaching insights.",
      tags: [],
    };
  }

  let moveObj: ReturnType<Chess["move"]> | null = null;
  try {
    const probe = new Chess(fenBefore);
    if (moveUci && moveUci.length >= 4) {
      moveObj = probe.move({
        from: moveUci.slice(0, 2) as Square,
        to: moveUci.slice(2, 4) as Square,
        promotion: moveUci.length > 4 ? moveUci[4] : undefined,
      });
    } else if (moveSan) {
      moveObj = probe.move(moveSan);
    }
  } catch {
    moveObj = null;
  }

  if (!moveObj) {
    return {
      headline: moveSan || "Move",
      explanation: "Inspecting board position.",
      tags: [],
    };
  }

  const san = moveObj.san;
  const { tags, reasons, undefendedLanding } = analyzeBoardMove(chessBefore, moveObj);

  if (ply && BOOK_NOTES[`${ply}:${san}`]) {
    const idea = BOOK_NOTES[`${ply}:${san}`];
    reasons.unshift(
      openingName ? `In the ${openingName}, ${san} ${idea}.` : `${san} ${idea}.`
    );
  } else if (openingName && (moveAnalysis?.classification === "book" || (ply !== undefined && ply <= 12))) {
    reasons.unshift(`Follows theory in the ${openingName}.`);
  }

  const cls: MoveClassification | undefined = moveAnalysis?.classification;
  let bestSan = moveAnalysis?.best_move_san || null;
  let bestMoveObj: ReturnType<Chess["move"]> | null = null;
  const candidateBestUci = moveAnalysis?.best_move_uci || bestMoveUci || null;
  if (candidateBestUci && candidateBestUci.length >= 4) {
    try {
      const p2 = new Chess(fenBefore);
      bestMoveObj = p2.move({
        from: candidateBestUci.slice(0, 2) as Square,
        to: candidateBestUci.slice(2, 4) as Square,
        promotion: candidateBestUci.length > 4 ? candidateBestUci[4] : undefined,
      });
      if (bestMoveObj && !bestSan) bestSan = bestMoveObj.san;
    } catch {
      bestMoveObj = null;
    }
  } else if (bestSan) {
    try {
      const p2 = new Chess(fenBefore);
      bestMoveObj = p2.move(bestSan);
    } catch {
      bestMoveObj = null;
    }
  }

  if (undefendedLanding && (cls === "blunder" || cls === "mistake" || cls === "inaccuracy")) {
    reasons.push(
      `Careful: the ${PIECE_NAMES[moveObj.piece] || "piece"} on ${moveObj.to} is left undefended and can be captured.`
    );
  }

  const clsTitleMap: Record<MoveClassification, string> = {
    brilliant: `${san} is Brilliant!!`,
    great: `${san} is a Great Move!`,
    best: `${san} is the Best Move`,
    excellent: `${san} is Excellent`,
    good: `${san} is Good`,
    book: `${san} is a Book Move`,
    inaccuracy: `${san} is an Inaccuracy`,
    mistake: `${san} is a Mistake`,
    blunder: `${san} is a Blunder`,
    missed_win: `${san} Missed a Win`,
    missed_opportunity: `${san} Missed an Opportunity`,
  };

  const headline = cls ? clsTitleMap[cls] : san;

  if (cls === "brilliant") {
    reasons.push("A bold tactical sacrifice that seizes a decisive initiative.");
  } else if (cls === "great") {
    reasons.push("Found the only critical move to preserve the advantage.");
  } else if (
    cls === "inaccuracy" ||
    cls === "mistake" ||
    cls === "blunder" ||
    cls === "missed_win" ||
    cls === "missed_opportunity"
  ) {
    if (bestSan && bestSan !== san && bestMoveObj) {
      const bestInfo = analyzeBoardMove(chessBefore, bestMoveObj);
      const bestWhy = (bestInfo.reasons[0] || "maintained a stronger position").replace(/\.$/, "");
      reasons.push(
        `${bestSan} was better — it ${bestWhy.charAt(0).toLowerCase() + bestWhy.slice(1)}.`
      );
    } else if (bestSan && bestSan !== san) {
      reasons.push(`${bestSan} was stronger here.`);
    }
  }

  return {
    headline,
    explanation: reasons.join(" "),
    tags,
    opening_name: openingName || null,
    best_move_san: bestSan,
  };
}
