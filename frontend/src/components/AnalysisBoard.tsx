import React, { useEffect, useMemo, useState } from "react";
import { Chess, Square } from "chess.js";
import { Chessboard, Arrow } from "react-chessboard";
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  FlipVertical2,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { BOARD_THEMES, CLASSIFICATION_META, PIECE_THEMES } from "../lib/themes";
import { MoveAnalysis, VariationNode } from "../types/chess";
import { ClassificationBadge } from "./ClassificationBadge";

interface AnalysisBoardProps {
  fen: string;
  orientation: "white" | "black";
  boardThemeId: string;
  pieceThemeId: string;
  onMoveAttempt: (from: string, to: string, promotion?: string) => boolean;
  onFlip: () => void;
  onNavigate: (dir: "first" | "prev" | "next" | "last") => void;
  onReset?: () => void;
  onToggleEngine?: () => void;
  onHint?: () => void;
  arrows?: Arrow[];
  highlightSquares?: string[];
  lastMoveUci?: string | null;
  moveAnalysis?: MoveAnalysis | null;
  showClassification?: boolean;
  interactive?: boolean;
  showPlayback?: boolean;
  activeNode?: VariationNode | null;
  boardWidth?: number;
}

function squareToPercentPos(square: string, orientation: "white" | "black"): { topPct: number; leftPct: number } | null {
  if (!square || square.length < 2) return null;
  const fileIdx = "abcdefgh".indexOf(square[0].toLowerCase());
  const rankNum = parseInt(square[1], 10);
  if (fileIdx < 0 || Number.isNaN(rankNum) || rankNum < 1 || rankNum > 8) return null;
  const col = orientation === "white" ? fileIdx : 7 - fileIdx;
  const row = orientation === "white" ? 8 - rankNum : rankNum - 1;
  return {
    topPct: row * 12.5,
    leftPct: col * 12.5,
  };
}

export const AnalysisBoard: React.FC<AnalysisBoardProps> = React.memo(({
  fen,
  orientation,
  boardThemeId,
  pieceThemeId,
  onMoveAttempt,
  onFlip,
  onNavigate,
  onReset,
  onToggleEngine,
  onHint,
  arrows = [],
  highlightSquares = [],
  lastMoveUci,
  moveAnalysis,
  showClassification = true,
  interactive = true,
  showPlayback = true,
  boardWidth = 520,
}) => {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string } | null>(null);

  const theme = BOARD_THEMES.find((t) => t.id === boardThemeId) || BOARD_THEMES[0];
  const pieceTheme = PIECE_THEMES.find((p) => p.id === pieceThemeId) || PIECE_THEMES[0];

  useEffect(() => {
    setSelectedSquare(null);
  }, [fen]);

  useEffect(() => {
    if (!autoPlaying) return;
    const timer = window.setInterval(() => {
      onNavigate("next");
    }, 1100);
    return () => window.clearInterval(timer);
  }, [autoPlaying, onNavigate]);

  // Keyboard shortcuts when focus is not inside an input/textarea
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setAutoPlaying(false);
        onNavigate("prev");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setAutoPlaying(false);
        onNavigate("next");
      } else if (e.key === "Home") {
        e.preventDefault();
        setAutoPlaying(false);
        onNavigate("first");
      } else if (e.key === "End") {
        e.preventDefault();
        setAutoPlaying(false);
        onNavigate("last");
      } else if (e.key.toLowerCase() === "f") {
        onFlip();
      } else if (e.key === " " && onToggleEngine) {
        e.preventDefault();
        onToggleEngine();
      } else if (e.key.toLowerCase() === "h" && onHint) {
        onHint();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onNavigate, onFlip, onToggleEngine, onHint]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};
    if (lastMoveUci && lastMoveUci.length >= 4) {
      const from = lastMoveUci.slice(0, 2);
      const to = lastMoveUci.slice(2, 4);
      styles[from] = { backgroundColor: theme.highlight };
      styles[to] = { backgroundColor: theme.highlight };
    }
    if (highlightSquares && highlightSquares.length > 0) {
      for (const sq of highlightSquares) {
        if (!sq || sq.length < 2) continue;
        styles[sq.slice(0, 2)] = {
          backgroundColor: "rgba(245, 158, 11, 0.42)",
          boxShadow: "inset 0 0 0 3px rgba(245, 158, 11, 0.95)",
        };
      }
    }
    if (selectedSquare) {
      styles[selectedSquare] = { backgroundColor: "rgba(56, 189, 248, 0.45)" };
      try {
        const chess = new Chess(fen);
        const moves = chess.moves({ square: selectedSquare as Square, verbose: true });
        for (const m of moves) {
          styles[m.to] = {
            background: m.captured
              ? "radial-gradient(circle, transparent 55%, rgba(59, 116, 166, 0.62) 56%)"
              : "radial-gradient(circle, rgba(59, 116, 166, 0.62) 22%, transparent 24%)",
          };
        }
      } catch {
        // ignore invalid fen
      }
    }
    try {
      const chess = new Chess(fen);
      if (chess.inCheck()) {
        const board = chess.board();
        const turn = chess.turn();
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (p && p.type === "k" && p.color === turn) {
              const sq = `${"abcdefgh"[c]}${8 - r}`;
              styles[sq] = {
                background: "radial-gradient(circle, rgba(239, 68, 68, 0.85), rgba(239, 68, 68, 0.2))",
              };
            }
          }
        }
      }
    } catch {
      // ignore
    }
    return styles;
  }, [fen, lastMoveUci, highlightSquares, selectedSquare, theme.highlight]);

  const tryMove = (from: string, to: string): boolean => {
    if (!interactive) return false;
    try {
      const chess = new Chess(fen);
      const legal = chess.moves({ square: from as Square, verbose: true });
      const promoCandidate = legal.find((m) => m.to === to && m.promotion);
      if (promoCandidate) {
        setPendingPromo({ from, to });
        return false;
      }
    } catch {
      return false;
    }
    const ok = onMoveAttempt(from, to);
    setSelectedSquare(null);
    return ok;
  };

  const clsMeta = moveAnalysis ? CLASSIFICATION_META[moveAnalysis.classification] : null;
  const destSquare = moveAnalysis?.uci?.slice(2, 4) || lastMoveUci?.slice(2, 4) || "";
  const badgePos = clsMeta && destSquare ? squareToPercentPos(destSquare, orientation) : null;

  const uniqueArrows = useMemo(() => {
    const seen = new Set<string>();
    const out: Arrow[] = [];
    for (const a of arrows) {
      if (!a?.startSquare || !a?.endSquare || a.startSquare === a.endSquare) continue;
      const key = `${a.startSquare}-${a.endSquare}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(a);
    }
    return out;
  }, [arrows]);

  return (
    <div className="flex flex-col items-center gap-2 w-full max-w-full min-w-0 px-2 sm:px-0">
      <div
        className={`relative rounded-md overflow-hidden border border-white/10 select-none w-full max-w-full aspect-square ${
          interactive ? "touch-none" : "touch-pan-y"
        }`}
        style={{
          maxWidth: boardWidth,
          touchAction: interactive ? "none" : "pan-y",
          filter: pieceTheme.filter !== "none" ? pieceTheme.filter : undefined,
        }}
      >
        <Chessboard
          options={{
            position: fen,
            boardOrientation: orientation,
            allowDragging: interactive,
            allowDrawingArrows: true,
            arrows: uniqueArrows,
            squareStyles,
            darkSquareStyle: { backgroundColor: theme.dark },
            lightSquareStyle: { backgroundColor: theme.light },
            darkSquareNotationStyle: {
              fontSize: boardWidth <= 420 ? "7.5px" : "9px",
              lineHeight: boardWidth <= 420 ? 0.9 : 1,
              fontWeight: 600,
              padding: boardWidth <= 420 ? "0px 1px" : "1px 2px",
            },
            lightSquareNotationStyle: {
              fontSize: boardWidth <= 420 ? "7.5px" : "9px",
              lineHeight: boardWidth <= 420 ? 0.9 : 1,
              fontWeight: 600,
              padding: boardWidth <= 420 ? "0px 1px" : "1px 2px",
            },
            animationDurationInMs: 180,
            onPieceDrop: ({ sourceSquare, targetSquare }) => {
              if (!targetSquare || sourceSquare === targetSquare) return false;
              return tryMove(sourceSquare, targetSquare);
            },
            onSquareClick: ({ square }) => {
              if (!interactive) return;
              if (selectedSquare && selectedSquare !== square) {
                const moved = tryMove(selectedSquare, square);
                if (moved) return;
              }
              try {
                const chess = new Chess(fen);
                const piece = chess.get(square as Square);
                if (piece && piece.color === chess.turn()) {
                  setSelectedSquare(square === selectedSquare ? null : square);
                } else {
                  setSelectedSquare(null);
                }
              } catch {
                setSelectedSquare(null);
              }
            },
          }}
        />

        {showClassification && clsMeta && moveAnalysis && badgePos && (
          <div
            className="absolute z-10 pointer-events-none flex items-center justify-center"
            style={{
              top: `calc(${badgePos.topPct}% + 2px)`,
              left: `calc(${badgePos.leftPct}% + 12.5% - 21px)`,
            }}
            title={`${moveAnalysis.san} — ${clsMeta.label}`}
          >
            <ClassificationBadge
              classification={moveAnalysis.classification}
              size="board"
              title={`${moveAnalysis.san} — ${clsMeta.label}`}
            />
          </div>
        )}

        {pendingPromo && (
          <div className="absolute inset-0 bg-black/75 flex items-center justify-center z-20">
            <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 text-center">
              <div className="text-xs font-medium text-slate-200 mb-3">Choose Promotion</div>
              <div className="flex gap-1.5">
                {[
                  { code: "q", label: "Queen" },
                  { code: "r", label: "Rook" },
                  { code: "b", label: "Bishop" },
                  { code: "n", label: "Knight" },
                ].map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => {
                      onMoveAttempt(pendingPromo.from, pendingPromo.to, p.code);
                      setPendingPromo(null);
                      setSelectedSquare(null);
                    }}
                    className="h-8 px-3 rounded-md bg-slate-800 hover:bg-[#3B74A6] text-xs font-medium transition-colors cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPendingPromo(null)}
                className="mt-2.5 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {showPlayback && (
        <div
          className="flex flex-wrap items-center justify-between gap-1.5 w-full max-w-full min-w-0 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800"
          style={{ maxWidth: boardWidth }}
        >
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                setAutoPlaying(false);
                onNavigate("first");
              }}
              aria-label="First move"
              title="First move (Home)"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronFirst className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoPlaying(false);
                onNavigate("prev");
              }}
              aria-label="Previous move"
              title="Previous move (←)"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setAutoPlaying((v) => !v)}
              aria-label={autoPlaying ? "Pause auto-play" : "Auto-play moves"}
              title="Auto-play moves"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              {autoPlaying ? <Pause className="w-4 h-4 text-emerald-400" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoPlaying(false);
                onNavigate("next");
              }}
              aria-label="Next move"
              title="Next move (→)"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoPlaying(false);
                onNavigate("last");
              }}
              aria-label="Last move"
              title="Last move (End)"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLast className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            {onHint && (
              <button
                type="button"
                onClick={onHint}
                title="Show Best Move Hint (H)"
                className="h-7 px-2.5 rounded-md bg-amber-500/12 border border-amber-500/25 hover:bg-amber-500/20 text-amber-300 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                Hint
              </button>
            )}
            <button
              type="button"
              onClick={onFlip}
              aria-label="Flip board"
              title="Flip Board (F)"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <FlipVertical2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoPlaying(false);
                if (onReset) onReset();
                else onNavigate("first");
              }}
              aria-label={onReset ? "Reset board and clear moves" : "Reset to start"}
              title={onReset ? "Reset board & clear moves" : "Reset to start"}
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
