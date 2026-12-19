export type PieceKey = "p" | "n" | "b" | "r" | "q";

export const PIECE_VALUES: Record<PieceKey, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
};

export const STARTING_PIECE_COUNTS: Record<PieceKey, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
};

/** Display order from highest to lowest value (standard Chess.com order). */
export const PIECE_DISPLAY_ORDER: PieceKey[] = ["q", "r", "b", "n", "p"];

export interface MaterialCounts {
  p: number;
  n: number;
  b: number;
  r: number;
  q: number;
}

export interface MaterialSnapshot {
  whiteCounts: MaterialCounts;
  blackCounts: MaterialCounts;
  /** Pieces captured BY White (missing Black pieces). */
  capturedByWhite: MaterialCounts;
  /** Pieces captured BY Black (missing White pieces). */
  capturedByBlack: MaterialCounts;
  whiteMaterial: number;
  blackMaterial: number;
  /** whiteMaterial - blackMaterial */
  diff: number;
  /** Net advantage for White (>0 only when White is ahead). */
  whiteAdvantage: number;
  /** Net advantage for Black (>0 only when Black is ahead). */
  blackAdvantage: number;
}

function emptyCounts(): MaterialCounts {
  return { p: 0, n: 0, b: 0, r: 0, q: 0 };
}

function sumMaterial(counts: MaterialCounts): number {
  return (
    counts.p * PIECE_VALUES.p +
    counts.n * PIECE_VALUES.n +
    counts.b * PIECE_VALUES.b +
    counts.r * PIECE_VALUES.r +
    counts.q * PIECE_VALUES.q
  );
}

/**
 * Compute live captured pieces and net material advantage directly from a FEN string.
 * Handles promotions accurately by comparing actual on-board piece totals for net advantage,
 * while clamping missing counts at >= 0 for display.
 */
export function computeMaterialFromFen(fen: string): MaterialSnapshot {
  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();

  const boardPart = (fen || "").split(" ")[0] || "";
  for (const ch of boardPart) {
    const lower = ch.toLowerCase();
    if (lower === "p" || lower === "n" || lower === "b" || lower === "r" || lower === "q") {
      if (ch === lower) blackCounts[lower] += 1;
      else whiteCounts[lower] += 1;
    }
  }

  const capturedByWhite = emptyCounts();
  const capturedByBlack = emptyCounts();
  for (const k of PIECE_DISPLAY_ORDER) {
    capturedByWhite[k] = Math.max(0, STARTING_PIECE_COUNTS[k] - blackCounts[k]);
    capturedByBlack[k] = Math.max(0, STARTING_PIECE_COUNTS[k] - whiteCounts[k]);
  }

  const whiteMaterial = sumMaterial(whiteCounts);
  const blackMaterial = sumMaterial(blackCounts);
  const diff = whiteMaterial - blackMaterial;

  return {
    whiteCounts,
    blackCounts,
    capturedByWhite,
    capturedByBlack,
    whiteMaterial,
    blackMaterial,
    diff,
    whiteAdvantage: diff > 0 ? diff : 0,
    blackAdvantage: diff < 0 ? -diff : 0,
  };
}

/**
 * Return which side's captured strip sits above vs below the board for a given orientation.
 */
export function getOrientationSides(orientation: "white" | "black"): {
  topSide: "white" | "black";
  bottomSide: "white" | "black";
} {
  return orientation === "black"
    ? { topSide: "white", bottomSide: "black" }
    : { topSide: "black", bottomSide: "white" };
}
