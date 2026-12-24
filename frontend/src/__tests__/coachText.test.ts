import { describe, expect, it } from "vitest";
import { shortenCoachText, splitCoachSentences } from "../lib/coachText";

describe("splitCoachSentences", () => {
  it("keeps move numbers intact and splits into 3 real sentences", () => {
    const input =
      "The Ruy Lopez begins 1. e4 e5 2. Nf3 Nc6 3. Bb5 and pins the knight. Black often replies a6. Then White retreats.";
    const sentences = splitCoachSentences(input);
    expect(sentences).toHaveLength(3);
    expect(sentences[0]).toBe(
      "The Ruy Lopez begins 1. e4 e5 2. Nf3 Nc6 3. Bb5 and pins the knight."
    );
    expect(sentences[1]).toBe("Black often replies a6.");
    expect(sentences[2]).toBe("Then White retreats.");
  });

  it("handles black move numbers with ellipsis (2...Nc6)", () => {
    const input = "After 2...Nc6 White plays 3. Bb5. Good.";
    const sentences = splitCoachSentences(input);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toBe("After 2...Nc6 White plays 3. Bb5.");
    expect(sentences[1]).toBe("Good.");
  });

  it("splits after castling at the end of a sentence", () => {
    const input = "Castle with O-O. Then play Re1.";
    const sentences = splitCoachSentences(input);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toBe("Castle with O-O.");
    expect(sentences[1]).toBe("Then play Re1.");
  });

  it("does not split after common abbreviations like e.g.", () => {
    const input = "Strong moves, e.g. Qh5, win material.";
    const sentences = splitCoachSentences(input);
    expect(sentences).toHaveLength(1);
    expect(sentences[0]).toBe("Strong moves, e.g. Qh5, win material.");
  });

  it("never splits after i.e., vs., etc., No. or before SAN moves like Qxd7+, exd5, e8=Q#, O-O-O", () => {
    expect(splitCoachSentences("Compare 12. O-O-O vs. 12. Qxd7+. White is better.")).toHaveLength(2);
    expect(splitCoachSentences("Try No. 1: 1. e4, i.e. King's Pawn, etc. Next: 1. d4.")).toHaveLength(1);
    expect(splitCoachSentences("Try No. 1: 1. e4, i.e. King's Pawn. It is solid.")).toHaveLength(2);
    expect(splitCoachSentences("After 1. e4 d5 2. exd5 Qxd5 3. e8=Q# it is mate.")).toHaveLength(1);
  });

  it("shortens long text only at real sentence boundaries without dangling move numbers", () => {
    const input =
      "The Ruy Lopez begins 1. e4 e5 2. Nf3 Nc6 3. Bb5 and pins the knight. Black often replies a6. Then White retreats.";
    const short = shortenCoachText(input, 2);
    expect(short).toBe(
      "The Ruy Lopez begins 1. e4 e5 2. Nf3 Nc6 3. Bb5 and pins the knight. Black often replies a6."
    );
    expect(short.endsWith("2.")).toBe(false);
    expect(short.includes("...")).toBe(false);
  });
});
