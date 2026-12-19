import { describe, expect, it } from "vitest";
import { computeMaterialFromFen, getOrientationSides } from "../lib/material";

describe("captured pieces & material advantage", () => {
  it("reports equal material with zero captured pieces at starting position", () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const snap = computeMaterialFromFen(startFen);
    expect(snap.whiteMaterial).toBe(39);
    expect(snap.blackMaterial).toBe(39);
    expect(snap.diff).toBe(0);
    expect(snap.whiteAdvantage).toBe(0);
    expect(snap.blackAdvantage).toBe(0);
    expect(snap.capturedByWhite).toEqual({ p: 0, n: 0, b: 0, r: 0, q: 0 });
    expect(snap.capturedByBlack).toEqual({ p: 0, n: 0, b: 0, r: 0, q: 0 });
  });

  it("computes pawn up (+1) accurately", () => {
    // Missing Black f7 pawn
    const fen = "rnbqkbnr/ppppp1pp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const snap = computeMaterialFromFen(fen);
    expect(snap.diff).toBe(1);
    expect(snap.whiteAdvantage).toBe(1);
    expect(snap.blackAdvantage).toBe(0);
    expect(snap.capturedByWhite.p).toBe(1);
    expect(snap.capturedByBlack.p).toBe(0);
  });

  it("computes Queen vs Rook (+4) accurately", () => {
    // White Queen vs Black Rook
    const fen = "4k2r/8/8/8/8/8/8/4K2Q w - - 0 1";
    const snap = computeMaterialFromFen(fen);
    expect(snap.whiteMaterial).toBe(9);
    expect(snap.blackMaterial).toBe(5);
    expect(snap.whiteAdvantage).toBe(4);
    expect(snap.blackAdvantage).toBe(0);

    // Reversed: Black Queen vs White Rook
    const fenB = "4k2q/8/8/8/8/8/8/4K2R b - - 0 1";
    const snapB = computeMaterialFromFen(fenB);
    expect(snapB.whiteAdvantage).toBe(0);
    expect(snapB.blackAdvantage).toBe(4);
  });

  it("handles promotions cleanly without negative captured counts", () => {
    // White has 2 Queens and 7 pawns vs Black 1 Queen and 8 pawns -> net +8
    const fen = "4k2q/pppppppp/8/8/8/8/PPPPPPP1/3QK2Q w - - 0 1";
    const snap = computeMaterialFromFen(fen);
    expect(snap.whiteMaterial).toBe(25);
    expect(snap.blackMaterial).toBe(17);
    expect(snap.whiteAdvantage).toBe(8);
    expect(snap.capturedByBlack.q).toBe(0); // never negative!
  });

  it("flips top and bottom material strip sides with board orientation", () => {
    expect(getOrientationSides("white")).toEqual({ topSide: "black", bottomSide: "white" });
    expect(getOrientationSides("black")).toEqual({ topSide: "white", bottomSide: "black" });
  });
});
