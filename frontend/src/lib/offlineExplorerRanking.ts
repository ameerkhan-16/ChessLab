import { Chess } from "chess.js";
import { fenToEpd } from "./offlineReviewEngine";

export interface RankedBookMove {
  san: string;
  score: number;
  popularity_pct: number;
}

export function normalizePosKey(fenOrEpd: string): string {
  return fenOrEpd.trim().split(/\s+/).slice(0, 3).join(" ");
}

const POPULAR_LINE_SPECS: Array<[string[], Record<string, number>]> = [
  // Start position
  [[], { e4: 45, d4: 35, Nf3: 9, c4: 6, g3: 2, b3: 1, f4: 1, Nc3: 1 }],
  // Move 1 responses
  [["e4"], { c5: 42, e5: 25, e6: 12, c6: 9, d6: 4, d5: 4, Nf6: 2, g6: 1, Nc6: 1 }],
  [["d4"], { Nf6: 48, d5: 30, e6: 9, f5: 4, d6: 4, g6: 3, c5: 2 }],
  [["c4"], { e5: 30, Nf6: 28, c5: 18, e6: 10, c6: 6, g6: 5, f5: 2, b6: 1 }],
  [["Nf3"], { d5: 36, Nf6: 34, c5: 12, g6: 8, e6: 5, d6: 3, c6: 2 }],
  // 1.e4 e5
  [["e4", "e5"], { Nf3: 75, Bc4: 9, Nc3: 7, f4: 4, d4: 3, c3: 1, d3: 1 }],
  [["e4", "e5", "Nf3"], { Nc6: 72, Nf6: 17, d6: 8, f5: 1, Bc5: 1, Qe7: 1 }],
  [["e4", "e5", "Nf3", "Nc6"], { Bb5: 44, Bc4: 32, d4: 12, Nc3: 8, c3: 4 }],
  [["e4", "e5", "Nf3", "Nf6"], { Nxe5: 62, d4: 28, Nc3: 7, Bc4: 3 }],
  // 1.e4 c5 (Sicilian)
  [["e4", "c5"], { Nf3: 68, Nc3: 12, c3: 10, d4: 5, f4: 2, Bb5: 2, g3: 1 }],
  [["e4", "c5", "Nf3"], { d6: 46, Nc6: 32, e6: 16, g6: 4, a6: 2 }],
  [["e4", "c5", "Nf3", "d6"], { d4: 84, "Bb5+": 10, c3: 3, Bc4: 3 }],
  [["e4", "c5", "Nf3", "Nc6"], { d4: 68, Bb5: 22, Nc3: 6, c3: 4 }],
  [["e4", "c5", "Nf3", "e6"], { d4: 78, d3: 10, c3: 6, b3: 6 }],
  // Other 1.e4 defenses
  [["e4", "e6"], { d4: 82, d3: 8, Nf3: 6, Nc3: 2, c4: 2 }],
  [["e4", "c6"], { d4: 76, Nc3: 10, Nf3: 6, c4: 5, d3: 3 }],
  [["e4", "d5"], { exd5: 88, e5: 5, Nc3: 5, d4: 2 }],
  [["e4", "d6"], { d4: 82, Nf3: 8, Nc3: 6, f4: 4 }],
  [["e4", "Nf6"], { e5: 80, Nc3: 12, d3: 4, Bc4: 4 }],
  // 1.d4 main lines
  [["d4", "d5"], { c4: 66, Nf3: 18, Bf4: 10, e3: 4, Nc3: 1, Bg5: 1 }],
  [["d4", "d5", "c4"], { e6: 40, c6: 34, dxc4: 16, Nf6: 5, Nc6: 3, e5: 2 }],
  [["d4", "Nf6"], { c4: 68, Nf3: 20, Bf4: 7, Bg5: 3, Nc3: 1, c3: 1 }],
  [["d4", "Nf6", "c4"], { e6: 38, g6: 36, c5: 14, e5: 5, d6: 4, c6: 3 }],
  [["d4", "Nf6", "c4", "e6"], { Nc3: 48, Nf3: 44, g3: 7, Bg5: 1 }],
  [["d4", "Nf6", "c4", "g6"], { Nc3: 76, Nf3: 14, g3: 6, f3: 4 }],
];

function buildPopularityTable(): Record<string, Record<string, number>> {
  const table: Record<string, Record<string, number>> = {};
  for (const [moves, weights] of POPULAR_LINE_SPECS) {
    const c = new Chess();
    for (const san of moves) {
      c.move(san);
    }
    table[normalizePosKey(c.fen())] = { ...weights };
  }
  return table;
}

export const POPULAR_POSITIONS: Record<string, Record<string, number>> = buildPopularityTable();

const COMMON_OPENING_KEYWORDS = [
  "sicilian",
  "french",
  "caro-kann",
  "ruy lopez",
  "italian",
  "queen's gambit",
  "king's indian",
  "nimzo-indian",
  "slav",
  "grünfeld",
  "grunfeld",
  "english",
  "réti",
  "reti",
  "scotch",
  "petrov",
  "philidor",
  "pirc",
  "modern",
  "scandinavian",
  "dutch",
  "benoni",
  "catalan",
  "london",
  "vienna",
  "four knights",
  "king's gambit",
  "main line",
  "classical",
  "najdorf",
  "dragon",
  "taimanov",
  "sveshnikov",
  "berlin",
  "accepted",
  "declined",
  "exchange",
  "advance",
];

function fallbackEcoScoreForMove(
  fen: string,
  san: string,
  ecoByEpd?: Record<string, { eco: string; name: string; ply: number }>
): number {
  if (!ecoByEpd) return 0;
  try {
    const c = new Chess(fen);
    const m = c.move(san);
    if (!m) return 0;
    const nextEpd = fenToEpd(c.fen());
    const meta = ecoByEpd[nextEpd];
    if (!meta) return 0;
    let w = 1;
    if (!meta.name.includes(":")) w += 3;
    if (meta.ply <= 6) w += 1;
    const lower = meta.name.toLowerCase();
    if (COMMON_OPENING_KEYWORDS.some((kw) => lower.includes(kw))) w += 2;
    return w;
  } catch {
    return 0;
  }
}

export function rankBookContinuations(
  continuations: string[],
  fen: string,
  bookEdgeScores?: Record<string, Record<string, number>>,
  ecoByEpd?: Record<string, { eco: string; name: string; ply: number }>
): RankedBookMove[] {
  if (!continuations.length) return [];

  const posKey = normalizePosKey(fen);
  const popMap = POPULAR_POSITIONS[posKey];
  const epd = fenToEpd(fen);
  const posEdgeScores = bookEdgeScores?.[epd];

  const edgeBySan = new Map<string, number>();
  let totalEdge = 0;
  for (const san of continuations) {
    const edgeScore = posEdgeScores
      ? posEdgeScores[san] || 0
      : fallbackEcoScoreForMove(fen, san, ecoByEpd);
    edgeBySan.set(san, edgeScore);
    totalEdge += edgeScore;
  }

  const ranked = continuations.map((san) => {
    const edgeScore = edgeBySan.get(san) || 0;
    const popPct = popMap ? popMap[san] || 0 : 0;
    let sortScore: number;
    let estPct: number;
    if (popMap) {
      sortScore = popPct * 1_000_000 + edgeScore;
      estPct = popPct;
    } else {
      sortScore = edgeScore;
      if (totalEdge > 0) {
        estPct = edgeScore > 0 ? Math.max(1, Math.round((100 * edgeScore) / totalEdge)) : 0;
      } else {
        estPct = Math.round(100 / continuations.length);
      }
    }
    return { san, score: sortScore, edgeScore, popularity_pct: estPct };
  });

  ranked.sort((a, b) => b.score - a.score || b.edgeScore - a.edgeScore || a.san.localeCompare(b.san));
  return ranked.map(({ san, score, popularity_pct }) => ({ san, score, popularity_pct }));
}
