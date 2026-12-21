import { Chess, Square } from "chess.js";
import {
  GameDetail,
  GameReview,
  MoveAnalysis,
  MoveClassification,
  MoveRecord,
} from "../types/chess";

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

export function cpToWinProbWhite(cp: number): number {
  const clamped = Math.max(-3000, Math.min(3000, cp));
  return 50.0 + 50.0 * (2.0 / (1.0 + Math.exp(-0.00368208 * clamped)) - 1.0);
}

export function moveAccuracyFromWinLoss(winLoss: number): number {
  if (winLoss <= 0) return 100.0;
  // Standard Lichess exponential curve + 1.0 uncertainty bonus
  const raw = 103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669 + 1.0;
  return Math.round(Math.max(0.0, Math.min(100.0, raw)) * 100) / 100;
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
  let acc = moveAccuracyFromWinLoss(winLoss);
  if (winMoverBefore <= 25.0 && winLoss < 8.0 && effectiveCpLoss >= 80) {
    const penalty = Math.min(55.0, (effectiveCpLoss - 50) * 0.14);
    acc = Math.max(0.0, acc - penalty);
  }
  return Math.round(acc * 100) / 100;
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

/**
 * Lichess-style game accuracy:
 * mean of (volatility-weighted average of move accuracies, harmonic mean of move accuracies).
 * Book moves are excluded.
 */
export function computeLichessGameAccuracy(
  moveAccuracies: number[],
  winProbsWhite: number[],
  isBookFlags?: boolean[]
): number {
  const n = moveAccuracies.length;
  if (n === 0) return 0.0;

  const nonBookAccs: number[] = [];
  const weights: number[] = [];
  const windowSize = Math.max(2, Math.min(8, Math.round(winProbsWhite.length / 10)));

  for (let i = 0; i < n; i++) {
    if (isBookFlags?.[i]) continue;
    const acc = Math.max(0.0, Math.min(100.0, moveAccuracies[i]));
    nonBookAccs.push(acc);

    // Volatility weight = clamped stddev of win% over sliding window
    const start = Math.max(0, i - Math.floor(windowSize / 2));
    const end = Math.min(winProbsWhite.length, start + windowSize);
    const slice = winProbsWhite.slice(start, end);
    let stddev = 1.0;
    if (slice.length >= 2) {
      const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
      const variance = slice.reduce((sum, x) => sum + (x - mean) * (x - mean), 0) / slice.length;
      stddev = Math.sqrt(variance);
    }
    const w = Math.max(1.0, Math.min(2.5, stddev));
    weights.push(w);
  }

  if (nonBookAccs.length === 0) {
    // If every move was a book move, report 100%
    return 100.0;
  }

  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const volatilityWeightedAvg =
    totalWeight > 0
      ? nonBookAccs.reduce((sum, a, idx) => sum + a * weights[idx], 0) / totalWeight
      : nonBookAccs.reduce((a, b) => a + b, 0) / nonBookAccs.length;

  // Harmonic mean (floor at 10.0 so a single blunder doesn't collapse the whole game)
  const harmonicSum = nonBookAccs.reduce((sum, a) => sum + 1.0 / Math.max(10.0, a), 0);
  const harmonicMean = nonBookAccs.length / harmonicSum;

  const combined = 0.78 * volatilityWeightedAvg + 0.22 * harmonicMean;
  return Math.round(Math.max(0.0, Math.min(100.0, combined)) * 100) / 100;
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

export function estimateGameRating(
  accuracy: number,
  acpl: number,
  moveCount: number,
  opponentElo?: number | null,
  resultForSide?: "win" | "loss" | "draw" | null,
  mistakeRate = 0,
  blunderRate = 0
): number {
  const acc = Math.max(0.0, Math.min(100.0, accuracy));
  // Steeply calibrated ACPL & accuracy curve across 200-3000 (high ACPL 80-150+ drops cleanly below 700)
  const accScore = 100.0 + Math.pow(acc / 100.0, 2.35) * 2650.0;
  const acplScore = 2500.0 - 540.0 * Math.log1p(Math.max(0.0, acpl) / 3.5);
  let perf = 0.62 * accScore + 0.38 * acplScore;

  // Smooth blunder rate on short games (e.g. 1 blunder in 10 moves -> 1/15, not 10%)
  const smoothedBlunderRate =
    moveCount > 0 && moveCount < 15 ? blunderRate * (moveCount / 15.0) : blunderRate;
  perf -= Math.min(700, smoothedBlunderRate * 1400.0 + mistakeRate * 380.0);

  if (opponentElo && opponentElo >= 200 && opponentElo <= 3200) {
    const resBonus = resultForSide === "win" ? 90.0 : resultForSide === "loss" ? -80.0 : 5.0;
    perf = 0.85 * perf + 0.15 * (opponentElo + resBonus);
  }
  if (moveCount < 10 && accuracy >= 60) {
    const weight = Math.max(0.45, moveCount / 10.0);
    const baseline =
      opponentElo && opponentElo >= 200 && opponentElo <= 3200 ? opponentElo : 1200.0;
    perf = weight * perf + (1.0 - weight) * baseline;
  }
  return Math.max(200, Math.min(3000, Math.round(perf / 10.0) * 10));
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
  } = {}
): { summary: GameReview["summary"]; moves_analysis: MoveAnalysis[] } {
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
    const cp0 = scoreToCpWhite(e0.eval_cp, e0.mate);
    evalSeries.push({
      ply: 0,
      label: "Start",
      eval_cp: Math.max(-1200, Math.min(1200, cp0)),
      raw_cp: cp0,
      mate: e0.mate ?? null,
      win_prob_white: Math.round(cpToWinProbWhite(cp0) * 100) / 100,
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

    const winWhiteBefore = cpToWinProbWhite(cpWhiteBefore);
    const winWhiteAfter = cpToWinProbWhite(cpWhiteAfter);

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
      const w1 = color === "white" ? cpToWinProbWhite(pv1Cp) : 100.0 - cpToWinProbWhite(pv1Cp);
      const w2 = color === "white" ? cpToWinProbWhite(pv2Cp) : 100.0 - cpToWinProbWhite(pv2Cp);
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

    // Only strip book status on an extreme blunder (> 30% win% drop), never on gambits/shallow swings
    const isBookMove = inBook && winLoss <= 30.0;
    if (!isBookMove) {
      bookLatchActive = false;
    }
    const effectiveWinLoss = isCheckmateAfter || isBookMove || isBestPlayed ? 0.0 : winLoss;
    const effectiveCpLoss = isCheckmateAfter || isBookMove || isBestPlayed ? 0 : cappedCpLoss;

    const prevMoveCls = analyzedMoves.length > 0 ? analyzedMoves[analyzedMoves.length - 1].classification : null;
    const prevOppWasErr =
      prevMoveCls === "inaccuracy" || prevMoveCls === "mistake" || prevMoveCls === "blunder";

    let classification: MoveClassification;
    if (isCheckmateAfter) {
      classification = "best";
    } else if (isBookMove) {
      classification = "book";
    } else if (
      (isBestPlayed || effectiveWinLoss <= 1.0) &&
      winMoverBefore < 92.0 &&
      winMoverAfter >= 55.0 &&
      isSacrificeMove(fenBefore, moveItem.uci)
    ) {
      classification = "brilliant";
    } else if ((isBestPlayed || effectiveWinLoss <= 1.5) && winMoverBefore <= 85.0 && secondBestGap >= 8.0) {
      classification = "great";
    } else if (isBestPlayed || effectiveWinLoss <= 1.0) {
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

    if (isBestPlayed && classification !== "book" && classification !== "brilliant" && classification !== "great") {
      classification = "best";
    }

    const acc = moveAccuracyWithContext(effectiveWinLoss, winMoverBefore, effectiveCpLoss);
    counts[color][classification]++;
    accuracies[color].push(acc);
    // Exclude book moves from ACPL so opening theory doesn't artificially dilute ACPL
    if (classification !== "book") {
      cpls[color].push(effectiveCpLoss);
    }
    phaseAcc[color][phase].push(acc);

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
      accuracy: acc,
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
    evalSeries.push({
      ply,
      label: `${moveItem.move_number}${color === "white" ? "." : "..."} ${moveItem.san}`,
      eval_cp: Math.max(-1200, Math.min(1200, cpWhiteAfter)),
      raw_cp: cpWhiteAfter,
      mate: effectiveMateAfter,
      win_prob_white: Math.round(winWhiteAfter * 100) / 100,
      classification,
    });
  }

  const avg = (vals: number[]) =>
    vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100 : 0.0;

  // Compute volatility weights over the FULL ply-by-ply win% series (not half-game slices)
  const fullWinSeries = analyzedMoves.map((m) =>
    m.color === "white" ? m.win_prob_after : 100.0 - m.win_prob_after
  );
  const fullWindowSize = Math.max(2, Math.min(8, Math.round(fullWinSeries.length / 10)));
  const plyWeights = fullWinSeries.map((_, i) => {
    const start = Math.max(0, i - Math.floor(fullWindowSize / 2));
    const end = Math.min(fullWinSeries.length, start + fullWindowSize);
    const slice = fullWinSeries.slice(start, end);
    if (slice.length < 2) return 1.0;
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((sum, x) => sum + (x - mean) * (x - mean), 0) / slice.length;
    return Math.max(1.0, Math.min(2.5, Math.sqrt(variance)));
  });

  const aggregateSideAccuracy = (side: "white" | "black") => {
    const sideAccs: number[] = [];
    const sideWeights: number[] = [];
    for (let i = 0; i < analyzedMoves.length; i++) {
      const m = analyzedMoves[i];
      if (m.color !== side || m.classification === "book") continue;
      sideAccs.push(Math.max(0.0, Math.min(100.0, m.accuracy)));
      sideWeights.push(plyWeights[i]);
    }
    if (sideAccs.length === 0) return 100.0;
    const totalW = sideWeights.reduce((a, b) => a + b, 0);
    const vwAvg = totalW > 0
      ? sideAccs.reduce((s, a, idx) => s + a * sideWeights[idx], 0) / totalW
      : sideAccs.reduce((a, b) => a + b, 0) / sideAccs.length;
    const harmSum = sideAccs.reduce((s, a) => s + 1.0 / Math.max(10.0, a), 0);
    const harmMean = sideAccs.length / harmSum;
    return Math.round(Math.max(0.0, Math.min(100.0, 0.78 * vwAvg + 0.22 * harmMean)) * 100) / 100;
  };

  const wAcc = aggregateSideAccuracy("white");
  const bAcc = aggregateSideAccuracy("black");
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
      opts.blackElo,
      wRes,
      accuracies.white.length ? counts.white.mistake / accuracies.white.length : 0,
      accuracies.white.length ? counts.white.blunder / accuracies.white.length : 0
    ),
    black_estimated_rating: estimateGameRating(
      bAcc,
      bAcpl,
      accuracies.black.length,
      opts.whiteElo,
      bRes,
      accuracies.black.length ? counts.black.mistake / accuracies.black.length : 0,
      accuracies.black.length ? counts.black.blunder / accuracies.black.length : 0
    ),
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
