import React, { useEffect, useState } from "react";
import { Calendar, Settings } from "lucide-react";
import { Arrow } from "react-chessboard";
import { apiRequest } from "../../lib/api";
import { StarCount } from "../../lib/offlineStorage";
import {
  formatFriendlyDate,
  formatStarsText,
  getDailyPuzzleDateLabel,
  getLocalDateString,
} from "../../lib/textUtils";
import { PuzzleSolveWorkspace } from "./PuzzleSolveWorkspace";
import { PuzzleFeedback, useMoveHistoryNav } from "./trainingShared";

interface DailyPuzzlePanelProps {
  puzzleSolveActive: boolean;
  setPuzzleSolveActive: (v: boolean) => void;
  onBrowseGeneral: () => void;
  onOpenSettings: () => void;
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

export const DailyPuzzlePanel: React.FC<DailyPuzzlePanelProps> = ({
  puzzleSolveActive,
  setPuzzleSolveActive,
  onBrowseGeneral,
  onOpenSettings,
  boardSize,
  boardThemeId,
  pieceThemeId,
  puzzleMeta,
  puzzleStreak,
  solvedIds,
  pendingIds,
  puzzleStarsMap,
  journeyStats,
  bumpStreak,
  setPendingIds,
  setSolvedIds,
  setPuzzleStarsMap,
}) => {
  const [dailyPuzzle, setDailyPuzzle] = useState<any>(null);
  const [dailyHistory, setDailyHistory] = useState<any[]>([]);
  const [dailyFen, setDailyFen] = useState<string | null>(null);
  const [dailySolved, setDailySolved] = useState(false);
  const [dailyStepIdx, setDailyStepIdx] = useState(0);
  const [dailyLastUci, setDailyLastUci] = useState<string | null>(null);
  const [dailyBusy, setDailyBusy] = useState(false);
  const [dailyFeedback, setDailyFeedback] = useState<PuzzleFeedback | null>(null);
  const [dailyArrows, setDailyArrows] = useState<Arrow[]>([]);
  const [dailyHighlightSqs, setDailyHighlightSqs] = useState<string[]>([]);
  const [dailyUsedHint, setDailyUsedHint] = useState(false);
  const [dailyUsedShowMove, setDailyUsedShowMove] = useState(false);

  useEffect(() => {
    apiRequest("/api/training/daily-history")
      .then((hist) => {
        if (Array.isArray(hist)) setDailyHistory(hist);
      })
      .catch(() => {});

    apiRequest("/api/training/daily")
      .then((dp: any) => {
        setDailyPuzzle(dp);
        setDailyFen(dp?.fen || null);
        setDailySolved(false);
        setDailyStepIdx(0);
        setDailyLastUci(null);
        setDailyFeedback(null);
      })
      .catch(() => {});
  }, []);

  const dailyNav = useMoveHistoryNav(dailyPuzzle?.puzzle_key, dailyFen || dailyPuzzle?.fen);

  const openDay = (dp: any, enterSolve = false) => {
    if (!dp) return;
    setDailyPuzzle(dp);
    setDailyFen(dp.fen);
    setDailySolved(false);
    setDailyStepIdx(0);
    setDailyLastUci(null);
    setDailyFeedback(null);
    setDailyArrows([]);
    setDailyHighlightSqs([]);
    setDailyUsedHint(false);
    setDailyUsedShowMove(false);
    if (enterSolve) setPuzzleSolveActive(true);
  };

  const todayStr = getLocalDateString();
  const dailyDateLabel = getDailyPuzzleDateLabel(dailyPuzzle?.date, todayStr);
  const isViewingToday = !dailyPuzzle?.date || dailyPuzzle.date === todayStr;
  const dailyKey = dailyPuzzle?.puzzle_key;
  const viewedStars = dailyKey ? puzzleStarsMap[dailyKey] || dailyPuzzle?.best_stars || 0 : 0;
  const isViewedSolved =
    dailySolved ||
    Boolean(dailyPuzzle?.user_solved) ||
    (dailyKey ? solvedIds.has(dailyKey) : false) ||
    viewedStars > 0;

  if (puzzleSolveActive) {
    return (
      <div className="space-y-2.5">
        <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex items-center gap-2 text-xs cl-safe-top">
          <button
            type="button"
            onClick={() => setPuzzleSolveActive(false)}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium shrink-0 cursor-pointer"
          >
            ← Back
          </button>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-white text-sm truncate">
              Daily Puzzle • {dailyDateLabel}
            </div>
            <div className="text-[11px] text-slate-400 font-mono truncate">
              {dailyPuzzle?.title ? `${dailyPuzzle.title} • ` : ""}
              {dailyPuzzle?.rating || "—"} • {dailyPuzzle?.side_to_move || "white"} to move
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Puzzle Settings"
            className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
        <PuzzleSolveWorkspace
          puzzle={dailyPuzzle}
          list={dailyPuzzle ? [dailyPuzzle] : []}
          idx={0}
          setIdx={() => {}}
          fen={dailyFen}
          setFen={setDailyFen}
          solved={dailySolved}
          setSolved={setDailySolved}
          busy={dailyBusy}
          setBusy={setDailyBusy}
          stepIdx={dailyStepIdx}
          setStepIdx={setDailyStepIdx}
          lastUci={dailyLastUci}
          setLastUci={setDailyLastUci}
          fb={dailyFeedback}
          setFb={setDailyFeedback}
          arrows={dailyArrows}
          setArrows={setDailyArrows}
          highlightSqs={dailyHighlightSqs}
          setHighlightSqs={setDailyHighlightSqs}
          usedHint={dailyUsedHint}
          setUsedHint={setDailyUsedHint}
          usedShowMove={dailyUsedShowMove}
          setUsedShowMove={setDailyUsedShowMove}
          moveNav={dailyNav}
          boardSize={boardSize}
          boardThemeId={boardThemeId}
          pieceThemeId={pieceThemeId}
          puzzleMeta={puzzleMeta}
          puzzleStreak={puzzleStreak}
          solvedIds={solvedIds}
          pendingIds={pendingIds}
          puzzleStarsMap={puzzleStarsMap}
          journeyStats={journeyStats}
          bumpStreak={bumpStreak}
          setPendingIds={setPendingIds}
          setSolvedIds={setSolvedIds}
          setPuzzleStarsMap={setPuzzleStarsMap}
        />
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Calendar className="w-4 h-4 text-emerald-400" />
          Daily Puzzle • {dailyDateLabel}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {dailyHistory.length > 1 && (() => {
            const sorted = [...dailyHistory].sort((a, b) =>
              String(a.date || "").localeCompare(String(b.date || ""))
            );
            const curIdx = sorted.findIndex(
              (d) => d.puzzle_key === dailyPuzzle?.puzzle_key || d.date === dailyPuzzle?.date
            );
            const prevDay = curIdx > 0 ? sorted[curIdx - 1] : null;
            const nextDay = curIdx >= 0 && curIdx < sorted.length - 1 ? sorted[curIdx + 1] : null;
            return (
              <>
                <button
                  type="button"
                  disabled={!prevDay}
                  onClick={() => openDay(prevDay)}
                  className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium cursor-pointer"
                >
                  &lt; Previous Day
                </button>
                <button
                  type="button"
                  disabled={!nextDay}
                  onClick={() => openDay(nextDay)}
                  className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium cursor-pointer"
                >
                  Next Day &gt;
                </button>
              </>
            );
          })()}
          <button
            type="button"
            onClick={onBrowseGeneral}
            className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
          >
            Browse All Puzzles →
          </button>
        </div>
      </div>

      {dailyPuzzle ? (
        <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="font-semibold text-white text-sm truncate flex items-center gap-2">
              {dailyPuzzle.title}
              <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-800 text-amber-300">
                {dailyPuzzle.rating}
              </span>
            </div>
            <div className="text-slate-400 capitalize">
              {dailyPuzzle.side_to_move} to move • {(dailyPuzzle.theme || "").replace(/_/g, " ")}
              {viewedStars > 0 && (
                <span className="ml-2 text-amber-300">Best: {formatStarsText(viewedStars)}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPuzzleSolveActive(true)}
            className="h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer shrink-0"
          >
            {isViewedSolved
              ? isViewingToday
                ? "Replay Today's Puzzle"
                : "Replay Puzzle"
              : isViewingToday
              ? "Solve Today's Puzzle"
              : "Solve Puzzle"}
          </button>
        </div>
      ) : (
        <div className="text-slate-400">Loading daily puzzle…</div>
      )}

      {dailyHistory.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-800">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="font-semibold text-slate-200">
              Daily Puzzles Archive (Dec 1, 2026 → Today)
            </span>
            <span className="font-mono">{dailyHistory.length} days</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[380px] overflow-y-auto pr-1">
            {dailyHistory.map((dp) => {
              const stars = puzzleStarsMap[dp.puzzle_key] || dp.best_stars || 0;
              const solved = Boolean(dp.user_solved || solvedIds.has(dp.puzzle_key) || stars > 0);
              return (
                <button
                  key={dp.puzzle_key}
                  type="button"
                  onClick={() => openDay(dp, true)}
                  className={`p-2.5 rounded-lg border text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                    solved
                      ? "bg-emerald-500/8 border-emerald-500/35 hover:border-emerald-400"
                      : "bg-slate-950 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10.5px] text-emerald-400 shrink-0">
                        {formatFriendlyDate(dp.date)}
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.25 rounded bg-slate-800 text-amber-300 shrink-0">
                        {dp.rating}
                      </span>
                    </div>
                    <div className="font-medium text-white text-xs truncate mt-0.5">{dp.title}</div>
                    <div className="text-[10.5px] text-slate-400 capitalize truncate">
                      {dp.side_to_move} to move • {(dp.theme || "").replace(/_/g, " ")}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono shrink-0 text-emerald-300">
                    {solved ? (stars > 0 ? formatStarsText(stars) : "✓") : "Play →"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
