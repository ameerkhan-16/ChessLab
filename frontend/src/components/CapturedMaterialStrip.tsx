import React, { useMemo } from "react";
import {
  computeMaterialFromFen,
  PIECE_DISPLAY_ORDER,
  PieceKey,
} from "../lib/material";

const PIECE_GLYPHS: Record<PieceKey, string> = {
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
};

interface CapturedMaterialStripProps {
  fen: string;
  /** Which player this strip represents (shows pieces captured BY this player + their +N lead). */
  side: "white" | "black";
  /** Optional short label (e.g. player/bot name or "White" / "Black"). */
  label?: string;
}

/**
 * Strictly fixed single-row (`h-6 shrink-0`) captured pieces & material advantage strip.
 * Never causes vertical board jump when pieces are captured.
 */
export const CapturedMaterialStrip: React.FC<CapturedMaterialStripProps> = React.memo(
  ({ fen, side, label }) => {
    const snap = useMemo(() => computeMaterialFromFen(fen), [fen]);
    const captured = side === "white" ? snap.capturedByWhite : snap.capturedByBlack;
    const advantage = side === "white" ? snap.whiteAdvantage : snap.blackAdvantage;
    // Captured pieces belong to the opponent's color
    const capturedColorIsWhite = side === "black";

    const groups = PIECE_DISPLAY_ORDER.filter((k) => captured[k] > 0);
    const totalMissing =
      Object.values(snap.capturedByWhite).reduce((a, b) => a + b, 0) +
      Object.values(snap.capturedByBlack).reduce((a, b) => a + b, 0);
    // In drills / custom FENs with huge missing piece counts, show material diff only
    const hidePieceIcons = totalMissing > 18;
    const hasAny = (!hidePieceIcons && groups.length > 0) || advantage > 0;

    const isWhiteToMove = fen.split(" ")[1] !== "b";
    const isThisSideTurn = (side === "white" && isWhiteToMove) || (side === "black" && !isWhiteToMove);

    return (
      <div
        data-testid={`material-strip-${side}`}
        className="w-full h-6 shrink-0 flex items-center gap-1.5 px-1.5 overflow-hidden select-none text-[11px] leading-none"
      >
        <span
          title={isThisSideTurn ? `${side === "white" ? "White" : "Black"} to move` : undefined}
          className={`w-2.5 h-2.5 rounded-full shrink-0 transition-opacity ${
            isThisSideTurn
              ? "bg-emerald-400 ring-2 ring-emerald-500/35 opacity-100"
              : "bg-slate-600/40 opacity-50"
          }`}
          aria-label={isThisSideTurn ? `${side} to move` : undefined}
        />
        {label && (
          <span className="text-[11px] font-medium text-slate-400 truncate max-w-[110px] shrink-0">
            {label}
          </span>
        )}
        <div className="flex items-center gap-1 min-w-0 overflow-hidden">
          {!hidePieceIcons && groups.map((k) => (
            <span
              key={k}
              className="inline-flex items-center shrink-0 tracking-[-0.22em] pr-0.5 text-[14px]"
              aria-label={`${captured[k]} ${k}`}
            >
              {Array.from({ length: captured[k] }, (_, idx) => (
                <span
                  key={idx}
                  className={
                    capturedColorIsWhite
                      ? "text-slate-200 drop-shadow-[0_0_1px_rgba(0,0,0,0.9)]"
                      : "text-slate-500"
                  }
                >
                  {PIECE_GLYPHS[k]}
                </span>
              ))}
            </span>
          ))}
        </div>
        {advantage > 0 && (
          <span
            data-testid={`material-adv-${side}`}
            className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-100 shrink-0 tabular-nums"
          >
            +{advantage}
          </span>
        )}
        {!hasAny && !label && (
          <span className="text-[10px] text-slate-600 capitalize">{side}</span>
        )}
      </div>
    );
  }
);
