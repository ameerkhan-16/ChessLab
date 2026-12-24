import React, { useEffect, useMemo, useState } from "react";
import { Brain, Calendar, Grid2x2Check, Radio, Target, Trophy } from "lucide-react";
import { apiRequest } from "../lib/api";
import {
  getPendingPuzzleIds,
  getPuzzleJourneyStats,
  getPuzzleStarsMap,
  getPuzzleStreak,
  getSolvedPuzzleIds,
  setPuzzleStreak as persistPuzzleStreak,
  StarCount,
} from "../lib/offlineStorage";
import { useResponsiveBoardSize } from "../lib/useResponsiveBoardSize";
import { useAppStore } from "../store/useAppStore";
import { WorkspaceSettingsSheet } from "./WorkspaceSettingsSheet";
import { BrowsePuzzlesPanel } from "./training/BrowsePuzzlesPanel";
import { DailyPuzzlePanel } from "./training/DailyPuzzlePanel";
import { GuessMovePanel } from "./training/GuessMovePanel";
import { LiveBroadcastPanel } from "./training/LiveBroadcastPanel";
import { PatternTrainerPanel } from "./training/PatternTrainerPanel";
import { PersonalPuzzlesPanel } from "./training/PersonalPuzzlesPanel";
import { TrainingMode } from "./training/trainingShared";

export const TrainingView: React.FC = () => {
  const { games, boardThemeId, pieceThemeId, engineSettings, setInWorkspace, pushToast } = useAppStore();
  const boardSize = useResponsiveBoardSize(460, 285);

  const [mode, setMode] = useState<TrainingMode>("daily");
  const [puzzleSolveActive, setPuzzleSolveActive] = useState(false);
  const [modeSettingsOpen, setModeSettingsOpen] = useState(false);
  const [puzzleMeta, setPuzzleMeta] = useState<any>(null);

  const [solvedIds, setSolvedIds] = useState<Set<string>>(() => getSolvedPuzzleIds());
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => getPendingPuzzleIds());
  const [puzzleStarsMap, setPuzzleStarsMap] = useState<Record<string, StarCount>>(() => getPuzzleStarsMap());
  const [puzzleStreak, setPuzzleStreakState] = useState<number>(() => getPuzzleStreak());

  useEffect(() => {
    setInWorkspace(puzzleSolveActive && (mode === "general" || mode === "daily"));
    return () => setInWorkspace(false);
  }, [puzzleSolveActive, mode, setInWorkspace]);

  useEffect(() => {
    apiRequest("/api/training/puzzles-meta").then(setPuzzleMeta).catch(() => {});
  }, []);

  const bumpStreak = (won: boolean) => {
    setPuzzleStreakState((prev) => {
      const next = won ? prev + 1 : 0;
      persistPuzzleStreak(next);
      return next;
    });
  };

  const journeyStats = useMemo(
    () => getPuzzleJourneyStats(puzzleStarsMap, solvedIds),
    [puzzleStarsMap, solvedIds]
  );

  const tabs: Array<{ id: TrainingMode; label: string; icon: React.ReactNode }> = [
    { id: "daily", label: "Daily Puzzle", icon: <Calendar className="w-3.5 h-3.5" /> },
    { id: "general", label: "Tactical Puzzles", icon: <Trophy className="w-3.5 h-3.5" /> },
    { id: "patterns", label: "Checkmate Patterns", icon: <Grid2x2Check className="w-3.5 h-3.5" /> },
    { id: "personal", label: "My Mistakes", icon: <Brain className="w-3.5 h-3.5" /> },
    { id: "guess_move", label: "Guess the Move", icon: <Target className="w-3.5 h-3.5" /> },
    { id: "live", label: "Live Broadcasts", icon: <Radio className="w-3.5 h-3.5" /> },
  ];

  const isSolvingIsolated = puzzleSolveActive && (mode === "daily" || mode === "general");

  return (
    <div className="space-y-3">
      {!isSolvingIsolated && (
        <div className="cl-tab-group flex-wrap">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setMode(t.id);
                setPuzzleSolveActive(false);
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === t.id ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      )}

      {mode === "daily" && (
        <DailyPuzzlePanel
          puzzleSolveActive={puzzleSolveActive}
          setPuzzleSolveActive={setPuzzleSolveActive}
          onBrowseGeneral={() => setMode("general")}
          onOpenSettings={() => setModeSettingsOpen(true)}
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
      )}

      {mode === "general" && (
        <BrowsePuzzlesPanel
          puzzleSolveActive={puzzleSolveActive}
          setPuzzleSolveActive={setPuzzleSolveActive}
          onOpenSettings={() => setModeSettingsOpen(true)}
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
      )}

      {mode === "patterns" && (
        <PatternTrainerPanel
          boardSize={boardSize}
          boardThemeId={boardThemeId}
          pieceThemeId={pieceThemeId}
        />
      )}

      {mode === "personal" && (
        <PersonalPuzzlesPanel
          boardSize={boardSize}
          boardThemeId={boardThemeId}
          pieceThemeId={pieceThemeId}
          engineSettings={engineSettings}
          pushToast={pushToast}
        />
      )}

      {mode === "guess_move" && (
        <GuessMovePanel
          games={games}
          boardSize={boardSize}
          boardThemeId={boardThemeId}
          pieceThemeId={pieceThemeId}
        />
      )}

      {mode === "live" && (
        <LiveBroadcastPanel
          boardSize={boardSize}
          boardThemeId={boardThemeId}
          pieceThemeId={pieceThemeId}
          engineSettings={engineSettings}
        />
      )}

      <WorkspaceSettingsSheet
        open={modeSettingsOpen}
        onClose={() => setModeSettingsOpen(false)}
        title="Puzzle Settings"
        voiceChannel="coach"
      />
    </div>
  );
};
