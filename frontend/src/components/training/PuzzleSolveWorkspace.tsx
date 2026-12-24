import React from "react";
import { Chess } from "chess.js";
import { CheckCircle2, Eye, Lightbulb, RotateCcw, Star, Trophy } from "lucide-react";
import { Arrow } from "react-chessboard";
import { getOrientationSides } from "../../lib/material";
import { markPuzzlePending, StarCount } from "../../lib/offlineStorage";
import { buildPieceOnlyHint, calcPuzzleStars } from "../../lib/textUtils";
import { AnalysisBoard } from "../AnalysisBoard";
import { CapturedMaterialStrip } from "../CapturedMaterialStrip";
import { OfflineCoachBubble } from "../OfflineCoachBubble";
import {
  attemptCuratedPuzzle,
  getPuzzleLine,
  getSanForUci,
  MiniStars,
  PuzzleFeedback,
  useMoveHistoryNav,
} from "./trainingShared";

interface PuzzleSolveWorkspaceProps {
  puzzle: any;
  list: any[];
  idx: number;
  setIdx: (n: number) => void;
  fen: string | null;
  setFen: (f: string | null) => void;
  solved: boolean;
  setSolved: (v: boolean) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  stepIdx: number;
  setStepIdx: (n: number) => void;
  lastUci: string | null;
  setLastUci: (u: string | null) => void;
  fb: PuzzleFeedback | null;
  setFb: (v: PuzzleFeedback | null) => void;
  arrows: Arrow[];
  setArrows: (a: Arrow[]) => void;
  highlightSqs: string[];
  setHighlightSqs: (s: string[]) => void;
  usedHint: boolean;
  setUsedHint: (v: boolean) => void;
  usedShowMove: boolean;
  setUsedShowMove: (v: boolean) => void;
  moveNav?: ReturnType<typeof useMoveHistoryNav>;
  boardSize: number;
  boardThemeId: string;
  pieceThemeId: string;
  puzzleMeta: any;
  puzzleStreak: number;
  solvedIds: Set<string>;
  pendingIds: Set<string>;
  puzzleStarsMap: Record<string, StarCount>;
  journeyStats: { totalStars: number; threeStars: number; twoStars: number; oneStar: number; solvedCount: number };
  bumpStreak: (won: boolean) => void;
  setPendingIds: (ids: Set<string>) => void;
  setSolvedIds: (ids: Set<string>) => void;
  setPuzzleStarsMap: (map: Record<string, StarCount>) => void;
}

export const PuzzleSolveWorkspace: React.FC<PuzzleSolveWorkspaceProps> = (opts) => {
  const p = opts.puzzle;
  const line = getPuzzleLine(p);
  const totalPlayerMoves = Math.max(1, Math.ceil(line.length / 2));
  const currentStepMove = Math.min(totalPlayerMoves, Math.floor(opts.stepIdx / 2) + 1);
  const liveCurrentFen = opts.fen || p?.fen || new Chess().fen();
  const currentFen = opts.moveNav ? opts.moveNav.activeFen : liveCurrentFen;

  const coachHeadline = opts.fb?.headline
    ? opts.fb.headline
    : p
    ? `${p.title} (${p.rating})`
    : "No puzzles match filter";
  const coachMessage = opts.fb?.text
    ? opts.fb.text
    : p
    ? `${p.hint_prompt || `${p.side_to_move} to move — find the best tactical sequence.`} ${
        totalPlayerMoves > 1 ? `(${totalPlayerMoves}-move sequence)` : ""
      }`
    : "Try selecting a different difficulty, theme, or side to move.";

  const resetAssistState = () => {
    opts.setArrows([]);
    opts.setHighlightSqs([]);
    opts.setUsedHint(false);
    opts.setUsedShowMove(false);
  };

  const goNext = () => {
    if (!opts.list.length) return;
    const nextIdx = (opts.idx + 1) % opts.list.length;
    opts.setIdx(nextIdx);
    opts.setFen(opts.list[nextIdx]?.fen || null);
    opts.setSolved(false);
    opts.setStepIdx(0);
    opts.setLastUci(null);
    opts.setFb(null);
    resetAssistState();
  };

  const goPrev = () => {
    if (!opts.list.length) return;
    const prevIdx = (opts.idx - 1 + opts.list.length) % opts.list.length;
    opts.setIdx(prevIdx);
    opts.setFen(opts.list[prevIdx]?.fen || null);
    opts.setSolved(false);
    opts.setStepIdx(0);
    opts.setLastUci(null);
    opts.setFb(null);
    resetAssistState();
  };

  const doPieceHint = () => {
    if (!p) return;
    const nextUci = line[opts.stepIdx] || p.best_move_uci;
    if (!nextUci || nextUci.length < 2) return;
    const fromSq = nextUci.slice(0, 2);
    if (p.puzzle_key && !opts.solved) {
      opts.setPendingIds(markPuzzlePending(p.puzzle_key));
    }
    opts.setArrows([]);
    opts.setHighlightSqs([fromSq]);
    opts.setUsedHint(true);
    const nudge = buildPieceOnlyHint(currentFen, fromSq);
    opts.setFb({
      solved: false,
      headline: "Piece Hint (2★ max)",
      text: `${nudge}. Find its strongest forcing move!`,
    });
  };

  const doShowMove = () => {
    if (!p) return;
    const nextUci = line[opts.stepIdx] || p.best_move_uci;
    if (!nextUci || nextUci.length < 4) return;
    const fromSq = nextUci.slice(0, 2);
    const toSq = nextUci.slice(2, 4);
    const san = getSanForUci(currentFen, nextUci);
    if (p.puzzle_key && !opts.solved) {
      opts.setPendingIds(markPuzzlePending(p.puzzle_key));
    }
    opts.setHighlightSqs([]);
    opts.setArrows([{ startSquare: fromSq, endSquare: toSq, color: "#f59e0b" }]);
    opts.setUsedShowMove(true);
    opts.setFb({
      solved: false,
      headline: `Solution Step: ${san} (1★ max)`,
      text: `Play ${san} (${fromSq} → ${toSq}) on the board to advance.`,
    });
  };

  const doRetry = () => {
    if (!p) return;
    opts.setFen(p.fen || null);
    opts.setSolved(false);
    opts.setStepIdx(0);
    opts.setLastUci(null);
    opts.setFb(null);
    resetAssistState();
  };

  const orient = (p?.side_to_move || "white") as "white" | "black";
  const { topSide, bottomSide } = getOrientationSides(orient);
  const bestEarned = (p?.puzzle_key ? opts.puzzleStarsMap[p.puzzle_key] : 0) || p?.best_stars || 0;
  const isPersistedSolved = Boolean(
    opts.solved ||
      bestEarned > 0 ||
      (p?.solved_count && p.solved_count > 0) ||
      (p?.puzzle_key && opts.solvedIds.has(p.puzzle_key)) ||
      p?.user_solved
  );
  const mateLabel = p?.mate_in ? `Mate in ${p.mate_in}` : null;
  const rawThemeLabel = (p?.theme || "").replace(/_/g, " ");
  const themeLabel =
    mateLabel && rawThemeLabel.toLowerCase().startsWith("mate in") ? null : rawThemeLabel || null;
  const activePotentialStars = calcPuzzleStars({
    usedHint: opts.usedHint,
    usedShowMove: opts.usedShowMove,
  });
  const totalCat = opts.puzzleMeta?.total || opts.list.length || 1;
  const jPct = Math.min(100, (opts.journeyStats.solvedCount / Math.max(1, totalCat)) * 100);

  return (
    <div className="grid md:grid-cols-[auto_1fr] gap-3.5 items-stretch w-full max-w-full min-w-0">
      <div className="pt-[152px] sm:pt-[136px] flex flex-col items-center gap-2 w-full max-w-full min-w-0">
        <div style={{ maxWidth: opts.boardSize }} className="relative w-full max-w-full min-w-0 space-y-1">
          <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
            <OfflineCoachBubble
              fenBefore={currentFen}
              moveUci={opts.solved ? p?.best_move_uci : undefined}
              customHeadline={coachHeadline}
              customMessage={coachMessage}
            />
          </div>
          <CapturedMaterialStrip fen={currentFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
          <AnalysisBoard
            fen={currentFen}
            orientation={orient}
            boardThemeId={opts.boardThemeId}
            pieceThemeId={opts.pieceThemeId}
            interactive={Boolean(p) && !opts.solved && !opts.busy && !opts.moveNav?.isReviewingPast}
            onMoveAttempt={(f, t, pr) =>
              attemptCuratedPuzzle({
                puzzle: p,
                currentFen: opts.fen,
                isSolved: opts.solved,
                isBusy: opts.busy,
                stepIdx: opts.stepIdx,
                from: f,
                to: t,
                promotion: pr,
                usedHint: opts.usedHint,
                usedShowMove: opts.usedShowMove,
                puzzleStreak: opts.puzzleStreak,
                solvedIds: opts.solvedIds,
                bumpStreak: opts.bumpStreak,
                setPendingIds: opts.setPendingIds,
                setSolvedIds: opts.setSolvedIds,
                setPuzzleStarsMap: opts.setPuzzleStarsMap,
                setFenFn: opts.setFen,
                setSolvedFn: opts.setSolved,
                setBusyFn: opts.setBusy,
                setStepFn: opts.setStepIdx,
                setLastUciFn: opts.setLastUci,
                setArrowsFn: opts.setArrows,
                setHighlightSqsFn: opts.setHighlightSqs,
                setFb: opts.setFb,
              })
            }
            onFlip={() => {}}
            onNavigate={(dir) => opts.moveNav?.navigate(dir)}
            arrows={opts.arrows}
            highlightSquares={opts.highlightSqs}
            lastMoveUci={opts.lastUci}
            showPlayback={true}
            boardWidth={opts.boardSize}
          />
          <CapturedMaterialStrip fen={currentFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
        </div>

        {p && (
          <div className="w-full flex flex-wrap items-center gap-1.5" style={{ maxWidth: opts.boardSize }}>
            <button
              type="button"
              onClick={doPieceHint}
              disabled={opts.solved || opts.busy}
              title="Highlight only the piece to move (no destination spoiler — up to 2★)"
              className="h-8 px-2.5 rounded-md bg-amber-500/12 border border-amber-500/25 hover:bg-amber-500/20 disabled:opacity-40 text-amber-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              Hint
            </button>
            <button
              type="button"
              onClick={doShowMove}
              disabled={opts.solved || opts.busy}
              title="Reveal the exact best move arrow & SAN (1★)"
              className="h-8 px-2.5 rounded-md bg-sky-500/12 border border-sky-500/25 hover:bg-sky-500/20 disabled:opacity-40 text-sky-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              Show Move
            </button>
            <button
              type="button"
              onClick={doRetry}
              className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry
            </button>
            {opts.list.length > 1 && (
              <div className="flex items-center gap-1 ml-auto">
                <button
                  type="button"
                  onClick={goPrev}
                  className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium cursor-pointer"
                >
                  ← Prev
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer"
                >
                  Next →
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 min-w-0 h-full">
        {p && (
          <>
            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white text-sm flex items-center gap-1.5 min-w-0">
                  {isPersistedSolved && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                  <span className="truncate">{p.title}</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300">{p.rating}</span>
                  {mateLabel && (
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300">
                      {mateLabel}
                    </span>
                  )}
                  {themeLabel && (
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-emerald-300 capitalize">
                      {themeLabel}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                <span className="capitalize">
                  {p.side_to_move} to move • Step {opts.solved ? totalPlayerMoves : currentStepMove} of{" "}
                  {totalPlayerMoves}
                </span>
                <div className="flex items-center gap-2">
                  {!opts.solved && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      Potential: <MiniStars count={activePotentialStars} />
                    </span>
                  )}
                  {bestEarned > 0 ? (
                    <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                      Best: <MiniStars count={bestEarned} size="sm" />
                    </span>
                  ) : isPersistedSolved ? (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Solved
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-2.5 flex-1 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <Trophy className="w-4 h-4 text-amber-400" />
                    Journey Progress
                  </span>
                  <span className="font-mono text-amber-300 inline-flex items-center gap-1">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    {opts.journeyStats.totalStars}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full bg-emerald-500 transition-all" style={{ width: `${jPct}%` }} />
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono">
                  <div className="p-2 rounded bg-slate-950 border border-slate-800">
                    <div className="text-[10px] text-slate-400">3★ Clean</div>
                    <div className="text-sm font-semibold text-amber-300">{opts.journeyStats.threeStars}</div>
                  </div>
                  <div className="p-2 rounded bg-slate-950 border border-slate-800">
                    <div className="text-[10px] text-slate-400">2★ Hint</div>
                    <div className="text-sm font-semibold text-sky-300">{opts.journeyStats.twoStars}</div>
                  </div>
                  <div className="p-2 rounded bg-slate-950 border border-slate-800">
                    <div className="text-[10px] text-slate-400">1★ Shown</div>
                    <div className="text-sm font-semibold text-slate-300">{opts.journeyStats.oneStar}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                  <span>Solved: <strong className="text-white font-mono">{opts.journeyStats.solvedCount}/{totalCat}</strong></span>
                  <span>Pending: <strong className="text-amber-300 font-mono">{opts.pendingIds.size}</strong></span>
                  <span>Streak: <strong className="text-emerald-400 font-mono">{opts.puzzleStreak}</strong></span>
                </div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                <strong className="text-slate-200">Star Rules:</strong> Solve with zero help for{" "}
                <span className="text-amber-300">★★★</span>, piece-only <strong>Hint</strong> for{" "}
                <span className="text-sky-300">★★☆</span>, or <strong>Show Move</strong> for{" "}
                <span className="text-slate-300">★☆☆</span>.
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
