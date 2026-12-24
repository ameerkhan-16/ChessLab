import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Settings, Star, Trophy } from "lucide-react";
import { Arrow } from "react-chessboard";
import { apiRequest } from "../../lib/api";
import {
  getPuzzleResumeState,
  getPuzzleStarsMap,
  getSolvedPuzzleIds,
  markPuzzlePending,
  savePuzzleResumeState,
  StarCount,
} from "../../lib/offlineStorage";
import { PuzzleSolveWorkspace } from "./PuzzleSolveWorkspace";
import {
  DIFFICULTY_OPTIONS,
  MiniStars,
  MODE_THEME_OPTIONS,
  PUZZLE_PAGE_SIZE,
  PuzzleFeedback,
  useMoveHistoryNav,
} from "./trainingShared";

interface BrowsePuzzlesPanelProps {
  puzzleSolveActive: boolean;
  setPuzzleSolveActive: (v: boolean) => void;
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

export const BrowsePuzzlesPanel: React.FC<BrowsePuzzlesPanelProps> = ({
  puzzleSolveActive,
  setPuzzleSolveActive,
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
  const initialResume = useMemo(() => getPuzzleResumeState(), []);
  const [genStatusFilter, setGenStatusFilter] = useState<"all" | "pending" | "unsolved" | "solved">(
    initialResume?.statusFilter ?? "all"
  );
  const [generalPuzzles, setGeneralPuzzles] = useState<any[]>([]);
  const [genIdx, setGenIdx] = useState(initialResume?.genIdx ?? 0);
  const [genPage, setGenPage] = useState(() => Math.floor((initialResume?.genIdx ?? 0) / PUZZLE_PAGE_SIZE));
  const [genTier, setGenTier] = useState<string>(initialResume?.tier ?? "all");
  const [genModeTheme, setGenModeTheme] = useState<string>(initialResume?.modeTheme ?? "all");
  const [genSide, setGenSide] = useState<"all" | "white" | "black">(initialResume?.side ?? "all");
  const restoredResumeRef = useRef<boolean>(false);

  const [genFen, setGenFen] = useState<string | null>(null);
  const [genSolved, setGenSolved] = useState(false);
  const [genStepIdx, setGenStepIdx] = useState(0);
  const [genLastUci, setGenLastUci] = useState<string | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genFeedback, setGenFeedback] = useState<PuzzleFeedback | null>(null);
  const [genArrows, setGenArrows] = useState<Arrow[]>([]);
  const [genHighlightSqs, setGenHighlightSqs] = useState<string[]>([]);
  const [genUsedHint, setGenUsedHint] = useState(false);
  const [genUsedShowMove, setGenUsedShowMove] = useState(false);

  useEffect(() => {
    const qs = new URLSearchParams();
    if (genTier !== "all") qs.set("tier", genTier);
    if (genSide !== "all") qs.set("side", genSide);
    if (genModeTheme.startsWith("mate:")) {
      qs.set("mate_in", genModeTheme.slice(5));
    } else if (genModeTheme.startsWith("theme:")) {
      qs.set("theme", genModeTheme.slice(6));
    }
    apiRequest<any[]>(`/api/training/general-puzzles?${qs.toString()}`)
      .then((list) => {
        setGeneralPuzzles(list);
        const nextSolved = new Set(getSolvedPuzzleIds());
        const nextStars = { ...getPuzzleStarsMap() };
        let solvedChanged = false;
        let starsChanged = false;
        for (const item of list) {
          if (item.puzzle_key && item.solved_count > 0 && !nextSolved.has(item.puzzle_key)) {
            nextSolved.add(item.puzzle_key);
            solvedChanged = true;
          }
          if (item.puzzle_key && item.best_stars >= 1 && item.best_stars > (nextStars[item.puzzle_key] || 0)) {
            nextStars[item.puzzle_key] = Math.min(3, Math.round(item.best_stars)) as StarCount;
            starsChanged = true;
          }
        }
        if (solvedChanged) setSolvedIds(nextSolved);
        if (starsChanged) setPuzzleStarsMap(nextStars);

        let startIdx = 0;
        if (!restoredResumeRef.current) {
          restoredResumeRef.current = true;
          const saved = getPuzzleResumeState();
          if (saved?.genPuzzleKey) {
            const foundIdx = list.findIndex((x) => x.puzzle_key === saved.genPuzzleKey);
            if (foundIdx >= 0) startIdx = foundIdx;
            else if (saved.genIdx >= 0 && saved.genIdx < list.length) startIdx = saved.genIdx;
          } else if (saved && saved.genIdx >= 0 && saved.genIdx < list.length) {
            startIdx = saved.genIdx;
          }
        }
        setGenIdx(startIdx);
        setGenPage(Math.floor(startIdx / PUZZLE_PAGE_SIZE));
        setGenFen(list[startIdx]?.fen || null);
        setGenSolved(false);
        setGenStepIdx(0);
        setGenLastUci(null);
        setGenFeedback(null);
        setGenArrows([]);
        setGenHighlightSqs([]);
        setGenUsedHint(false);
        setGenUsedShowMove(false);
      })
      .catch(() => {});
  }, [genModeTheme, genTier, genSide]);

  useEffect(() => {
    if (!generalPuzzles.length) return;
    setGenPage(Math.floor(genIdx / PUZZLE_PAGE_SIZE));
    savePuzzleResumeState({
      tier: genTier,
      modeTheme: genModeTheme,
      side: genSide,
      statusFilter: genStatusFilter,
      genIdx,
      genPuzzleKey: generalPuzzles[genIdx]?.puzzle_key,
    });
  }, [genTier, genModeTheme, genSide, genStatusFilter, genIdx, generalPuzzles]);

  const currentGeneral = generalPuzzles[genIdx] || null;
  const genNav = useMoveHistoryNav(currentGeneral?.puzzle_key, genFen || currentGeneral?.fen);

  const openGeneralPuzzleAt = (idx: number) => {
    const target = generalPuzzles[idx];
    if (!target) return;
    setGenIdx(idx);
    setGenFen(target.fen || null);
    setGenSolved(false);
    setGenStepIdx(0);
    setGenLastUci(null);
    setGenFeedback(null);
    setGenArrows([]);
    setGenHighlightSqs([]);
    setGenUsedHint(false);
    setGenUsedShowMove(false);
    setPuzzleSolveActive(true);
  };

  if (puzzleSolveActive) {
    return (
      <div className="space-y-2.5">
        <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex items-center gap-2 text-xs cl-safe-top">
          <button
            type="button"
            onClick={() => {
              if (currentGeneral?.puzzle_key && !genSolved && (genUsedHint || genUsedShowMove || genFeedback)) {
                setPendingIds(markPuzzlePending(currentGeneral.puzzle_key));
              }
              setPuzzleSolveActive(false);
            }}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium shrink-0 cursor-pointer"
          >
            ← Puzzles
          </button>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-white text-sm truncate">
              {currentGeneral?.title || "Tactical Puzzle"}
            </div>
            <div className="text-[11px] text-slate-400 font-mono truncate">
              #{genIdx + 1}/{generalPuzzles.length} • {currentGeneral?.rating || "—"} •{" "}
              {currentGeneral?.side_to_move || "white"} to move
              {puzzleStreak > 0 ? ` • 🔥 ${puzzleStreak}` : ""}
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
          puzzle={currentGeneral}
          list={generalPuzzles}
          idx={genIdx}
          setIdx={setGenIdx}
          fen={genFen}
          setFen={setGenFen}
          solved={genSolved}
          setSolved={setGenSolved}
          busy={genBusy}
          setBusy={setGenBusy}
          stepIdx={genStepIdx}
          setStepIdx={setGenStepIdx}
          lastUci={genLastUci}
          setLastUci={setGenLastUci}
          fb={genFeedback}
          setFb={setGenFeedback}
          arrows={genArrows}
          setArrows={setGenArrows}
          highlightSqs={genHighlightSqs}
          setHighlightSqs={setGenHighlightSqs}
          usedHint={genUsedHint}
          setUsedHint={setGenUsedHint}
          usedShowMove={genUsedShowMove}
          setUsedShowMove={setGenUsedShowMove}
          moveNav={genNav}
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

  const isItemSolved = (p: any) =>
    Boolean(
      (p.puzzle_key && (puzzleStarsMap[p.puzzle_key] || 0) > 0) ||
        (p.best_stars || 0) > 0 ||
        solvedIds.has(p.puzzle_key) ||
        p.solved_count > 0
    );
  const isItemPending = (p: any) =>
    Boolean(
      p.puzzle_key &&
        !isItemSolved(p) &&
        (pendingIds.has(p.puzzle_key) || (p.attempts > 0 && p.solved_count === 0))
    );

  const indexedList = generalPuzzles.map((p, idx) => ({ p, idx }));
  const pendingEntries = indexedList.filter(({ p }) => isItemPending(p));
  const statusFiltered = indexedList.filter(({ p }) => {
    if (genStatusFilter === "pending") return isItemPending(p);
    if (genStatusFilter === "solved") return isItemSolved(p);
    if (genStatusFilter === "unsolved") return !isItemSolved(p);
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(statusFiltered.length / PUZZLE_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(genPage, totalPages - 1));
  const pageStart = safePage * PUZZLE_PAGE_SIZE;
  const pageItems = statusFiltered.slice(pageStart, pageStart + PUZZLE_PAGE_SIZE);
  const totalCatalog = puzzleMeta?.total || generalPuzzles.length || 1;
  const journeyPct = Math.min(100, (journeyStats.solvedCount / Math.max(1, totalCatalog)) * 100);
  const filteredSolvedCount = indexedList.filter(({ p }) => isItemSolved(p)).length;

  return (
    <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-3">
      <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-semibold text-white">
            <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Puzzle Journey</span>
            <span className="font-mono text-amber-300 inline-flex items-center gap-1">
              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
              {journeyStats.totalStars}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-300">
            <span>Solved {journeyStats.solvedCount}/{totalCatalog}</span>
            {pendingEntries.length > 0 && (
              <span className="text-amber-300">Pending {pendingEntries.length}</span>
            )}
            {puzzleStreak > 0 && <span className="text-amber-300">🔥 {puzzleStreak}</span>}
            <span className="text-amber-300">3★:{journeyStats.threeStars}</span>
            <span className="text-sky-300">2★:{journeyStats.twoStars}</span>
            <span className="text-slate-400">1★:{journeyStats.oneStar}</span>
          </div>
        </div>
        <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${journeyPct}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {currentGeneral && (
            <button
              type="button"
              onClick={() => openGeneralPuzzleAt(genIdx)}
              className="h-8 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              Resume Puzzle #{genIdx + 1} ({currentGeneral.rating})
            </button>
          )}
          {pendingEntries.length > 0 && (
            <button
              type="button"
              onClick={() => openGeneralPuzzleAt(pendingEntries[0].idx)}
              className="h-8 px-3 rounded-md bg-amber-500/15 border border-amber-500/35 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold cursor-pointer"
            >
              Resume Pending ({pendingEntries.length})
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={genTier}
            onChange={(e) => {
              setGenTier(e.target.value);
              setGenPage(0);
            }}
            aria-label="Puzzle Difficulty"
            className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 font-medium"
          >
            {DIFFICULTY_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            value={genModeTheme}
            onChange={(e) => {
              setGenModeTheme(e.target.value);
              setGenPage(0);
            }}
            aria-label="Puzzle Mode or Theme"
            className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 font-medium"
          >
            {MODE_THEME_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <div className="cl-tab-group text-[11px]" role="group" aria-label="Side to move filter">
            {(
              [
                { id: "all", label: "All" },
                { id: "white", label: "White" },
                { id: "black", label: "Black" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setGenSide(opt.id);
                  setGenPage(0);
                }}
                className={`h-6 px-2 rounded font-medium cursor-pointer whitespace-nowrap ${
                  genSide === opt.id ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="cl-tab-group text-[11px]" role="group" aria-label="Status filter">
            {(
              [
                { id: "all", label: "All" },
                { id: "pending", label: `Pending (${pendingEntries.length})` },
                { id: "unsolved", label: "Unsolved" },
                { id: "solved", label: "Solved" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setGenStatusFilter(opt.id);
                  setGenPage(0);
                }}
                className={`h-6 px-2 rounded font-medium cursor-pointer whitespace-nowrap ${
                  genStatusFilter === opt.id
                    ? "bg-emerald-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <span className="text-xs font-mono text-slate-400">
          {filteredSolvedCount}/{generalPuzzles.length} solved
        </span>
      </div>

      {statusFiltered.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-400 rounded-lg bg-slate-950 border border-slate-800">
          {genStatusFilter === "pending"
            ? "No pending puzzles right now — unfinished, hinted, or missed puzzles appear here automatically."
            : "No puzzles match your current filters."}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="font-medium text-slate-300">
              Tap any puzzle to solve ({pageStart + 1}–{Math.min(pageStart + PUZZLE_PAGE_SIZE, statusFiltered.length)} of {statusFiltered.length})
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-1 font-mono">
                <button
                  type="button"
                  onClick={() => setGenPage((p) => Math.max(0, p - 1))}
                  disabled={safePage === 0}
                  className="h-6 px-2 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  ←
                </button>
                <span>
                  {safePage + 1}/{totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setGenPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={safePage >= totalPages - 1}
                  className="h-6 px-2 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  →
                </button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-10 gap-1.5 pr-1">
            {pageItems.map(({ p, idx: i }) => {
              const earnedStars = (p.puzzle_key ? puzzleStarsMap[p.puzzle_key] : 0) || p.best_stars || 0;
              const isSolvedItem = isItemSolved(p);
              const isPendingItem = isItemPending(p);
              const isActiveItem = i === genIdx;
              return (
                <button
                  key={p.puzzle_key || i}
                  type="button"
                  onClick={() => openGeneralPuzzleAt(i)}
                  title={`${p.title} (${p.rating})${earnedStars ? ` • ${earnedStars}★` : isPendingItem ? " • Pending" : isSolvedItem ? " • Solved" : ""}`}
                  className={`px-1.5 py-2 rounded-md border text-[10.5px] font-mono flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                    isActiveItem
                      ? "bg-emerald-600 border-emerald-500 text-white"
                      : isSolvedItem
                      ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-300"
                      : isPendingItem
                      ? "bg-amber-500/12 border-amber-500/40 text-amber-300"
                      : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <span className="leading-none flex items-center gap-0.5">
                    #{i + 1}
                    {isSolvedItem && earnedStars === 0 && <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />}
                  </span>
                  <span className="leading-none text-[9px] opacity-80">{p.rating}</span>
                  {earnedStars > 0 ? (
                    <MiniStars count={earnedStars} />
                  ) : isPendingItem ? (
                    <span className="text-[8.5px] text-amber-300 font-sans font-semibold">Pending</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
