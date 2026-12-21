import { describe, expect, it } from "vitest";
import { BOT_ROSTER, getBotChatMessage } from "../lib/bots";
import { pickDailyPuzzleForDate } from "../lib/offlineBackend";
import { explainMoveLocally } from "../lib/offlineCoach";

describe("Phase 5 behaviour fixes", () => {
  it("only says Checkmate when endReason is checkmate (never on resignation)", () => {
    const bot = BOT_ROSTER[0];
    for (let i = 0; i < 15; i++) {
      const msg = getBotChatMessage(bot, "bot_win", undefined, "resignation");
      expect(msg.toLowerCase()).not.toContain("checkmate");
    }
    const mateMsg = getBotChatMessage(bot, "bot_win", undefined, "checkmate");
    expect(mateMsg.toLowerCase()).toContain("checkmate");
  });

  it("does not say 'Follows theory' for off-book moves just because ply <= 12", () => {
    const result = explainMoveLocally({
      fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveUci: "a7a6",
      moveSan: "a6",
      ply: 2,
      openingName: "Caro-Kann Defense",
      moveAnalysis: {
        ply: 2,
        move_number: 1,
        color: "black",
        san: "a6",
        uci: "a7a6",
        fen_before: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        fen_after: "rnbqkbnr/1ppppppp/p7/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
        phase: "opening",
        classification: "inaccuracy",
        accuracy: 70,
        cp_loss: 80,
        win_loss: 6,
        win_prob_before: 50,
        win_prob_after: 44,
        eval_before_cp: 0,
        eval_after_cp: 80,
        mate_before: null,
        mate_after: null,
        best_move_uci: "c7c6",
        best_move_san: "c6",
        pv_uci: [],
        multipv: [],
      },
    });
    expect(JSON.stringify(result)).not.toContain("Follows theory");
  });

  it("picks the same daily puzzle deterministically for a date and varies across dates", () => {
    const catalog = Array.from({ length: 100 }, (_, i) => ({ puzzle_key: `p-${i}` }));
    const d1a = pickDailyPuzzleForDate(catalog, "2026-12-21");
    const d1b = pickDailyPuzzleForDate(catalog, "2026-12-21");
    const d2 = pickDailyPuzzleForDate(catalog, "2026-12-22");
    expect(d1a).toEqual(d1b);
    expect(d1a).not.toEqual(d2);
  });
});
