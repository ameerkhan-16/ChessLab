import React from "react";
import { Chess } from "chess.js";
import { formatEvalScore } from "../lib/themes";

interface EvalBarProps {
  evalCp: number | null | undefined;
  mate: number | null | undefined;
  orientation: "white" | "black";
  heightPx?: number;
  fen?: string | null;
  showWdl?: boolean;  // Optional W/D/L display
  whiteWinPct?: number | null;   // Win percentage for White from WDL
  drawPct?: number | null;      // Draw percentage from WDL
}

export const EvalBar: React.FC<EvalBarProps> = ({
  evalCp,
  mate,
  orientation,
  heightPx = 520,
  fen,
  showWdl,
  whiteWinPct,
  drawPct,
}) => {
  let checkmateWinner: "white" | "black" | null = null;
  if (fen) {
    try {
      const c = new Chess(fen);
      if (c.isCheckmate()) {
        checkmateWinner = c.turn() === "w" ? "black" : "white";
      }
    } catch {
      // ignore invalid fen
    }
  }

  let whitePct = 50;
  if (checkmateWinner) {
    whitePct = checkmateWinner === "white" ? 100 : 0;
  } else if (mate !== null && mate !== undefined) {
    whitePct = mate === 0 ? 50 : mate > 0 ? 100 : 0;
  } else if (evalCp !== null && evalCp !== undefined) {
    if (evalCp >= 9900) whitePct = 100;
    else if (evalCp <= -9900) whitePct = 0;
    else {
      const clamped = Math.max(-1000, Math.min(1000, evalCp));
      whitePct = 50 + (50 * (2 / (1 + Math.exp(-0.004 * clamped)) - 1));
    }
  }

  const rawLabel = formatEvalScore(evalCp, mate, 1);

  // W/D/L display (normalized to White's perspective)
  let wdlLabel = "";
  if (showWdl && whiteWinPct !== null && drawPct !== null) {
    const w = whiteWinPct!;
    const d = drawPct!;
    const lPct = 100 - w - d;
    wdlLabel = `W${w}% D${d}% L${Math.max(0, lPct)}%`;
  }

  const label = checkmateWinner
    ? checkmateWinner === "white"
      ? "1-0"
      : "0-1"
    : mate !== null && mate !== undefined && mate === 0
    ? "#"
    : rawLabel === "-0.0"
    ? "0.0"
    : mate !== null && mate !== undefined
    ? rawLabel
    : (evalCp ?? 0) >= 9900
    ? "1-0"
    : (evalCp ?? 0) <= -9900
    ? "0-1"
    : Math.abs(evalCp ?? 0) >= 1000
    ? `${(evalCp ?? 0) >= 0 ? "+" : "-"}${Math.round(Math.abs(evalCp ?? 0) / 100)}`
    : rawLabel;
  const whiteWinning = checkmateWinner
    ? checkmateWinner === "white"
    : (mate !== null && mate !== undefined && mate > 0) ||
      ((mate === null || mate === undefined) && (evalCp ?? 0) >= 0);

  const whiteHeight = checkmateWinner
    ? `${whitePct}%`
    : `${Math.max(4, Math.min(96, whitePct))}%`;

  return (
    <div
      className="w-7 rounded-sm overflow-hidden border border-[var(--cl-border)] bg-slate-900 relative flex flex-col justify-between select-none shrink-0 self-stretch"
      style={heightPx ? { height: heightPx, maxHeight: "100%" } : undefined}
      title={`Evaluation: ${formatEvalScore(evalCp, mate, 2)}`}
    >
      {orientation === "white" ? (
        <>
          <div className="bg-slate-800 cl-eval-bar-dark flex-1 transition-all duration-200" />
          <div
            className="bg-slate-100 cl-eval-bar-light transition-all duration-200"
            style={{ height: whiteHeight }}
          />
        </>
      ) : (
        <>
          <div
            className="bg-slate-100 cl-eval-bar-light transition-all duration-200"
            style={{ height: whiteHeight }}
          />
          <div className="bg-slate-800 cl-eval-bar-dark flex-1 transition-all duration-200" />
        </>
      )}

      {showWdl && whiteWinPct !== null && drawPct !== null && (
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-xs text-slate-300 font-mono text-center"
        >
          {wdlLabel}
        </div>
      )}

      <span
        className={`absolute left-0 right-0 text-center text-[9.5px] font-mono font-bold tracking-tight tabular-nums whitespace-nowrap px-0.5 pointer-events-none ${
          whiteWinning
            ? orientation === "white"
              ? "bottom-1.5 text-slate-900"
              : "top-1.5 text-slate-900"
            : orientation === "white"
              ? "top-1.5 !text-slate-100"
              : "bottom-1.5 !text-slate-100"
        }`}
      >
        {label}
      </span>
    </div>
  );
};