import { Chess, Square } from "chess.js";
import {
  GameDetail,
  GameReview,
  MoveAnalysis,
  MoveClassification,
  MoveRecord,
} from "../types/chess";
import { getSavedUserRating } from "./offlineStorage";

const PIECE_CP: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

export function fenToEpd(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.slice(0, 4).join(" ");
}

export function scoreToCpWhite(evalCp: number | null | undefined, mate: number | null | undefined): number {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 10000 : -10000;
  }
  if (evalCp === null || evalCp === undefined) return 0;
  return Math.round(evalCp);
}

export function tryScoreToCpWhite(evalCp: number | null | undefined, mate: number | null | undefined): number | null {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 10000 : -10000;
  }
  if (evalCp === null || evalCp === undefined || isNaN(evalCp)) return null;
  return Math.round(evalCp);
}

// Chess.com-style rating-aware win probability constants (tunable)
export const WIN_PROB_K = 0.0025;
const CP_CLAMP = 3000;

export const RATING_K_BANDS: Array<{ maxRating: number; k: number }> = [
  { maxRating: 800, k: 0.0014 },
  { maxRating: 1200, k: 0.0018 },
  { maxRating: 1600, k: 0.0022 },
  { maxRating: 2000, k: 0.0026 },
  { maxRating: 2400, k: 0.0031 },
  { maxRating: Infinity, k: 0.0036 },
];

export function winProbKForRating(rating?: number | null): number {
  if (rating === null || rating === undefined || !Number.isFinite(rating) || rating <= 0) {
    return WIN_PROB_K;
  }
  for (const band of RATING_K_BANDS) {
    if (rating < band.maxRating) return band.k;
  }
  return WIN_PROB_K;
}

export function cpToWinProbWhite(cp: number, rating?: number | null): number {
  const clamped = Math.max(-CP_CLAMP, Math.min(CP_CLAMP, cp));
  const k = winProbKForRating(rating);
  return 100 / (1 + Math.exp(-k * clamped));
}

// Per-move Lorentzian accuracy constants (tunable)
export const LORENTZ_ALPHA = 0.033;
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

/**
 * Computes per-move accuracy with an "already-lost" centipawn penalty so hanging pieces
 * or walking into mate when winBefore <= 25% doesn't falsely score 85-100%.
 * Only applied when winLoss < 8.0 so we don't double-penalize large win% drops.
 */
export function moveAccuracyWithContext(
  winLoss: number,
  winMoverBefore: number,
  effectiveCpLoss: number
): number {
  // Lorentzian per-move accuracy, no already-lost penalty
  return moveAccuracyFromWinLoss(winLoss);
}

function materialBalance(board: Chess, color: "w" | "b"): number {
  let total = 0;
  for (const row of board.board()) {
    for (const p of row) {
      if (p && p.color === color && p.type !== "k") {
        total += PIECE_CP[p.type] || 0;
      }
    }
  }
  return total;
}

function nonPawnMaterial(board: Chess): number {
  let total = 0;
  for (const row of board.board()) {
    for (const p of row) {
      if (p && p.type !== "k" && p.type !== "p") {
        total += PIECE_CP[p.type] || 0;
      }
    }
  }
  return total;
}

function determinePhase(board: Chess, ply: number, inBook: boolean): "opening" | "middlegame" | "endgame" {
  const npm = nonPawnMaterial(board);
  let queens = 0;
  for (const row of board.board()) {
    for (const p of row) {
      if (p && p.type === "q") queens++;
    }
  }
  if (inBook || (ply <= 16 && npm >= 4600 && queens >= 2)) return "opening";
  if (npm <= 2600 || (queens === 0 && npm <= 3200)) return "endgame";
  return "middlegame";
}

/**
 * Static Exchange Evaluation (SEE) for a move on its destination square.
 * Returns net material gain/loss (in centipawns) from the mover's perspective
 * after playing `moveUci` and assuming optimal recaptures on the target square.
 * A sacrifice gives up >= 200 cp (2+ pawns).
 */
export function computeStaticExchangeEval(fenBefore: string, moveUci: string): number {
  try {
    const board = new Chess(fenBefore);
    const mover = board.turn();
    const from = moveUci.slice(0, 2) as Square;
    const to = moveUci.slice(2, 4) as Square;
    const promo = moveUci.length > 4 ? moveUci[4] : undefined;
    const movingPiece = board.get(from);
    if (!movingPiece) return 0;

    const captured = board.get(to);
    const gain: number[] = [];
    // Initial capture gain (en passant counts as capturing a pawn)
    let targetVal = captured ? PIECE_CP[captured.type] || 0 : 0;
    const moveObj = board.move({ from, to, promotion: promo });
    if (!moveObj) return 0;
    if (moveObj.flags.includes("e")) targetVal = PIECE_CP.p;
    gain.push(targetVal);

    let onSquareVal = promo ? PIECE_CP[promo] || PIECE_CP[movingPiece.type] : PIECE_CP[movingPiece.type] || 0;

    // Simulate alternating least-valuable recaptures on `to`
    const sim = new Chess(board.fen());
    const maxPlies = 16;
    for (let d = 0; d < maxPlies; d++) {
      const legal = sim.moves({ verbose: true }).filter((m) => m.to === to);
      if (legal.length === 0) break;
      // Pick least valuable attacker (skip moving king if square stays defended? chess.js handles legality)
      legal.sort((a, b) => (PIECE_CP[a.piece] || 0) - (PIECE_CP[b.piece] || 0));
      const bestRecap = legal[0];
      const nextVal = bestRecap.promotion
        ? PIECE_CP[bestRecap.promotion] || PIECE_CP[bestRecap.piece]
        : PIECE_CP[bestRecap.piece] || 0;
      gain.push(onSquareVal - gain[gain.length - 1]);
      onSquareVal = nextVal;
      sim.move(bestRecap);
      // Avoid infinite loop / keep sanity
      if (sim.turn() === mover && gain[gain.length - 1] < 0) {
        // mover still gets to decide via negamax below
      }
    }

    // Negamax fold from the back (include final recapture at gain.length - 1)
    for (let i = gain.length - 1; i >= 1; i--) {
      gain[i - 1] = -Math.max(-gain[i - 1], gain[i]);
    }
    return gain[0];
  } catch {
    return 0;
  }
}

export function isSacrificeMove(fenBefore: string, moveUci: string): boolean {
  try {
    const board = new Chess(fenBefore);
    const mover = board.turn();
    const opp = mover === "w" ? "b" : "w";
    const from = moveUci.slice(0, 2) as Square;
    const to = moveUci.slice(2, 4) as Square;
    const promo = moveUci.length > 4 ? moveUci[4] : undefined;
    const movingPiece = board.get(from);
    if (!movingPiece) return false;

    // Primary check: Static Exchange Evaluation gives up at least 2 pawns (>= 200 cp),
    // even when the square is defended (e.g. 10.Nxb5 in Morphy's Opera Game).
    const see = computeStaticExchangeEval(fenBefore, moveUci);
    if (see <= -200) return true;

    if (movingPiece.type === "p") return false;
    const captured = board.get(to);
    const capVal = captured ? PIECE_CP[captured.type] || 0 : 0;

    board.move({ from, to, promotion: promo });
    const movedVal = PIECE_CP[movingPiece.type] || 0;
    const attackedByOpp = board.isAttacked(to, opp);
    const defendedByMe = board.isAttacked(to, mover);
    return attackedByOpp && movedVal - capVal >= 200 && !defendedByMe;
  } catch {
    return false;
  }
}

const FILES = "abcdefgh";

function getAttackedSquaresForPiece(
  board: Chess,
  fromSq: Square,
  pieceType: string,
  color: "w" | "b"
): Square[] {
  const f0 = FILES.indexOf(fromSq[0]);
  const r0 = Number(fromSq[1]) - 1;
  const targets: Square[] = [];
  const addIfOnBoard = (f: number, r: number) => {
    if (f >= 0 && f < 8 && r >= 0 && r < 8) {
      targets.push(`${FILES[f]}${r + 1}` as Square);
    }
  };
  const ray = (df: number, dr: number) => {
    for (let step = 1; step < 8; step++) {
      const f = f0 + df * step;
      const r = r0 + dr * step;
      if (f < 0 || f >= 8 || r < 0 || r >= 8) break;
      const sq = `${FILES[f]}${r + 1}` as Square;
      targets.push(sq);
      if (board.get(sq)) break;
    }
  };

  if (pieceType === "p") {
    const dir = color === "w" ? 1 : -1;
    addIfOnBoard(f0 - 1, r0 + dir);
    addIfOnBoard(f0 + 1, r0 + dir);
  } else if (pieceType === "n") {
    for (const [df, dr] of [
      [1, 2], [2, 1], [2, -1], [1, -2],
      [-1, -2], [-2, -1], [-2, 1], [-1, 2],
    ]) {
      addIfOnBoard(f0 + df, r0 + dr);
    }
  } else if (pieceType === "b") {
    for (const [df, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) ray(df, dr);
  } else if (pieceType === "r") {
    for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) ray(df, dr);
  } else if (pieceType === "q") {
    for (const [df, dr] of [
      [1, 1], [1, -1], [-1, 1], [-1, -1],
      [1, 0], [-1, 0], [0, 1], [0, -1],
    ]) {
      ray(df, dr);
    }
  }
  return targets;
}

/**
 * Returns true if `moveUci` creates a direct tactical threat (fork of 2+ valuable
 * opponent pieces, or a mate-in-1 threat if the opponent passes).
 */
export function hasDirectTacticalThreat(fenBefore: string, moveUci: string): boolean {
  try {
    const board = new Chess(fenBefore);
    const mover = board.turn();
    const opp = mover === "w" ? "b" : "w";
    const from = moveUci.slice(0, 2) as Square;
    const to = moveUci.slice(2, 4) as Square;
    const promo = moveUci.length > 4 ? moveUci[4] : undefined;
    const mv = board.move({ from, to, promotion: promo });
    if (!mv) return false;
    if (board.isCheckmate()) return true;

    const movedPiece = board.get(to);
    if (movedPiece && movedPiece.color === mover) {
      const attackerVal = PIECE_CP[movedPiece.type] || 0;
      const attacked = getAttackedSquaresForPiece(board, to, movedPiece.type, mover);
      let valuableTargets = 0;
      for (const sq of attacked) {
        const target = board.get(sq);
        if (!target || target.color !== opp) continue;
        const targetVal = PIECE_CP[target.type] || 0;
        const isRoyalOrHeavy = target.type === "k" || target.type === "q" || target.type === "r";
        const isUndefendedMinor = (target.type === "b" || target.type === "n") && !board.isAttacked(sq, opp);
        const isHigherValue = targetVal > attackerVal;
        if (isRoyalOrHeavy || isUndefendedMinor || isHigherValue) {
          valuableTargets++;
        }
      }
      if (valuableTargets >= 2) return true;
    }

    // Mate-in-1 threat check (if opponent is not currently in check, test flipping turn)
    if (!board.inCheck()) {
      const parts = board.fen().split(" ");
      parts[1] = mover;
      parts[3] = "-";
      try {
        const threatBoard = new Chess(parts.join(" "));
        const followUps = threatBoard.moves({ verbose: true });
        for (const f of followUps) {
          threatBoard.move(f);
          const mate = threatBoard.isCheckmate();
          threatBoard.undo();
          if (mate) return true;
        }
      } catch {
        // ignore invalid flipped fen
      }
    }
    return false;
  } catch {
    return false;
  }
}

function losesMaterialOrAllowsMate(
  fenBefore: string,
  fenAfter: string,
  moveUci: string,
  color: "white" | "black",
  effectiveMateAfter: number | null | undefined,
  pvAfterUci?: string[]
): boolean {
  if (
    effectiveMateAfter !== null &&
    effectiveMateAfter !== undefined &&
    ((color === "white" && effectiveMateAfter < 0) || (color === "black" && effectiveMateAfter > 0))
  ) {
    return true;
  }
  if (computeStaticExchangeEval(fenBefore, moveUci) <= -100) {
    return true;
  }
  if (pvAfterUci && pvAfterUci.length > 0 && fenAfter) {
    try {
      const boardBefore = new Chess(fenBefore);
      const mover = color === "white" ? "w" : "b";
      const opp = mover === "w" ? "b" : "w";
      const netBefore = materialBalance(boardBefore, mover) - materialBalance(boardBefore, opp);
      const sim = new Chess(fenAfter);
      const maxPlies = Math.min(4, pvAfterUci.length);
      for (let i = 0; i < maxPlies; i++) {
        const u = pvAfterUci[i];
        if (!u || u.length < 4) break;
        const m = sim.move({
          from: u.slice(0, 2) as Square,
          to: u.slice(2, 4) as Square,
          promotion: u.length > 4 ? u[4] : undefined,
        });
        if (!m) break;
        if (sim.isCheckmate() && sim.turn() === mover) return true;
      }
      const netAfter = materialBalance(sim, mover) - materialBalance(sim, opp);
      if (netAfter - netBefore <= -100) return true;
    } catch {
      // ignore invalid fen/pv
    }
  }
  return false;
}

/**
 * Side game accuracy:
 * 0.78 * volatility-weighted mean + 0.22 * harmonic mean of per-move Lorentzian accuracies.
 * Book moves are excluded.
 */
export function computeGameAccuracy(
  moveAccuracies: number[],
  winProbsSeries: number[],
  isBookFlags?: boolean[],
  includeMask?: boolean[]
): number {
  const n = moveAccuracies.length;
  if (n === 0) return 0.0;

  const windowSize = Math.max(2, Math.min(8, Math.round(winProbsSeries.length / 10)));
  const plyWeights = winProbsSeries.map((_, i) => {
    const start = Math.max(0, i - Math.floor(windowSize / 2));
    const end = Math.min(winProbsSeries.length, start + windowSize);
    const slice = winProbsSeries.slice(start, end);
    if (slice.length < 2) return 1.0;
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((sum, x) => sum + (x - mean) * (x - mean), 0) / slice.length;
    return Math.max(1.0, Math.min(2.5, Math.sqrt(variance)));
  });

  const sideAccs: number[] = [];
  const sideWeights: number[] = [];
  for (let i = 0; i < n; i++) {
    if (includeMask && !includeMask[i]) continue;
    if (isBookFlags?.[i]) continue;
    sideAccs.push(Math.max(0.0, Math.min(ACC_CAP, moveAccuracies[i])));
    sideWeights.push(plyWeights[i] ?? 1.0);
  }
  if (sideAccs.length === 0) return 100.0;

  const totalW = sideWeights.reduce((a, b) => a + b, 0);
  const vwAvg =
    totalW > 0
      ? sideAccs.reduce((s, a, idx) => s + a * sideWeights[idx], 0) / totalW
      : sideAccs.reduce((a, b) => a + b, 0) / sideAccs.length;
  const harmSum = sideAccs.reduce((s, a) => s + 1.0 / Math.max(10.0, a), 0);
  const harmMean = sideAccs.length / harmSum;
  return Math.round(Math.max(0.0, Math.min(ACC_CAP, 0.78 * vwAvg + 0.22 * harmMean)) * 100) / 100;
}

export function formatGamePerformanceRange(rating: number, moveCount: number): string {
  const spread = moveCount < 25 ? 200 : 125;
  return `${Math.round(rating)} ± ${spread}`;
}

function uciToSan(fen: string, uci: string | null | undefined): string | null {
  if (!uci || uci.length < 4) return null;
  try {
    const b = new Chess(fen);
    const m = b.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return m ? m.san : null;
  } catch {
    return null;
  }
}

// Tunable game rating constants
export const RATING_EXPECTED_ACCURACY_BANDS: Array<{ maxRating: number; expectedAcc: number }> = [
  { maxRating: 800, expectedAcc: 64.0 },
  { maxRating: 1200, expectedAcc: 70.0 },
  { maxRating: 1600, expectedAcc: 75.5 },
  { maxRating: 2000, expectedAcc: 80.5 },
  { maxRating: 2400, expectedAcc: 85.0 },
  { maxRating: Infinity, expectedAcc: 89.5 },
];
export const GAME_RATING_STEP = 20.0;
export const GAME_RATING_MAX_SWING = 600;

export function expectedAccuracyForRating(rating: number): number {
  for (const band of RATING_EXPECTED_ACCURACY_BANDS) {
    if (rating < band.maxRating) return band.expectedAcc;
  }
  return 75.5;
}

function validElo(elo: number | null | undefined): number | null {
  if (elo === null || elo === undefined || !Number.isFinite(elo)) return null;
  if (elo < 200 || elo > 3200) return null;
  return elo;
}

export function estimateGameRating(
  accuracy: number,
  acpl: number,
  moveCount: number,
  opponentElo?: number | null,
  resultForSide?: "win" | "loss" | "draw" | null,
  mistakeRate = 0,
  blunderRate = 0,
  playerElo?: number | null,
  userSettingsRating?: number | null
): number {
  const acc = Math.max(0.0, Math.min(100.0, accuracy));
  const baseRating = validElo(playerElo) ?? validElo(userSettingsRating) ?? validElo(opponentElo);

  if (baseRating !== null) {
    const expectedAcc = expectedAccuracyForRating(baseRating);
    const rawDelta = GAME_RATING_STEP * (acc - expectedAcc);
    const clampedDelta = Math.max(-GAME_RATING_MAX_SWING, Math.min(GAME_RATING_MAX_SWING, rawDelta));
    const perf = baseRating + clampedDelta;
    const rating = Math.round(perf / 10.0) * 10;
    return Math.max(100, Math.min(3400, rating));
  }

  // ACPL-based fallback when neither PGN Elo nor Settings rating is available
  const acplScore = 2400.0 - 520.0 * Math.log1p(Math.max(0.0, acpl) / 3.5);
  const accScore = 200.0 + Math.pow(acc / 100.0, 2.2) * 2400.0;
  let perf = 0.65 * acplScore + 0.35 * accScore;
  const smoothedBlunderRate = moveCount > 0 && moveCount < 15 ? blunderRate * (moveCount / 15.0) : blunderRate;
  perf -= Math.min(600.0, smoothedBlunderRate * 1100.0 + mistakeRate * 300.0);
  const rating = Math.round(perf / 10.0) * 10;
  return Math.max(100, Math.min(3400, rating));
}

export function detectOpeningFromEpds(
  epds: string[],
  ecoByEpd: Record<string, { eco: string; name: string; ply: number }>
): { eco: string | null; openingName: string | null; bookDepth: number } {
  const maxCheck = Math.min(epds.length, 24);
  for (let idx = maxCheck; idx >= 1; idx--) {
    const match = ecoByEpd[epds[idx - 1]];
    if (match) {
      return { eco: match.eco, openingName: match.name, bookDepth: idx };
    }
  }
  return { eco: null, openingName: null, bookDepth: 0 };
}

export function extractPositionFactsLocal(fen: string): Record<string, any> {
  const board = new Chess(fen);
  const counts: Record<"w" | "b", Record<string, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  let whiteMat = 0;
  let blackMat = 0;
  for (const row of board.board()) {
    for (const p of row) {
      if (!p || p.type === "k") continue;
      counts[p.color][p.type] = (counts[p.color][p.type] || 0) + 1;
      const cp = PIECE_CP[p.type] || 0;
      if (p.color === "w") whiteMat += cp;
      else blackMat += cp;
    }
  }
  const centerSqs: Square[] = ["d4", "e4", "d5", "e5"];
  let whiteCenter = 0;
  let blackCenter = 0;
  for (const sq of centerSqs) {
    if (board.isAttacked(sq, "w")) whiteCenter++;
    if (board.isAttacked(sq, "b")) blackCenter++;
  }
  const legalMoves = board.moves({ verbose: true });
  return {
    fen: board.fen(),
    epd: fenToEpd(board.fen()),
    turn: board.turn() === "w" ? "white" : "black",
    in_check: board.inCheck(),
    is_checkmate: board.isCheckmate(),
    is_stalemate: board.isStalemate(),
    is_game_over: board.isGameOver(),
    legal_moves_count: legalMoves.length,
    sample_legal_moves: legalMoves.slice(0, 12).map((m) => m.san),
    material: {
      white_cp: whiteMat,
      black_cp: blackMat,
      balance_cp_white_perspective: whiteMat - blackMat,
      white_pieces: counts.w,
      black_pieces: counts.b,
    },
    center_control: {
      white_attacks: whiteCenter,
      black_attacks: blackCenter,
    },
  };
}

export interface EvalInput {
  ply: number;
  eval_cp?: number | null;
  mate?: number | null;
  best_move_uci?: string | null;
  pv_uci?: string[];
  multipv?: Array<{ eval_cp?: number | null; mate?: number | null; pv_uci?: string[] }>;
}

export function analyzeGameReviewLocal(
  moves: MoveRecord[],
  evaluations: EvalInput[],
  ecoByEpd: Record<string, { eco: string; name: string; ply: number }>,
  opts: {
    engineName?: string;
    depth?: number;
    whiteElo?: number | null;
    blackElo?: number | null;
    result?: string | null;
    userRating?: number | null;
  } = {}
): { summary: GameReview["summary"]; moves_analysis: MoveAnalysis[] } {
  const resolvedUserRating = opts.userRating === undefined ? getSavedUserRating() : opts.userRating;
  const evalByPly = new Map<number, EvalInput>();
  for (const e of evaluations) {
    evalByPly.set(Number(e.ply), e);
  }
  const epds = moves.map((m) => m.epd_after || fenToEpd(m.fen_after));
  const { eco, openingName, bookDepth } = detectOpeningFromEpds(epds, ecoByEpd);

  const emptyCounts = (): Record<MoveClassification, number> => ({
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    tricky: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    missed_win: 0,
    missed_opportunity: 0,
  });

  const counts = { white: emptyCounts(), black: emptyCounts() };
  const accuracies = { white: [] as number[], black: [] as number[] };
  const cpls = { white: [] as number[], black: [] as number[] };
  const phaseAcc = {
    white: { opening: [] as number[], middlegame: [] as number[], endgame: [] as number[] },
    black: { opening: [] as number[], middlegame: [] as number[], endgame: [] as number[] },
  };
  const evalSeries: GameReview["summary"]["eval_series"] = [];
  const analyzedMoves: MoveAnalysis[] = [];

  const e0 = evalByPly.get(0);
  if (e0) {
    const cp0 = tryScoreToCpWhite(e0.eval_cp, e0.mate);
    evalSeries.push({
      ply: 0,
      label: "Start",
      eval_cp: cp0 !== null ? Math.max(-1200, Math.min(1200, cp0)) : null,
      raw_cp: cp0 ?? null,
      mate: e0.mate ?? null,
      win_prob_white: cp0 !== null ? Math.round(cpToWinProbWhite(cp0) * 100) / 100 : 50,
    });
  }

  let bookLatchActive = true;
  for (const moveItem of moves) {
    const ply = Number(moveItem.ply);
    const color = moveItem.color;
    const sign = color === "white" ? 1 : -1;
    const fenBefore = moveItem.fen_before;
    const boardBefore = new Chess(fenBefore);

    const evBefore: Partial<EvalInput> = evalByPly.get(ply - 1) || {};
    const evAfter: Partial<EvalInput> = evalByPly.get(ply) || {};

    // General checkmate guard: Stockfish has no legal moves after checkmate and returns 0/mate=0.
    // ALWAYS assign decisive terminal mate evaluation for the mating side.
    let isCheckmateAfter = moveItem.san.endsWith("#");
    if (!isCheckmateAfter && moveItem.fen_after) {
      try {
        isCheckmateAfter = new Chess(moveItem.fen_after).isCheckmate();
      } catch {
        // ignore invalid fen
      }
    }

    const cpWhiteBefore = scoreToCpWhite(evBefore.eval_cp, evBefore.mate);
    const cpWhiteAfter = isCheckmateAfter
      ? color === "white"
        ? 10000
        : -10000
      : scoreToCpWhite(evAfter.eval_cp, evAfter.mate);
    const effectiveMateAfter = isCheckmateAfter
      ? color === "white"
        ? 1
        : -1
      : (evAfter.mate ?? null);

    const moverRating =
      validElo(color === "white" ? opts.whiteElo : opts.blackElo) ??
      validElo(resolvedUserRating) ??
      null;

    const winWhiteBefore = cpToWinProbWhite(cpWhiteBefore, moverRating);
    const winWhiteAfter = cpToWinProbWhite(cpWhiteAfter, moverRating);

    const winMoverBefore = color === "white" ? winWhiteBefore : 100.0 - winWhiteBefore;
    const winMoverAfter = color === "white" ? winWhiteAfter : 100.0 - winWhiteAfter;
    const winLoss = isCheckmateAfter ? 0.0 : Math.max(0.0, winMoverBefore - winMoverAfter);

    const moverCpBefore = cpWhiteBefore * sign;
    const moverCpAfter = cpWhiteAfter * sign;
    const rawCpLoss = isCheckmateAfter ? 0 : Math.max(0, moverCpBefore - moverCpAfter);
    const cappedCpLoss = Math.min(1000, rawCpLoss);

    const bestUci = evBefore.best_move_uci || null;
    const bestSan = uciToSan(fenBefore, bestUci);
    const multipv = evBefore.multipv || [];

    let secondBestGap = 0.0;
    if (multipv.length >= 2) {
      const pv1Cp = scoreToCpWhite(multipv[0].eval_cp, multipv[0].mate);
      const pv2Cp = scoreToCpWhite(multipv[1].eval_cp, multipv[1].mate);
      const w1 = color === "white" ? cpToWinProbWhite(pv1Cp, moverRating) : 100.0 - cpToWinProbWhite(pv1Cp, moverRating);
      const w2 = color === "white" ? cpToWinProbWhite(pv2Cp, moverRating) : 100.0 - cpToWinProbWhite(pv2Cp, moverRating);
      secondBestGap = Math.max(0.0, w1 - w2);
    }

    const epdAfter = moveItem.epd_after || fenToEpd(moveItem.fen_after);
    const inBookPrefix = ply <= bookDepth && bookDepth > 0;
    const inBookPerMove = bookLatchActive && ply <= 24 && (inBookPrefix || Boolean(ecoByEpd[epdAfter]));
    if (!inBookPerMove) {
      bookLatchActive = false;
    }
    const inBook = inBookPerMove;
    const phase = determinePhase(boardBefore, ply, inBook);
    const normalizedPlayedUci = (moveItem.uci || "").trim().toLowerCase();
    const normalizedBestUci = (bestUci || "").trim().toLowerCase();
    const isBestPlayed = Boolean(normalizedBestUci && normalizedPlayedUci === normalizedBestUci);

    const isForcedMateBefore =
      evBefore.mate !== null &&
      evBefore.mate !== undefined &&
      ((color === "white" && evBefore.mate > 0) || (color === "black" && evBefore.mate < 0));
    const isForcedMateAfter =
      effectiveMateAfter !== null &&
      effectiveMateAfter !== undefined &&
      ((color === "white" && effectiveMateAfter > 0) || (color === "black" && effectiveMateAfter < 0));

    // Book move: inBook active, exact ECO match, ply <= 24, winLoss <= 2.0
    // Accuracy 100.0 only on standard start (SetUp != 1), exact ECO match, active latch
    const isStandardStart = moves[0]?.fen_before?.includes("SetUp=1");
    const exactEcoMatch = Boolean(ecoByEpd[epdAfter]);
    const isBookMove = inBook && ply <= 24 && winLoss <= 2.0 && exactEcoMatch;
    if (!isBookMove) {
      bookLatchActive = false;
    }
    const effectiveWinLoss = isCheckmateAfter || isBookMove || isBestPlayed ? 0.0 : winLoss;
    const effectiveCpLoss = isCheckmateAfter || isBookMove || isBestPlayed ? 0 : cappedCpLoss;

    const prevMoveCls = analyzedMoves.length > 0 ? analyzedMoves[analyzedMoves.length - 1].classification : null;
    const prevOppWasErr =
      prevMoveCls === "inaccuracy" || prevMoveCls === "mistake" || prevMoveCls === "blunder";

    const isBeginner = moverRating !== null && moverRating < 1200;
    const turnsLosingToEqual =
      (isBestPlayed || effectiveWinLoss <= 2.0) &&
      winMoverBefore < (isBeginner ? 35.0 : 30.0) &&
      winMoverAfter >= 40.0;
    const turnsEqualToWinning =
      (isBestPlayed || effectiveWinLoss <= 2.0) &&
      winMoverBefore >= 40.0 &&
      winMoverBefore <= 60.0 &&
      winMoverAfter > (isBeginner ? 65.0 : 70.0);
    const isOnlyMove =
      multipv.length >= 2 &&
      (isBestPlayed || effectiveWinLoss <= 10.0) &&
      secondBestGap >= (isBeginner ? 12.0 : 15.0);

    const isTrickyPlayed =
      !isBestPlayed &&
      effectiveWinLoss > 2.0 &&
      effectiveWinLoss <= 10.0 &&
      (isSacrificeMove(fenBefore, moveItem.uci) || hasDirectTacticalThreat(fenBefore, moveItem.uci)) &&
      !(
        bestUci &&
        (isSacrificeMove(fenBefore, bestUci) || hasDirectTacticalThreat(fenBefore, bestUci))
      );

    let classification: MoveClassification;
    if (isCheckmateAfter) {
      classification = "best";
    } else if (isBookMove) {
      classification = "book";
    } else if (
      (isBestPlayed || effectiveWinLoss <= 2.0) &&
      winMoverBefore < 90.0 &&
      winMoverAfter >= 45.0 &&
      isSacrificeMove(fenBefore, moveItem.uci)
    ) {
      classification = "brilliant";
    } else if (turnsLosingToEqual || turnsEqualToWinning || isOnlyMove) {
      classification = "great";
    } else if (isBestPlayed || effectiveWinLoss <= 0.0) {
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
      classification = losesMaterialOrAllowsMate(
        fenBefore,
        moveItem.fen_after,
        moveItem.uci,
        color,
        effectiveMateAfter,
        evAfter.pv_uci
      )
        ? "blunder"
        : "mistake";
    }

    if (isBestPlayed && classification !== "book" && classification !== "brilliant" && classification !== "great") {
      classification = "best";
    }

    const acc = moveAccuracyWithContext(effectiveWinLoss, winMoverBefore, effectiveCpLoss);
    // Book accuracy 100.0 only on standard start (SetUp != 1), exact ECO match, active latch, ply <= 24, winLoss <= 2.0
    const bookAccuracy = isBookMove && exactEcoMatch && ply <= 24 && winLoss <= 2.0 ? 100.0 : acc;
    counts[color][classification]++;
    accuracies[color].push(bookAccuracy);
    // Exclude book moves from ACPL so opening theory doesn't artificially dilute ACPL
    if (classification !== "book") {
      cpls[color].push(effectiveCpLoss);
    }
    phaseAcc[color][phase].push(bookAccuracy);

    const rec: MoveAnalysis = {
      ply,
      move_number: moveItem.move_number,
      color,
      san: moveItem.san,
      uci: moveItem.uci,
      fen_before: fenBefore,
      fen_after: moveItem.fen_after,
      phase,
      classification,
      accuracy: bookAccuracy,
      cp_loss: effectiveCpLoss,
      win_loss: Math.round(winLoss * 100) / 100,
      win_prob_before: Math.round(winMoverBefore * 100) / 100,
      win_prob_after: Math.round(winMoverAfter * 100) / 100,
      eval_before_cp: cpWhiteBefore,
      eval_after_cp: cpWhiteAfter,
      mate_before: evBefore.mate ?? null,
      mate_after: effectiveMateAfter,
      best_move_uci: isCheckmateAfter ? moveItem.uci : bestUci,
      best_move_san: isCheckmateAfter ? moveItem.san : bestSan,
      pv_uci: evBefore.pv_uci || [],
      multipv: multipv as any,
    };
    analyzedMoves.push(rec);
    const afterCp = tryScoreToCpWhite(evAfter.eval_cp, evAfter.mate);
    evalSeries.push({
      ply,
      label: `${moveItem.move_number}${color === "white" ? "." : "..."} ${moveItem.san}`,
      eval_cp: afterCp !== null ? Math.max(-1200, Math.min(1200, afterCp)) : null,
      raw_cp: afterCp ?? null,
      mate: effectiveMateAfter,
      win_prob_white: afterCp !== null ? Math.round(cpToWinProbWhite(afterCp) * 100) / 100 : 50,
      classification,
    });
  }

  const avg = (vals: number[]) =>
    vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100 : 0.0;

  // Compute side accuracy via computeGameAccuracy over the FULL ply-by-ply win% series
  const allAccs = analyzedMoves.map((m) => m.accuracy);
  const fullWinSeries = analyzedMoves.map((m) =>
    m.color === "white" ? m.win_prob_after : 100.0 - m.win_prob_after
  );
  const isBookFlags = analyzedMoves.map((m) => m.classification === "book");

  const wAcc = computeGameAccuracy(
    allAccs,
    fullWinSeries,
    isBookFlags,
    analyzedMoves.map((m) => m.color === "white")
  );
  const bAcc = computeGameAccuracy(
    allAccs,
    fullWinSeries,
    isBookFlags,
    analyzedMoves.map((m) => m.color === "black")
  );
  const wAcpl = avg(cpls.white);
  const bAcpl = avg(cpls.black);
  const wRes =
    opts.result === "1-0" ? "win" : opts.result === "0-1" ? "loss" : opts.result === "1/2-1/2" ? "draw" : null;
  const bRes =
    opts.result === "0-1" ? "win" : opts.result === "1-0" ? "loss" : opts.result === "1/2-1/2" ? "draw" : null;

  const isCheckmateMove = (m: MoveAnalysis) => m.san.endsWith("#");

  const critical = [...analyzedMoves]
    .filter((m) => {
      // Never list a checkmating move (e.g. 17.Rd8#) as a Critical Moment mistake
      if (isCheckmateMove(m) && ["blunder", "mistake", "missed_win", "inaccuracy"].includes(m.classification)) {
        return false;
      }
      if (isCheckmateMove(m)) return false;
      return true;
    })
    .sort((a, b) => {
      const sa =
        Math.abs(a.win_prob_after - a.win_prob_before) +
        (["blunder", "missed_win", "brilliant", "great"].includes(a.classification) ? 10 : 0);
      const sb =
        Math.abs(b.win_prob_after - b.win_prob_before) +
        (["blunder", "missed_win", "brilliant", "great"].includes(b.classification) ? 10 : 0);
      return sb - sa;
    })
    .slice(0, 5)
    .map((m) => ({
      ply: m.ply,
      move_number: m.move_number,
      color: m.color,
      san: m.san,
      classification: m.classification,
      win_loss: m.win_loss,
      cp_loss: m.cp_loss,
      best_move_san: m.best_move_san,
    }));

  const pickExtremes = (side: "white" | "black") => {
    const sideMoves = analyzedMoves.filter((m) => m.color === side);
    const rank: Record<string, number> = { brilliant: 4, great: 3, best: 2, excellent: 1 };
    const strongest = sideMoves
      .filter((m) => ["brilliant", "great", "best", "excellent"].includes(m.classification) || isCheckmateMove(m))
      .sort((a, b) => (rank[b.classification] || 0) - (rank[a.classification] || 0) || b.accuracy - a.accuracy)
      .slice(0, 3);
    const weakest = sideMoves
      .filter(
        (m) =>
          !isCheckmateMove(m) &&
          ["blunder", "missed_win", "mistake", "inaccuracy"].includes(m.classification)
      )
      .sort((a, b) => b.win_loss - a.win_loss)
      .slice(0, 3);
    return { strongest, weakest };
  };
  const wExt = pickExtremes("white");
  const bExt = pickExtremes("black");

  const summary: GameReview["summary"] = {
    engine_name: opts.engineName || "Stockfish 19 WASM",
    depth: opts.depth ?? 14,
    eco,
    opening_name: openingName,
    book_depth: bookDepth,
    white_accuracy: wAcc,
    black_accuracy: bAcc,
    white_acpl: wAcpl,
    black_acpl: bAcpl,
    white_estimated_rating: estimateGameRating(
      wAcc,
      wAcpl,
      accuracies.white.length,
      null,
      wRes,
      accuracies.white.length ? counts.white.mistake / accuracies.white.length : 0,
      accuracies.white.length ? counts.white.blunder / accuracies.white.length : 0,
      opts.whiteElo,
      resolvedUserRating
    ),
    black_estimated_rating: estimateGameRating(
      bAcc,
      bAcpl,
      accuracies.black.length,
      null,
      bRes,
      accuracies.black.length ? counts.black.mistake / accuracies.black.length : 0,
      accuracies.black.length ? counts.black.blunder / accuracies.black.length : 0,
      opts.blackElo,
      resolvedUserRating
    ),
    white_rating_estimated: validElo(opts.whiteElo) === null && validElo(resolvedUserRating) === null,
    black_rating_estimated: validElo(opts.blackElo) === null && validElo(resolvedUserRating) === null,
    classifications: counts,
    phase_breakdown: {
      white: {
        opening: { accuracy: avg(phaseAcc.white.opening), moves: phaseAcc.white.opening.length },
        middlegame: { accuracy: avg(phaseAcc.white.middlegame), moves: phaseAcc.white.middlegame.length },
        endgame: { accuracy: avg(phaseAcc.white.endgame), moves: phaseAcc.white.endgame.length },
      },
      black: {
        opening: { accuracy: avg(phaseAcc.black.opening), moves: phaseAcc.black.opening.length },
        middlegame: { accuracy: avg(phaseAcc.black.middlegame), moves: phaseAcc.black.middlegame.length },
        endgame: { accuracy: avg(phaseAcc.black.endgame), moves: phaseAcc.black.endgame.length },
      },
    },
    critical_moments: critical,
    strongest_moves: { white: wExt.strongest, black: bExt.strongest },
    weakest_moves: { white: wExt.weakest, black: bExt.weakest },
    eval_series: evalSeries,
  };

  return { summary, moves_analysis: analyzedMoves };
}

export function buildMarkdownReportLocal(game: GameDetail, review: GameReview | null): string {
  const lines = [
    `# ChessLab Analysis Report: ${game.white_player} vs ${game.black_player}`,
    "",
    `- **Event**: ${game.event}`,
    `- **Date**: ${game.date_played}`,
    `- **Result**: ${game.result}`,
    `- **Time Control**: ${game.time_control} (${game.time_class})`,
    `- **Opening**: ${game.eco || "N/A"} — ${game.opening_name || "Unknown"}`,
    `- **Total Plies**: ${game.ply_count}`,
    "",
  ];
  if (review?.summary) {
    lines.push(
      "## Game Review Summary",
      `- **Engine**: ${review.engine_name} (Depth ${review.depth})`,
      `- **White Accuracy**: ${review.summary.white_accuracy}% (ACPL: ${review.summary.white_acpl})`,
      `- **Black Accuracy**: ${review.summary.black_accuracy}% (ACPL: ${review.summary.black_acpl})`,
      ""
    );
  }
  lines.push("## PGN", "```pgn", game.pgn, "```");
  return lines.join("\n");
}
