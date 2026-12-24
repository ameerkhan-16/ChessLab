import React, { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { Eye, Grid2x2Check, Lightbulb, RotateCcw } from "lucide-react";
import { Arrow } from "react-chessboard";
import { apiRequest } from "../../lib/api";
import { getOrientationSides } from "../../lib/material";
import { buildPieceOnlyHint } from "../../lib/textUtils";
import { AnalysisBoard } from "../AnalysisBoard";
import { CapturedMaterialStrip } from "../CapturedMaterialStrip";
import { OfflineCoachBubble } from "../OfflineCoachBubble";
import {
  formatWrongMoveCoachNote,
  getSanForUci,
  PuzzleFeedback,
  useMoveHistoryNav,
} from "./trainingShared";

interface PatternTrainerPanelProps {
  boardSize: number;
  boardThemeId: string;
  pieceThemeId: string;
}

export const PatternTrainerPanel: React.FC<PatternTrainerPanelProps> = ({
  boardSize,
  boardThemeId,
  pieceThemeId,
}) => {
  const [patterns, setPatterns] = useState<any[]>([]);
  const [patCategory, setPatCategory] = useState<string>("all");
  const [patIdx, setPatIdx] = useState(0);
  const [patFen, setPatFen] = useState<string | null>(null);
  const [patStepIdx, setPatStepIdx] = useState(0);
  const [patLastUci, setPatLastUci] = useState<string | null>(null);
  const [patBusy, setPatBusy] = useState(false);
  const [patSolved, setPatSolved] = useState(false);
  const [patFeedback, setPatFeedback] = useState<PuzzleFeedback | null>(null);
  const [patArrows, setPatArrows] = useState<Arrow[]>([]);
  const [patHighlightSqs, setPatHighlightSqs] = useState<string[]>([]);

  useEffect(() => {
    apiRequest<any[]>("/api/training/patterns")
      .then((list) => {
        setPatterns(list);
        if (list[0]) setPatFen(list[0].fen);
      })
      .catch(() => {});
  }, []);

  const filteredPatterns = useMemo(() => {
    if (patCategory === "all") return patterns;
    return patterns.filter((p) => p.category === patCategory);
  }, [patterns, patCategory]);

  const currentPattern = filteredPatterns[patIdx] || filteredPatterns[0] || null;
  const currentPatternObj = patterns[patIdx] || null;
  const patNav = useMoveHistoryNav(
    currentPatternObj?.id || currentPatternObj?.title,
    patFen || currentPatternObj?.fen
  );

  const onPatternMove = (from: string, to: string, promotion?: string): boolean => {
    if (!currentPattern || patSolved || patBusy) return false;
    const activePatFen = patFen || currentPattern.fen;
    const chess = new Chess(activePatFen);
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      const uci = `${from}${to}${m.promotion || ""}`;
      const nextFen = chess.fen();
      const line: string[] =
        Array.isArray(currentPattern.solution_line_uci) && currentPattern.solution_line_uci.length > 0
          ? currentPattern.solution_line_uci
          : [currentPattern.solution_uci];
      const expectedUci = line[patStepIdx] || currentPattern.solution_uci;
      const ok = uci === expectedUci || chess.isCheckmate();

      if (!ok) {
        setPatFeedback({
          solved: false,
          headline: `Not ${m.san} — Try Again`,
          text: `${formatWrongMoveCoachNote(activePatFen, uci, m.san, currentPattern.title)} Tip: ${currentPattern.tip}`,
        });
        return false;
      }

      setPatFen(nextFen);
      setPatLastUci(uci);
      setPatArrows([]);

      if (patStepIdx + 1 < line.length && !chess.isCheckmate()) {
        const oppUci = line[patStepIdx + 1];
        setPatBusy(true);
        setPatFeedback({
          solved: false,
          headline: `Great! ${m.san}`,
          text: `Keep going — finish the ${currentPattern.title} combination!`,
        });
        window.setTimeout(() => {
          try {
            const oppChess = new Chess(nextFen);
            const oppMv = oppChess.move({
              from: oppUci.slice(0, 2),
              to: oppUci.slice(2, 4),
              promotion: oppUci[4] || undefined,
            });
            if (oppMv) {
              setPatFen(oppChess.fen());
              setPatLastUci(oppUci);
              setPatStepIdx(patStepIdx + 2);
              setPatFeedback({
                solved: false,
                headline: `Opponent played ${oppMv.san}`,
                text: `Complete the ${currentPattern.title} pattern! Tip: ${currentPattern.tip}`,
              });
            }
          } finally {
            setPatBusy(false);
          }
        }, 350);
        return true;
      }

      setPatSolved(true);
      setPatFeedback({
        solved: true,
        headline: `Pattern Complete: ${currentPattern.solution_san}`,
        text: currentPattern.summary,
      });
      return true;
    } catch {
      return false;
    }
  };

  const patActiveFen = patNav.activeFen || patFen || currentPattern?.fen || new Chess().fen();
  const orient = patActiveFen.includes(" b ") ? "black" : "white";
  const { topSide, bottomSide } = getOrientationSides(orient);

  return (
    <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start">
      <div className="flex flex-col items-center gap-2">
        <div style={{ width: boardSize }} className="max-w-full space-y-1">
          <CapturedMaterialStrip fen={patActiveFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
          <AnalysisBoard
            fen={patActiveFen}
            orientation={orient}
            boardThemeId={boardThemeId}
            pieceThemeId={pieceThemeId}
            interactive={!patSolved && !patBusy && !patNav.isReviewingPast}
            onMoveAttempt={onPatternMove}
            onFlip={() => {}}
            onNavigate={(dir) => patNav.navigate(dir)}
            arrows={patArrows}
            highlightSquares={patHighlightSqs}
            lastMoveUci={patLastUci}
            showPlayback={true}
            boardWidth={boardSize}
          />
          <CapturedMaterialStrip fen={patActiveFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
        </div>
        {currentPattern && (
          <div className="w-full flex flex-wrap gap-1.5" style={{ maxWidth: boardSize }}>
            <button
              type="button"
              onClick={() => {
                const line = currentPattern.solution_line_uci || [currentPattern.solution_uci];
                const nextUci = line[patStepIdx] || currentPattern.solution_uci;
                const fromSq = nextUci.slice(0, 2);
                setPatArrows([]);
                setPatHighlightSqs([fromSq]);
                setPatFeedback({
                  solved: false,
                  headline: "Piece Hint",
                  text: `${buildPieceOnlyHint(patFen || currentPattern.fen, fromSq)}.`,
                });
              }}
              className="h-8 px-2.5 rounded-md bg-amber-500/15 text-amber-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              Hint
            </button>
            <button
              type="button"
              onClick={() => {
                const line = currentPattern.solution_line_uci || [currentPattern.solution_uci];
                const nextUci = line[patStepIdx] || currentPattern.solution_uci;
                const san = getSanForUci(patFen || currentPattern.fen, nextUci);
                setPatHighlightSqs([]);
                setPatArrows([{ startSquare: nextUci.slice(0, 2), endSquare: nextUci.slice(2, 4), color: "#f59e0b" }]);
                setPatFeedback({
                  solved: false,
                  headline: `Solution Step: ${san}`,
                  text: `Play ${san} (${nextUci.slice(0, 2)} → ${nextUci.slice(2, 4)}).`,
                });
              }}
              className="h-8 px-2.5 rounded-md bg-sky-500/15 text-sky-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              Show Move
            </button>
            <button
              type="button"
              onClick={() => {
                setPatFen(currentPattern.fen || null);
                setPatSolved(false);
                setPatStepIdx(0);
                setPatLastUci(null);
                setPatFeedback(null);
                setPatArrows([]);
                setPatHighlightSqs([]);
              }}
              className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => {
                const nextIdx = (patIdx + 1) % filteredPatterns.length;
                setPatIdx(nextIdx);
                setPatFen(filteredPatterns[nextIdx]?.fen || null);
                setPatSolved(false);
                setPatStepIdx(0);
                setPatLastUci(null);
                setPatFeedback(null);
                setPatArrows([]);
                setPatHighlightSqs([]);
              }}
              className="h-8 px-3 rounded-md bg-emerald-600 text-white text-xs font-semibold ml-auto cursor-pointer"
            >
              Next Pattern →
            </button>
          </div>
        )}
      </div>

      <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Grid2x2Check className="w-4 h-4 text-emerald-400" />
            Checkmate Patterns &amp; Motifs ({filteredPatterns.length})
          </h3>
          <select
            value={patCategory}
            onChange={(e) => {
              setPatCategory(e.target.value);
              setPatIdx(0);
              setPatSolved(false);
              setPatStepIdx(0);
              setPatLastUci(null);
              setPatFeedback(null);
              setPatArrows([]);
              const nextFirst =
                e.target.value === "all" ? patterns[0] : patterns.find((p) => p.category === e.target.value);
              setPatFen(nextFirst?.fen || null);
            }}
            className="px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-xs"
          >
            <option value="all">All Categories</option>
            <option value="Checkmate Patterns">Checkmate Patterns</option>
            <option value="Tactical Motifs">Tactical Motifs</option>
            <option value="Endgame Structures">Endgame Structures</option>
          </select>
        </div>

        {currentPattern && (
          <OfflineCoachBubble
            fenBefore={patFen || currentPattern.fen}
            moveUci={patFeedback?.solved ? currentPattern.solution_uci : undefined}
            customHeadline={patFeedback?.headline || `${currentPattern.title} (${currentPattern.difficulty})`}
            customMessage={
              patFeedback?.text || `Execute the ${currentPattern.title} on the board! Tip: ${currentPattern.tip}`
            }
          />
        )}

        <div className="grid sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
          {filteredPatterns.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setPatIdx(i);
                setPatFen(p.fen || null);
                setPatSolved(false);
                setPatStepIdx(0);
                setPatLastUci(null);
                setPatFeedback(null);
                setPatArrows([]);
              }}
              className={`p-2 rounded-lg border text-left text-xs cursor-pointer ${
                patIdx === i
                  ? "border-emerald-500 bg-emerald-500/10"
                  : "border-slate-800 bg-slate-950 hover:border-slate-700"
              }`}
            >
              <div className="text-[10px] text-emerald-400 font-semibold">{p.category}</div>
              <div className="font-semibold text-white mt-0.5">{p.title}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {p.difficulty}
                {Array.isArray(p.solution_line_uci) && p.solution_line_uci.length > 1
                  ? ` • ${Math.ceil(p.solution_line_uci.length / 2)}-move`
                  : ""}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
