import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { analyzeGameReviewLocal, EvalInput } from "../lib/offlineReviewEngine";
import { MoveClassification, MoveRecord } from "../types/chess";

interface SideReference {
  accuracy: number;
  rating: number;
  counts: Partial<Record<MoveClassification, number>>;
}

interface CalibrationGame {
  id?: string;
  pgn: string;
  evaluations?: EvalInput[];
  white: SideReference;
  black: SideReference;
}

interface ReferenceFixture {
  games: CalibrationGame[];
}

const TRACKED_CLASSES: MoveClassification[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "missed_win",
  "blunder",
];

function parsePgnMoves(pgn: string): {
  moves: MoveRecord[];
  whiteElo: number | null;
  blackElo: number | null;
  result: string | null;
} {
  const game = new Chess();
  game.loadPgn(pgn);
  const headers = game.header();
  const history = game.history({ verbose: true });
  const replay = new Chess();
  const moves: MoveRecord[] = [];
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    const fenBefore = replay.fen();
    const epdBefore = fenBefore.split(" ").slice(0, 4).join(" ");
    replay.move(h);
    const fenAfter = replay.fen();
    const epdAfter = fenAfter.split(" ").slice(0, 4).join(" ");
    moves.push({
      ply: i + 1,
      move_number: Math.floor(i / 2) + 1,
      color: h.color === "w" ? "white" : "black",
      san: h.san,
      uci: `${h.from}${h.to}${h.promotion || ""}`,
      fen_before: fenBefore,
      fen_after: fenAfter,
      epd_before: epdBefore,
      epd_after: epdAfter,
    });
  }
  const parseElo = (val?: string | null) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 200 && n <= 3200 ? n : null;
  };
  return {
    moves,
    whiteElo: parseElo(headers.WhiteElo),
    blackElo: parseElo(headers.BlackElo),
    result: headers.Result || null,
  };
}

const fixturePath = resolve(__dirname, "./fixtures/chesscom_reference.json");
const fixture: ReferenceFixture = JSON.parse(readFileSync(fixturePath, "utf-8"));

describe("Chess.com calibration harness", () => {
  const testFn = fixture.games.length === 0 ? it.skip : it;

  testFn("matches Chess.com accuracy, classification counts, and game rating within target tolerances", () => {
    const rows: Array<{
      id: string;
      side: string;
      accDiff: number;
      maxClassDiff: number;
      ratingDiff: number;
    }> = [];

    for (let idx = 0; idx < fixture.games.length; idx++) {
      const g = fixture.games[idx];
      const parsed = parsePgnMoves(g.pgn);
      const res = analyzeGameReviewLocal(parsed.moves, g.evaluations || [], {}, {
        whiteElo: parsed.whiteElo,
        blackElo: parsed.blackElo,
        result: parsed.result,
        depth: 18,
      });

      for (const side of ["white", "black"] as const) {
        const ref = g[side];
        const actualAcc = side === "white" ? res.summary.white_accuracy : res.summary.black_accuracy;
        const actualRating =
          (side === "white" ? res.summary.white_estimated_rating : res.summary.black_estimated_rating) ?? 0;
        const accDiff = Math.abs(actualAcc - ref.accuracy);
        const ratingDiff = Math.abs(actualRating - ref.rating);
        let maxClassDiff = 0;
        for (const cls of TRACKED_CLASSES) {
          const actualCount = res.summary.classifications[side][cls] || 0;
          const refCount = ref.counts[cls] || 0;
          maxClassDiff = Math.max(maxClassDiff, Math.abs(actualCount - refCount));
        }
        rows.push({
          id: g.id || `game-${idx + 1}`,
          side,
          accDiff: Math.round(accDiff * 100) / 100,
          maxClassDiff,
          ratingDiff: Math.round(ratingDiff),
        });
      }
    }

    const avgAccDiff = rows.reduce((s, r) => s + r.accDiff, 0) / rows.length;
    const avgClassDiff = rows.reduce((s, r) => s + r.maxClassDiff, 0) / rows.length;
    const avgRatingDiff = rows.reduce((s, r) => s + r.ratingDiff, 0) / rows.length;

    console.table(rows);
    console.info(
      `Calibration averages -> accuracy diff: ${avgAccDiff.toFixed(2)}, max class diff: ${avgClassDiff.toFixed(2)}, rating diff: ${avgRatingDiff.toFixed(1)}`
    );

    expect(avgAccDiff).toBeLessThanOrEqual(3.0);
    for (const r of rows) {
      expect(r.maxClassDiff).toBeLessThanOrEqual(1);
      expect(r.ratingDiff).toBeLessThanOrEqual(150);
    }
  });
});
