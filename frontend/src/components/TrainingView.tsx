import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Arrow } from "react-chessboard";
import {
  Brain,
  Calendar,
  CheckCircle2,
  Eye,
  Flame,
  Grid2x2Check,
  Lightbulb,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Star,
  Target,
  Trophy,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import { getOrientationSides } from "../lib/material";
import { explainMoveLocally } from "../lib/offlineCoach";
import {
  getPendingPuzzleIds,
  getPuzzleJourneyStats,
  getPuzzleResumeState,
  getPuzzleStarsMap,
  getPuzzleStreak,
  getSolvedPuzzleIds,
  markPuzzleIdSolved,
  markPuzzlePending,
  recordPuzzleStars,
  removePuzzlePending,
  savePuzzleResumeState,
  setPuzzleStreak as persistPuzzleStreak,
  StarCount,
} from "../lib/offlineStorage";
import { classifyMoveSound, playChessSound } from "../lib/soundAndVoice";
import { StockfishEngineClient } from "../lib/stockfishWorker";
import {
  buildPieceOnlyHint,
  calcPuzzleStars,
  formatFriendlyDate,
  formatStarsText,
  getDailyPuzzleDateLabel,
  getLocalDateString,
} from "../lib/textUtils";
import { useResponsiveBoardSize } from "../lib/useResponsiveBoardSize";
import { useAppStore } from "../store/useAppStore";

function useMoveHistoryNav(resetKey: string | number | undefined, liveFen: string | null | undefined) {
  const [state, setState] = useState<{ key: string; fens: string[]; cursor: number | null }>({
    key: String(resetKey ?? ""),
    fens: liveFen ? [liveFen] : [],
    cursor: null,
  });

  useEffect(() => {
    const k = String(resetKey ?? "");
    setState((prev) => {
      if (prev.key !== k) {
        return { key: k, fens: liveFen ? [liveFen] : [], cursor: null };
      }
      if (!liveFen) return prev;
      if (prev.fens[prev.fens.length - 1] === liveFen) return prev;
      const existingIdx = prev.fens.lastIndexOf(liveFen);
      if (existingIdx !== -1 && prev.fens.length > 1) {
        return { ...prev, fens: [...prev.fens, liveFen], cursor: null };
      }
      return { ...prev, fens: [...prev.fens, liveFen], cursor: null };
    });
  }, [resetKey, liveFen]);

  const activeFen =
    state.cursor !== null && state.fens[state.cursor]
      ? state.fens[state.cursor]
      : liveFen || state.fens[state.fens.length - 1] || new Chess().fen();

  const isReviewingPast = state.cursor !== null && state.cursor < state.fens.length - 1;

  const navigate = (dir: "first" | "prev" | "next" | "last") => {
    setState((prev) => {
      const len = prev.fens.length;
      if (len <= 1) return prev;
      const current = prev.cursor === null ? len - 1 : prev.cursor;
      let next = current;
      if (dir === "first") next = 0;
      else if (dir === "prev") next = Math.max(0, current - 1);
      else if (dir === "next") next = Math.min(len - 1, current + 1);
      else if (dir === "last") next = len - 1;
      return { ...prev, cursor: next === len - 1 ? null : next };
    });
  };

  return { activeFen, isReviewingPast, navigate, historyLength: state.fens.length };
}
import { TrainingPuzzle } from "../types/chess";
import { AnalysisBoard } from "./AnalysisBoard";
import { CapturedMaterialStrip } from "./CapturedMaterialStrip";
import { EvalBar } from "./EvalBar";
import { OfflineCoachBubble } from "./OfflineCoachBubble";
import { WorkspaceSettingsSheet } from "./WorkspaceSettingsSheet";
import {
  DIFFICULTY_OPTIONS,
  formatWrongMoveCoachNote,
  getPuzzleLine,
  getSanForUci,
  MiniStars,
  MODE_THEME_OPTIONS,
  PUZZLE_PAGE_SIZE,
  TrainingMode,
} from "./training/trainingShared";

export const TrainingView: React.FC = () => {
  const { games, boardThemeId, pieceThemeId, engineSettings, setInWorkspace, pushToast } = useAppStore();
  const boardSize = useResponsiveBoardSize(460, 285);

  const [mode, setMode] = useState<TrainingMode>("daily");
  const [puzzleSolveActive, setPuzzleSolveActive] = useState(false);
  const [modeSettingsOpen, setModeSettingsOpen] = useState(false);
  const [puzzleMeta, setPuzzleMeta] = useState<any>(null);

  useEffect(() => {
    setInWorkspace(puzzleSolveActive && (mode === "general" || mode === "daily"));
    return () => setInWorkspace(false);
  }, [puzzleSolveActive, mode, setInWorkspace]);

  // Personal SM-2 Puzzles
  const [puzzles, setPuzzles] = useState<TrainingPuzzle[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [themeFilter, setThemeFilter] = useState("all");
  const [dueOnly, setDueOnly] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [feedback, setFeedback] = useState<{ solved: boolean; text: string } | null>(null);
  const [hintArrows, setHintArrows] = useState<Arrow[]>([]);
  const [personalHighlightSqs, setPersonalHighlightSqs] = useState<string[]>([]);
  const [personalUsedHint, setPersonalUsedHint] = useState(false);
  const [personalUsedShowMove, setPersonalUsedShowMove] = useState(false);
  const [aiExplain, setAiExplain] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [practiceVsSf, setPracticeVsSf] = useState(false);
  const [practiceFen, setPracticeFen] = useState<string | null>(null);
  const [personalSolvedFen, setPersonalSolvedFen] = useState<string | null>(null);
  const [personalSolved, setPersonalSolved] = useState(false);
  const startTimeRef = useRef<number>(Date.now());

  // Daily Puzzle
  const [dailyPuzzle, setDailyPuzzle] = useState<any>(null);
  const [dailyHistory, setDailyHistory] = useState<any[]>([]);
  const [dailyFen, setDailyFen] = useState<string | null>(null);
  const [dailySolved, setDailySolved] = useState(false);
  const [dailyStepIdx, setDailyStepIdx] = useState(0);
  const [dailyLastUci, setDailyLastUci] = useState<string | null>(null);
  const [dailyBusy, setDailyBusy] = useState(false);
  const [dailyFeedback, setDailyFeedback] = useState<{ solved: boolean; headline?: string; text: string } | null>(null);
  const [dailyArrows, setDailyArrows] = useState<Arrow[]>([]);
  const [dailyHighlightSqs, setDailyHighlightSqs] = useState<string[]>([]);
  const [dailyUsedHint, setDailyUsedHint] = useState(false);
  const [dailyUsedShowMove, setDailyUsedShowMove] = useState(false);

  // Tactical Puzzles (Difficulty + Theme + White/Black filter) — resumed locally
  const initialResume = useMemo(() => getPuzzleResumeState(), []);
  const [solvedIds, setSolvedIds] = useState<Set<string>>(() => getSolvedPuzzleIds());
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => getPendingPuzzleIds());
  const [puzzleStarsMap, setPuzzleStarsMap] = useState<Record<string, StarCount>>(() => getPuzzleStarsMap());
  const [genStatusFilter, setGenStatusFilter] = useState<"all" | "pending" | "unsolved" | "solved">(
    initialResume?.statusFilter ?? "all"
  );
  const [puzzleStreak, setPuzzleStreakState] = useState<number>(() => getPuzzleStreak());
  const bumpStreak = (won: boolean) => {
    setPuzzleStreakState((prev) => {
      const next = won ? prev + 1 : 0;
      persistPuzzleStreak(next);
      return next;
    });
  };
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
  const [genFeedback, setGenFeedback] = useState<{ solved: boolean; headline?: string; text: string } | null>(null);
  const [genArrows, setGenArrows] = useState<Arrow[]>([]);
  const [genHighlightSqs, setGenHighlightSqs] = useState<string[]>([]);
  const [genUsedHint, setGenUsedHint] = useState(false);
  const [genUsedShowMove, setGenUsedShowMove] = useState(false);

  const journeyStats = useMemo(
    () => getPuzzleJourneyStats(puzzleStarsMap, solvedIds),
    [puzzleStarsMap, solvedIds]
  );

  // Guess the Move
  const [gtmSource, setGtmSource] = useState<"curated" | "personal">("curated");
  const [curatedGames, setCuratedGames] = useState<any[]>([]);
  const [gtmCuratedSlug, setGtmCuratedSlug] = useState("");
  const [gtmGameId, setGtmGameId] = useState("");
  const [gtmSide, setGtmSide] = useState<"white" | "black">("white");
  const [gtmSession, setGtmSession] = useState<any>(null);
  const [gtmIdx, setGtmIdx] = useState(0);
  const [gtmScore, setGtmScore] = useState({ right: 0, total: 0 });
  const [gtmFeedback, setGtmFeedback] = useState<string | null>(null);

  // Patterns & Checkmate Motifs
  const [patterns, setPatterns] = useState<any[]>([]);
  const [patCategory, setPatCategory] = useState<string>("all");
  const [patIdx, setPatIdx] = useState(0);
  const [patFen, setPatFen] = useState<string | null>(null);
  const [patStepIdx, setPatStepIdx] = useState(0);
  const [patLastUci, setPatLastUci] = useState<string | null>(null);
  const [patBusy, setPatBusy] = useState(false);
  const [patSolved, setPatSolved] = useState(false);
  const [patFeedback, setPatFeedback] = useState<{ solved: boolean; headline?: string; text: string } | null>(null);
  const [patArrows, setPatArrows] = useState<Arrow[]>([]);
  const [patHighlightSqs, setPatHighlightSqs] = useState<string[]>([]);

  // Live Broadcasts
  const [broadcasts, setBroadcasts] = useState<any[]>([]);
  const [broadcastSource, setBroadcastSource] = useState<string>("");
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");
  const [liveGames, setLiveGames] = useState<any[]>([]);
  const [selectedLiveGameIdx, setSelectedLiveGameIdx] = useState(0);
  const [liveMoveIdx, setLiveMoveIdx] = useState(0);
  const [liveEvalCp, setLiveEvalCp] = useState<number | null>(0);
  const [liveMate, setLiveMate] = useState<number | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const liveEngineRef = useRef<StockfishEngineClient | null>(null);

  const loadPersonal = async () => {
    const qs = new URLSearchParams();
    if (themeFilter !== "all") qs.set("theme", themeFilter);
    if (dueOnly) qs.set("due_only", "true");
    const [pList, st] = await Promise.all([
      apiRequest<TrainingPuzzle[]>(`/api/training/puzzles?${qs.toString()}`),
      apiRequest("/api/training/stats"),
    ]);
    setPuzzles(pList);
    setStats(st);
    setActiveIdx(0);
    setFeedback(null);
    setHintArrows([]);
    setPersonalHighlightSqs([]);
    setPersonalUsedHint(false);
    setPersonalUsedShowMove(false);
    setAiExplain(null);
    setPracticeVsSf(false);
    setPracticeFen(null);
    setPersonalSolvedFen(null);
    setPersonalSolved(false);
    startTimeRef.current = Date.now();
  };

  useEffect(() => {
    loadPersonal().catch(() => {});
  }, [themeFilter, dueOnly]);

  useEffect(() => {
    apiRequest("/api/training/puzzles-meta").then(setPuzzleMeta).catch(() => {});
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
    apiRequest<any[]>("/api/training/curated-games")
      .then((list) => {
        setCuratedGames(list);
        if (list[0]) setGtmCuratedSlug(list[0].slug);
      })
      .catch(() => {});
    apiRequest<any[]>("/api/training/patterns")
      .then((list) => {
        setPatterns(list);
        if (list[0]) setPatFen(list[0].fen);
      })
      .catch(() => {});
  }, []);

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
        // Merge any server/IndexedDB solved records & stars into local state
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

        // Resume last active puzzle position on initial load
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

  useEffect(() => {
    if (!gtmGameId && games.length > 0) {
      setGtmGameId(games[0].id);
    }
  }, [games, gtmGameId]);

  const loadBroadcasts = async () => {
    setLiveLoading(true);
    try {
      const res = await apiRequest<{ source: string; broadcasts: any[] }>("/api/training/live-broadcasts");
      setBroadcastSource(res.source);
      setBroadcasts(res.broadcasts || []);
      const firstRound = res.broadcasts?.[0]?.rounds?.[0]?.id;
      if (firstRound && !selectedRoundId) {
        setSelectedRoundId(firstRound);
      }
    } catch {
      // ignore
    } finally {
      setLiveLoading(false);
    }
  };

  useEffect(() => {
    if (mode === "live" && broadcasts.length === 0) {
      loadBroadcasts();
    }
  }, [mode]);

  useEffect(() => {
    if (mode !== "live" || !selectedRoundId) return;
    setLiveLoading(true);
    apiRequest<{ games: any[] }>(`/api/training/live-broadcasts/round/${encodeURIComponent(selectedRoundId)}`)
      .then((res) => {
        const list = res.games || [];
        setLiveGames(list);
        setSelectedLiveGameIdx(0);
        setLiveMoveIdx(list[0]?.moves?.length || 0);
      })
      .catch(() => {})
      .finally(() => setLiveLoading(false));
  }, [mode, selectedRoundId]);

  useEffect(() => {
    if (mode !== "live") return;
    if (!liveEngineRef.current) {
      liveEngineRef.current = new StockfishEngineClient(false, engineSettings.engineId);
    }
    const g = liveGames[selectedLiveGameIdx];
    if (!g) return;
    const fen =
      liveMoveIdx === 0
        ? g.initial_fen
        : g.moves?.[liveMoveIdx - 1]?.fen_after || g.current_fen || g.initial_fen;

    const t = window.setTimeout(() => {
      liveEngineRef.current
        ?.analyzePosition(fen, { depth: 12, movetimeMs: 650, multiPv: 1 })
        .then((res) => {
          setLiveEvalCp(res.eval_cp);
          setLiveMate(res.mate);
        })
        .catch(() => {});
    }, 150);
    return () => window.clearTimeout(t);
  }, [mode, liveGames, selectedLiveGameIdx, liveMoveIdx, engineSettings.engineId]);

  useEffect(() => {
    return () => {
      liveEngineRef.current?.terminate();
    };
  }, []);

  // Personal Puzzle Handlers
  const currentPuzzle = puzzles[activeIdx] || null;
  const boardFen = practiceFen || personalSolvedFen || currentPuzzle?.fen || new Chess().fen();

  const onPersonalPuzzleMove = (from: string, to: string, promotion?: string): boolean => {
    if (!currentPuzzle) return false;
    if (!practiceVsSf && personalSolved) return false;
    const chess = new Chess(boardFen);
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      const uci = `${from}${to}${m.promotion || ""}`;
      const fenAfter = chess.fen();

      if (practiceVsSf) {
        setPracticeFen(fenAfter);
        if (!chess.isGameOver()) {
          const eng = new StockfishEngineClient(false, engineSettings.engineId);
          eng
            .analyzePosition(fenAfter, { depth: 10, movetimeMs: 400, multiPv: 1 })
            .then((res) => {
              if (res.best_move_uci) {
                const c2 = new Chess(fenAfter);
                c2.move({
                  from: res.best_move_uci.slice(0, 2),
                  to: res.best_move_uci.slice(2, 4),
                  promotion: res.best_move_uci[4] || undefined,
                });
                setPracticeFen(c2.fen());
              }
              eng.terminate();
            })
            .catch(() => eng.terminate());
        }
        return true;
      }

      const solvedLocally = uci === currentPuzzle.best_move_uci || chess.isCheckmate();
      if (solvedLocally) {
        setPersonalSolvedFen(fenAfter);
        setPersonalSolved(true);
        setHintArrows([]);
        setPersonalHighlightSqs([]);
      }

      const elapsed = Date.now() - startTimeRef.current;
      const earnedStars = calcPuzzleStars({
        usedHint: personalUsedHint,
        usedShowMove: personalUsedShowMove,
      });
      apiRequest<any>(`/api/training/puzzles/${currentPuzzle.id}/attempt`, {
        method: "POST",
        body: JSON.stringify({ move_uci: uci, time_spent_ms: elapsed }),
      })
        .then((res) => {
          if (res.solved) {
            setPersonalSolvedFen(fenAfter);
            setPersonalSolved(true);
            setHintArrows([]);
            setPersonalHighlightSqs([]);
            setFeedback({
              solved: true,
              text: `${formatStarsText(earnedStars)} Correct! ${res.best_move_san} was the winning move (+${res.puzzle.interval_days}d SM-2).`,
            });
          } else {
            setFeedback({
              solved: false,
              text: formatWrongMoveCoachNote(boardFen, uci, res.attempted_san, currentPuzzle.theme),
            });
          }
          apiRequest("/api/training/stats").then(setStats).catch(() => {});
        })
        .catch((err) => pushToast(err?.message || "Attempt failed", "error"));
      return solvedLocally;
    } catch {
      return false;
    }
  };

  const askPuzzleCoach = async () => {
    if (!currentPuzzle) return;
    setAiLoading(true);
    try {
      const res = await apiRequest<{ reply: string }>("/api/coach/ask", {
        method: "POST",
        body: JSON.stringify({
          fen: currentPuzzle.fen,
          question: `Explain why ${currentPuzzle.best_move_san} is strong here and why ${currentPuzzle.played_move_san || "the alternative"} was a mistake.`,
          skill_level: "intermediate",
          stockfish_data: {
            depth: 14,
            eval_cp: currentPuzzle.eval_before_cp,
            best_move_uci: currentPuzzle.best_move_uci,
            multipv: [{ eval_cp: currentPuzzle.eval_before_cp, pv_uci: currentPuzzle.pv_uci }],
          },
        }),
      });
      setAiExplain(res.reply);
    } catch (err: any) {
      setAiExplain(err?.message || "Configure GEMINI_API_KEY in backend/.env to get AI explanations.");
    } finally {
      setAiLoading(false);
    }
  };

  // Multi-move Puzzle Runner
  const attemptCuratedPuzzle = (
    puzzle: any,
    currentFen: string | null,
    isSolved: boolean,
    isBusy: boolean,
    stepIdx: number,
    from: string,
    to: string,
    promotion: string | undefined,
    usedHint: boolean,
    usedShowMove: boolean,
    setFenFn: (f: string | null) => void,
    setSolvedFn: (v: boolean) => void,
    setBusyFn: (v: boolean) => void,
    setStepFn: (n: number) => void,
    setLastUciFn: (u: string | null) => void,
    setArrowsFn: (a: Arrow[]) => void,
    setHighlightSqsFn: (s: string[]) => void,
    setFb: (v: { solved: boolean; headline?: string; text: string }) => void
  ): boolean => {
    if (!puzzle || isSolved || isBusy) return false;
    const activeBoardFen = currentFen || puzzle.fen;
    const chess = new Chess(activeBoardFen);
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      const uci = `${from}${to}${m.promotion || ""}`;
      const nextFenAfterMove = chess.fen();

      const line = getPuzzleLine(puzzle);
      const expectedUci = line[stepIdx] || puzzle.best_move_uci;
      const isCorrectMove = uci === expectedUci || chess.isCheckmate();

      if (!isCorrectMove) {
        playChessSound("puzzle_wrong");
        bumpStreak(false);
        if (puzzle.puzzle_key) {
          setPendingIds(markPuzzlePending(puzzle.puzzle_key));
        }
        const oppLabel = m.color === "w" ? "Black" : "White";
        const nonSpoilerReason = chess.inCheck()
          ? `That gives check, but ${oppLabel} has a safe escape or capture.`
          : `That leaves ${oppLabel} a defense.`;
        setFb({
          solved: false,
          headline: `Not quite — ${m.san}`,
          text: `${nonSpoilerReason} Try checking forcing moves, captures, or mating threats first!`,
        });
        apiRequest<any>(`/api/training/general-puzzles/${puzzle.puzzle_key}/attempt`, {
          method: "POST",
          body: JSON.stringify({ move_uci: uci, step_idx: stepIdx, completed_line: false }),
        }).catch(() => {});
        return false;
      }

      setFenFn(nextFenAfterMove);
      setLastUciFn(uci);
      setArrowsFn([]);
      setHighlightSqsFn([]);

      if (stepIdx + 1 < line.length && !chess.isCheckmate()) {
        playChessSound(
          classifyMoveSound({
            san: m.san,
            flags: m.flags,
            captured: m.captured,
            isCheck: chess.inCheck(),
            isGameOver: chess.isGameOver(),
          })
        );
        const oppUci = line[stepIdx + 1];
        const totalMoves = Math.ceil(line.length / 2);
        const currentMoveNum = Math.floor(stepIdx / 2) + 1;
        setBusyFn(true);
        setFb({
          solved: false,
          headline: `Nice! Move ${currentMoveNum}/${totalMoves} found (${m.san})`,
          text: `Keep the pressure on — opponent is replying…`,
        });
        window.setTimeout(() => {
          try {
            const oppChess = new Chess(nextFenAfterMove);
            const oppMove = oppChess.move({
              from: oppUci.slice(0, 2),
              to: oppUci.slice(2, 4),
              promotion: oppUci[4] || undefined,
            });
            if (oppMove) {
              setFenFn(oppChess.fen());
              setLastUciFn(oppUci);
              setStepFn(stepIdx + 2);
              setFb({
                solved: false,
                headline: `Opponent played ${oppMove.san} — Move ${currentMoveNum + 1}/${totalMoves}`,
                text: `Finish the ${(puzzle.theme || "tactical").replace(/_/g, " ")} sequence!`,
              });
            }
          } finally {
            setBusyFn(false);
          }
        }, 350);
        return true;
      }

      playChessSound("puzzle_correct");
      setSolvedFn(true);
      bumpStreak(true);
      const nextStreak = puzzleStreak + 1;
      const earnedStars = calcPuzzleStars({ usedHint, usedShowMove });
      const updatedSet = puzzle.puzzle_key ? markPuzzleIdSolved(puzzle.puzzle_key) : solvedIds;
      if (puzzle.puzzle_key) {
        setSolvedIds(updatedSet);
        setPendingIds(removePuzzlePending(puzzle.puzzle_key));
        const updatedStars = recordPuzzleStars(puzzle.puzzle_key, earnedStars);
        setPuzzleStarsMap(updatedStars);
      }
      const patternLabel = puzzle.mate_in
        ? `Mate in ${puzzle.mate_in}`
        : (puzzle.theme || "Tactical Win").replace(/_/g, " ");
      const starReason =
        earnedStars === 3
          ? "Clean solve — zero help!"
          : earnedStars === 2
          ? "Solved with piece-only Hint."
          : "Solved after Show Move.";
      setFb({
        solved: true,
        headline: `Solved! ${formatStarsText(earnedStars)} ${puzzle.title || patternLabel}`,
        text: `${starReason} ${puzzle.explanation || `Clean finish with ${m.san}!`} Streak: ${nextStreak} • Solved: ${updatedSet.size}`,
      });

      apiRequest<any>(`/api/training/general-puzzles/${puzzle.puzzle_key}/attempt`, {
        method: "POST",
        body: JSON.stringify({
          move_uci: uci,
          step_idx: stepIdx,
          completed_line: true,
          stars: earnedStars,
        }),
      }).catch(() => {});
      return true;
    } catch {
      return false;
    }
  };

  // Guess the Move Handlers
  const startGuessTheMove = async () => {
    if (gtmSource === "curated") {
      if (!gtmCuratedSlug) return;
      const data = await apiRequest(
        `/api/training/guess-the-move/curated/${encodeURIComponent(gtmCuratedSlug)}?side=${gtmSide}`
      );
      setGtmSession(data);
      setGtmIdx(0);
      setGtmScore({ right: 0, total: 0 });
      setGtmFeedback(null);
    } else {
      if (!gtmGameId) return;
      const data = await apiRequest(`/api/training/guess-the-move/${gtmGameId}?side=${gtmSide}`);
      setGtmSession(data);
      setGtmIdx(0);
      setGtmScore({ right: 0, total: 0 });
      setGtmFeedback(null);
    }
  };

  const currentGtmPrompt = gtmSession?.prompts?.[gtmIdx] || null;

  const onGtmMove = (from: string, to: string, promotion?: string): boolean => {
    if (!currentGtmPrompt) return false;
    const chess = new Chess(currentGtmPrompt.fen_before);
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      const uci = `${from}${to}${m.promotion || ""}`;
      const match =
        uci === currentGtmPrompt.played_uci || uci === currentGtmPrompt.best_uci;
      setGtmScore((s) => ({ right: s.right + (match ? 1 : 0), total: s.total + 1 }));
      setGtmFeedback(
        match
          ? `Spot on! ${m.san} matches.`
          : `Played in game: ${currentGtmPrompt.played_san} (Best: ${currentGtmPrompt.best_san}).`
      );
      window.setTimeout(() => {
        if (gtmIdx + 1 < gtmSession.prompts.length) {
          setGtmIdx((i) => i + 1);
          setGtmFeedback(null);
        }
      }, 1050);
      return true;
    } catch {
      return false;
    }
  };

  // Patterns Handler
  const filteredPatterns = useMemo(() => {
    if (patCategory === "all") return patterns;
    return patterns.filter((p) => p.category === patCategory);
  }, [patterns, patCategory]);

  const currentPattern = filteredPatterns[patIdx] || filteredPatterns[0] || null;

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

  const currentGeneral = generalPuzzles[genIdx] || null;
  const dailyNav = useMoveHistoryNav(dailyPuzzle?.puzzle_key, dailyFen || dailyPuzzle?.fen);
  const genNav = useMoveHistoryNav(currentGeneral?.puzzle_key, genFen || currentGeneral?.fen);
  const currentPatternObj = patterns[patIdx] || null;
  const patNav = useMoveHistoryNav(currentPatternObj?.id || currentPatternObj?.title, patFen || currentPatternObj?.fen);
  const currentPersonalObj = puzzles[activeIdx] || null;
  const personalNav = useMoveHistoryNav(currentPersonalObj?.id || currentPersonalObj?.fen, boardFen || currentPersonalObj?.fen);
  const activeLiveGame = liveGames[selectedLiveGameIdx] || null;
  const activeLiveFen = activeLiveGame
    ? liveMoveIdx === 0
      ? activeLiveGame.initial_fen
      : activeLiveGame.moves?.[liveMoveIdx - 1]?.fen_after || activeLiveGame.current_fen
    : new Chess().fen();

  const tabs: Array<{ id: TrainingMode; label: string; icon: React.ReactNode }> = [
    { id: "daily", label: "Daily Puzzle", icon: <Calendar className="w-3.5 h-3.5" /> },
    { id: "general", label: "Tactical Puzzles", icon: <Trophy className="w-3.5 h-3.5" /> },
    { id: "patterns", label: "Checkmate Patterns", icon: <Grid2x2Check className="w-3.5 h-3.5" /> },
    { id: "personal", label: "My Mistakes", icon: <Brain className="w-3.5 h-3.5" /> },
    { id: "guess_move", label: "Guess the Move", icon: <Target className="w-3.5 h-3.5" /> },
    { id: "live", label: "Live Broadcasts", icon: <Radio className="w-3.5 h-3.5" /> },
  ];

  const renderPuzzleWorkspace = (opts: {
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
    fb: { solved: boolean; headline?: string; text: string } | null;
    setFb: (v: { solved: boolean; headline?: string; text: string } | null) => void;
    arrows: Arrow[];
    setArrows: (a: Arrow[]) => void;
    highlightSqs: string[];
    setHighlightSqs: (s: string[]) => void;
    usedHint: boolean;
    setUsedHint: (v: boolean) => void;
    usedShowMove: boolean;
    setUsedShowMove: (v: boolean) => void;
    moveNav?: ReturnType<typeof useMoveHistoryNav>;
  }) => {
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

    // Piece-only hint: highlights ONLY the origin square, NEVER reveals destination, SAN, or arrow!
    const doPieceHint = () => {
      if (!p) return;
      const nextUci = line[opts.stepIdx] || p.best_move_uci;
      if (!nextUci || nextUci.length < 2) return;
      const fromSq = nextUci.slice(0, 2);
      if (p.puzzle_key && !opts.solved) {
        setPendingIds(markPuzzlePending(p.puzzle_key));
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

    // Full solution step reveal: shows exact arrow + SAN (caps rating at 1★)
    const doShowMove = () => {
      if (!p) return;
      const nextUci = line[opts.stepIdx] || p.best_move_uci;
      if (!nextUci || nextUci.length < 4) return;
      const fromSq = nextUci.slice(0, 2);
      const toSq = nextUci.slice(2, 4);
      const san = getSanForUci(currentFen, nextUci);
      if (p.puzzle_key && !opts.solved) {
        setPendingIds(markPuzzlePending(p.puzzle_key));
      }
      opts.setHighlightSqs([]);
      opts.setArrows([
        {
          startSquare: fromSq,
          endSquare: toSq,
          color: "#f59e0b",
        },
      ]);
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

    return (
      <div className="grid md:grid-cols-[auto_1fr] gap-3.5 items-stretch w-full max-w-full min-w-0">
        <div className="pt-[152px] sm:pt-[136px] flex flex-col items-center gap-2 w-full max-w-full min-w-0">
          {/* True upward-only Coach Bubble lock (Δy = 0px) + top/bottom captured material strips */}
          <div style={{ maxWidth: boardSize }} className="relative w-full max-w-full min-w-0 space-y-1">
            <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
              <OfflineCoachBubble
                fenBefore={currentFen}
                moveUci={opts.solved ? p?.best_move_uci : undefined}
                customHeadline={coachHeadline}
                customMessage={coachMessage}
              />
            </div>

            {(() => {
              const orient = (p?.side_to_move || "white") as "white" | "black";
              const { topSide, bottomSide } = getOrientationSides(orient);
              return (
                <>
                  <CapturedMaterialStrip fen={currentFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
                  <AnalysisBoard
                    fen={currentFen}
                    orientation={orient}
                    boardThemeId={boardThemeId}
                    pieceThemeId={pieceThemeId}
                    interactive={Boolean(p) && !opts.solved && !opts.busy && !opts.moveNav?.isReviewingPast}
                    onMoveAttempt={(f, t, pr) =>
                      attemptCuratedPuzzle(
                        p,
                        opts.fen,
                        opts.solved,
                        opts.busy,
                        opts.stepIdx,
                        f,
                        t,
                        pr,
                        opts.usedHint,
                        opts.usedShowMove,
                        opts.setFen,
                        opts.setSolved,
                        opts.setBusy,
                        opts.setStepIdx,
                        opts.setLastUci,
                        opts.setArrows,
                        opts.setHighlightSqs,
                        opts.setFb
                      )
                    }
                    onFlip={() => {}}
                    onNavigate={(dir) => opts.moveNav?.navigate(dir)}
                    arrows={opts.arrows}
                    highlightSquares={opts.highlightSqs}
                    lastMoveUci={opts.lastUci}
                    showPlayback={true}
                    boardWidth={boardSize}
                  />
                  <CapturedMaterialStrip fen={currentFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
                </>
              );
            })()}
          </div>

          {/* Primary Controls Directly Under Board */}
          {p && (
            <div
              className="w-full flex flex-wrap items-center gap-1.5"
              style={{ maxWidth: boardSize }}
            >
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
          {p && (() => {
            const bestEarned =
              (p.puzzle_key ? puzzleStarsMap[p.puzzle_key] : 0) || p.best_stars || 0;
            const isPersistedSolved = Boolean(
              opts.solved ||
                bestEarned > 0 ||
                (p.solved_count && p.solved_count > 0) ||
                (p.puzzle_key && solvedIds.has(p.puzzle_key)) ||
                p.user_solved
            );
            const mateLabel = p.mate_in ? `Mate in ${p.mate_in}` : null;
            const rawThemeLabel = (p.theme || "").replace(/_/g, " ");
            const themeLabel =
              mateLabel && rawThemeLabel.toLowerCase().startsWith("mate in")
                ? null
                : rawThemeLabel || null;
            const activePotentialStars = calcPuzzleStars({
              usedHint: opts.usedHint,
              usedShowMove: opts.usedShowMove,
            });
            const totalCat = puzzleMeta?.total || opts.list.length || 1;
            const jPct = Math.min(100, (journeyStats.solvedCount / Math.max(1, totalCat)) * 100);
            return (
              <>
                <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-white text-sm flex items-center gap-1.5 min-w-0">
                      {isPersistedSolved && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate">{p.title}</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300">
                        {p.rating}
                      </span>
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

                {/* Compact Journey Snapshot filling side column cleanly */}
                <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-2.5 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white flex items-center gap-1.5">
                        <Trophy className="w-4 h-4 text-amber-400" />
                        Journey Progress
                      </span>
                      <span className="font-mono text-amber-300 inline-flex items-center gap-1">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                        {journeyStats.totalStars}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div className="h-full bg-emerald-500 transition-all" style={{ width: `${jPct}%` }} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono">
                      <div className="p-2 rounded bg-slate-950 border border-slate-800">
                        <div className="text-[10px] text-slate-400">3★ Clean</div>
                        <div className="text-sm font-semibold text-amber-300">{journeyStats.threeStars}</div>
                      </div>
                      <div className="p-2 rounded bg-slate-950 border border-slate-800">
                        <div className="text-[10px] text-slate-400">2★ Hint</div>
                        <div className="text-sm font-semibold text-sky-300">{journeyStats.twoStars}</div>
                      </div>
                      <div className="p-2 rounded bg-slate-950 border border-slate-800">
                        <div className="text-[10px] text-slate-400">1★ Shown</div>
                        <div className="text-sm font-semibold text-slate-300">{journeyStats.oneStar}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                      <span>Solved: <strong className="text-white font-mono">{journeyStats.solvedCount}/{totalCat}</strong></span>
                      <span>Pending: <strong className="text-amber-300 font-mono">{pendingIds.size}</strong></span>
                      <span>Streak: <strong className="text-emerald-400 font-mono">{puzzleStreak}</strong></span>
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
            );
          })()}
        </div>
      </div>
    );
  };

  const isSolvingIsolated = puzzleSolveActive && (mode === "daily" || mode === "general");
  const openGeneralPuzzleAt = (idxInAll: number) => {
    const p = generalPuzzles[idxInAll];
    if (!p) return;
    setGenIdx(idxInAll);
    setGenFen(p.fen || null);
    setGenSolved(false);
    setGenStepIdx(0);
    setGenLastUci(null);
    setGenFeedback(null);
    setGenArrows([]);
    setGenHighlightSqs([]);
    setGenUsedHint(false);
    setGenUsedShowMove(false);
    setMode("general");
    setPuzzleSolveActive(true);
  };

  return (
    <div className="space-y-3">
      {/* Compact Header & Mode Tabs — hidden inside isolated Puzzle Solve workspace */}
      {!isSolvingIsolated && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-900 border border-slate-800 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Training &amp; Tactics ({puzzleMeta ? `${puzzleMeta.total} Puzzles` : "Library"})
              </h2>
            </div>
          </div>
          <div className="cl-tab-group flex-wrap">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setPuzzleSolveActive(false);
                  setMode(t.id);
                }}
                className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                  mode === t.id ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 1. DAILY PUZZLE */}
      {mode === "daily" && !puzzleSolveActive && (() => {
        const todayStr = getLocalDateString();
        const dailyDateLabel = getDailyPuzzleDateLabel(dailyPuzzle?.date, todayStr);
        const isViewingToday = !dailyPuzzle?.date || dailyPuzzle.date === todayStr;
        const dailyKey = dailyPuzzle?.puzzle_key;
        const viewedStars = dailyKey ? (puzzleStarsMap[dailyKey] || dailyPuzzle?.best_stars || 0) : 0;
        const isViewedSolved = dailySolved || Boolean(dailyPuzzle?.user_solved) || (dailyKey ? solvedIds.has(dailyKey) : false) || viewedStars > 0;
        return (
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Calendar className="w-4 h-4 text-emerald-400" />
              Daily Puzzle • {dailyDateLabel}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {dailyHistory.length > 1 && (() => {
                const sorted = [...dailyHistory].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
                const curIdx = sorted.findIndex((d) => d.puzzle_key === dailyPuzzle?.puzzle_key || d.date === dailyPuzzle?.date);
                const openDay = (dp: any) => {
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
                };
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
                onClick={() => setMode("general")}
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
                  {(viewedStars > 0) && (
                    <span className="ml-2 text-amber-300">
                      Best: {formatStarsText(viewedStars)}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPuzzleSolveActive(true)}
                className="h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer shrink-0"
              >
                {isViewedSolved
                  ? isViewingToday ? "Replay Today's Puzzle" : "Replay Puzzle"
                  : isViewingToday ? "Solve Today's Puzzle" : "Solve Puzzle"}
              </button>
            </div>
          ) : (
            <div className="text-slate-400">Loading daily puzzle…</div>
          )}

          {dailyHistory.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold text-slate-200">Daily Puzzles Archive (Dec 1, 2026 → Today)</span>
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
                      onClick={() => {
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
                        setPuzzleSolveActive(true);
                      }}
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
                        <div className="font-medium text-white text-xs truncate mt-0.5">
                          {dp.title}
                        </div>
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
      })()}

      {mode === "daily" && puzzleSolveActive && (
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
                Daily Puzzle • {getDailyPuzzleDateLabel(dailyPuzzle?.date)}
              </div>
              <div className="text-[11px] text-slate-400 font-mono truncate">
                {dailyPuzzle?.title ? `${dailyPuzzle.title} • ` : ""}
                {dailyPuzzle?.rating || "—"} • {dailyPuzzle?.side_to_move || "white"} to move
              </div>
            </div>
            <button
              type="button"
              onClick={() => setModeSettingsOpen(true)}
              aria-label="Puzzle Settings"
              className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
          {renderPuzzleWorkspace({
            puzzle: dailyPuzzle,
            list: dailyPuzzle ? [dailyPuzzle] : [],
            idx: 0,
            setIdx: () => {},
            fen: dailyFen,
            setFen: setDailyFen,
            solved: dailySolved,
            setSolved: setDailySolved,
            busy: dailyBusy,
            setBusy: setDailyBusy,
            stepIdx: dailyStepIdx,
            setStepIdx: setDailyStepIdx,
            lastUci: dailyLastUci,
            setLastUci: setDailyLastUci,
            fb: dailyFeedback,
            setFb: setDailyFeedback,
            arrows: dailyArrows,
            setArrows: setDailyArrows,
            highlightSqs: dailyHighlightSqs,
            setHighlightSqs: setDailyHighlightSqs,
            usedHint: dailyUsedHint,
            setUsedHint: setDailyUsedHint,
            usedShowMove: dailyUsedShowMove,
            setUsedShowMove: setDailyUsedShowMove,
            moveNav: dailyNav,
          })}
        </div>
      )}

      {/* 2. TACTICAL PUZZLES — HUB + ISOLATED SOLVE WORKSPACE */}
      {mode === "general" && puzzleSolveActive && (
        <div className="space-y-2.5">
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex items-center gap-2 text-xs cl-safe-top">
            <button
              type="button"
              onClick={() => {
                // If user leaves mid-puzzle unsolved after engaging, keep it in Pending / Resume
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
              onClick={() => setModeSettingsOpen(true)}
              aria-label="Puzzle Settings"
              className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
          {renderPuzzleWorkspace({
            puzzle: currentGeneral,
            list: generalPuzzles,
            idx: genIdx,
            setIdx: setGenIdx,
            fen: genFen,
            setFen: setGenFen,
            solved: genSolved,
            setSolved: setGenSolved,
            busy: genBusy,
            setBusy: setGenBusy,
            stepIdx: genStepIdx,
            setStepIdx: setGenStepIdx,
            lastUci: genLastUci,
            setLastUci: setGenLastUci,
            fb: genFeedback,
            setFb: setGenFeedback,
            arrows: genArrows,
            setArrows: setGenArrows,
            highlightSqs: genHighlightSqs,
            setHighlightSqs: setGenHighlightSqs,
            usedHint: genUsedHint,
            setUsedHint: setGenUsedHint,
            usedShowMove: genUsedShowMove,
            setUsedShowMove: setGenUsedShowMove,
            moveNav: genNav,
          })}
        </div>
      )}

      {mode === "general" && !puzzleSolveActive && (() => {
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
            {/* Chess.com-style Puzzle Journey Tracker */}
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

            {/* Filters: Difficulty + Theme + Side to Move + Status (All | Pending | Unsolved | Solved) */}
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
                        genSide === opt.id
                          ? "bg-emerald-600 text-white"
                          : "text-slate-400 hover:text-white"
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
                    const earnedStars =
                      (p.puzzle_key ? puzzleStarsMap[p.puzzle_key] : 0) || p.best_stars || 0;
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
                          {isSolvedItem && earnedStars === 0 && (
                            <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
                          )}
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
      })()}

      {/* 3. CHECKMATE PATTERNS & MOTIFS */}
      {mode === "patterns" && (
        <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start">
          <div className="flex flex-col items-center gap-2">
            <div style={{ width: boardSize }} className="max-w-full space-y-1">
              {(() => {
                const patActiveFen = patNav.activeFen || patFen || currentPattern?.fen || new Chess().fen();
                const orient = patActiveFen.includes(" b ") ? "black" : "white";
                const { topSide, bottomSide } = getOrientationSides(orient);
                return (
                  <>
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
                  </>
                );
              })()}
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
                    setPatArrows([
                      {
                        startSquare: nextUci.slice(0, 2),
                        endSquare: nextUci.slice(2, 4),
                        color: "#f59e0b",
                      },
                    ]);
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
                    e.target.value === "all"
                      ? patterns[0]
                      : patterns.find((p) => p.category === e.target.value);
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
                customHeadline={
                  patFeedback?.headline || `${currentPattern.title} (${currentPattern.difficulty})`
                }
                customMessage={
                  patFeedback?.text ||
                  `Execute the ${currentPattern.title} on the board! Tip: ${currentPattern.tip}`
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
      )}

      {/* 4. PERSONAL MISTAKE PUZZLES */}
      {mode === "personal" && (
        <div className="space-y-3">
          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[11px] text-slate-400">Personal Puzzles</div>
                <div className="text-lg font-mono font-semibold text-white tabular-nums">{stats.total_puzzles}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[11px] text-slate-400">Due Now</div>
                <div className="text-lg font-mono font-semibold text-amber-400 tabular-nums">{stats.due_now}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[11px] text-slate-400">Solve Rate</div>
                <div className="text-lg font-mono font-semibold text-emerald-400 tabular-nums">{stats.solve_rate}%</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-[11px] text-slate-400">Attempts</div>
                <div className="text-lg font-mono font-semibold text-white tabular-nums">{stats.total_attempts}</div>
              </div>
            </div>
          )}

          <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start">
            <div className="flex flex-col items-center gap-2">
              <div style={{ width: boardSize }} className="max-w-full space-y-1">
                {(() => {
                  const orient = (currentPuzzle?.side_to_move || "white") as "white" | "black";
                  const { topSide, bottomSide } = getOrientationSides(orient);
                  return (
                    <>
                      <CapturedMaterialStrip fen={boardFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
                      <AnalysisBoard
                        fen={personalNav.activeFen || boardFen}
                        orientation={orient}
                        boardThemeId={boardThemeId}
                        pieceThemeId={pieceThemeId}
                        interactive={!personalNav.isReviewingPast}
                        onMoveAttempt={onPersonalPuzzleMove}
                        onFlip={() => {}}
                        onNavigate={(dir) => personalNav.navigate(dir)}
                        arrows={hintArrows}
                        highlightSquares={personalHighlightSqs}
                        showPlayback={true}
                        boardWidth={boardSize}
                      />
                      <CapturedMaterialStrip fen={boardFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
                    </>
                  );
                })()}
              </div>
              {currentPuzzle && (
                <div className="w-full flex flex-wrap gap-1.5" style={{ maxWidth: boardSize }}>
                  <button
                    type="button"
                    onClick={() => {
                      const fromSq = currentPuzzle.best_move_uci.slice(0, 2);
                      setHintArrows([]);
                      setPersonalHighlightSqs([fromSq]);
                      setPersonalUsedHint(true);
                      setFeedback({
                        solved: false,
                        text: `Hint (2★ max): ${buildPieceOnlyHint(boardFen, fromSq)}. Find the stronger move instead of ${currentPuzzle.played_move_san || "the game move"}!`,
                      });
                    }}
                    className="h-8 px-2.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    Hint
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const fromSq = currentPuzzle.best_move_uci.slice(0, 2);
                      const toSq = currentPuzzle.best_move_uci.slice(2, 4);
                      setPersonalHighlightSqs([]);
                      setHintArrows([{ startSquare: fromSq, endSquare: toSq, color: "#f59e0b" }]);
                      setPersonalUsedShowMove(true);
                      setFeedback({
                        solved: false,
                        text: `Solution (1★ max): Play ${currentPuzzle.best_move_san} (${fromSq} → ${toSq}) instead of ${currentPuzzle.played_move_san || "the game move"}.`,
                      });
                    }}
                    className="h-8 px-2.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Show Move
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPracticeVsSf((v) => !v);
                      setPracticeFen(practiceVsSf ? null : currentPuzzle.fen);
                    }}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium flex items-center gap-1 cursor-pointer ${
                      practiceVsSf ? "bg-sky-600 text-white" : "bg-slate-800 hover:bg-slate-700 text-slate-200"
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    {practiceVsSf ? "Exit Practice" : "vs Engine"}
                  </button>
                  <button
                    type="button"
                    onClick={askPuzzleCoach}
                    disabled={aiLoading}
                    className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    {aiLoading ? "..." : "AI"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveIdx((i) => (i + 1) % puzzles.length);
                      setFeedback(null);
                      setHintArrows([]);
                      setPersonalHighlightSqs([]);
                      setPersonalUsedHint(false);
                      setPersonalUsedShowMove(false);
                      setAiExplain(null);
                      setPracticeVsSf(false);
                      setPracticeFen(null);
                      setPersonalSolvedFen(null);
                      setPersonalSolved(false);
                      startTimeRef.current = Date.now();
                    }}
                    className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white ml-auto cursor-pointer"
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <select
                    value={themeFilter}
                    onChange={(e) => setThemeFilter(e.target.value)}
                    className="px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-xs"
                  >
                    <option value="all">All Themes</option>
                    {(stats?.by_theme || []).map((t: any) => (
                      <option key={t.theme} value={t.theme}>
                        {t.theme} ({t.count})
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={dueOnly}
                      onChange={(e) => setDueOnly(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    Due Now
                  </label>
                </div>
                <span className="text-xs text-slate-400">
                  {puzzles.length > 0 ? `Puzzle ${activeIdx + 1} / ${puzzles.length}` : "No puzzles"}
                </span>
              </div>

              {!currentPuzzle ? (
                <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-400">
                  No personal puzzles generated yet. Run <strong>Game Review</strong> on any game to generate puzzles from your mistakes!
                </div>
              ) : (
                <>
                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white capitalize">
                        {currentPuzzle.side_to_move} to move — Find the best continuation
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300">
                        {currentPuzzle.theme}
                      </span>
                    </div>
                    <div className="text-slate-400">
                      Played{" "}
                      <span className="font-mono text-rose-300">
                        {currentPuzzle.played_move_san || "?"}
                      </span>{" "}
                      (lost ~{(currentPuzzle.cp_loss / 100).toFixed(1)} pawns).
                    </div>
                  </div>

                  <OfflineCoachBubble
                    fenBefore={currentPuzzle.fen}
                    moveUci={feedback?.solved ? currentPuzzle.best_move_uci : undefined}
                    customHeadline={
                      feedback
                        ? feedback.solved
                          ? `Solved: ${currentPuzzle.best_move_san}`
                          : "Coach Feedback"
                        : `${currentPuzzle.side_to_move.toUpperCase()} to Move`
                    }
                    customMessage={
                      feedback
                        ? feedback.text
                        : `Instead of ${currentPuzzle.played_move_san || "the game move"}, find the ${currentPuzzle.theme.replace(/_/g, " ")} improvement!`
                    }
                  />

                  {aiExplain && (
                    <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 whitespace-pre-wrap max-h-48 overflow-y-auto">
                      {aiExplain}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. GUESS THE MOVE */}
      {mode === "guess_move" && (
        <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start">
          <div style={{ width: boardSize }} className="max-w-full space-y-1">
            {(() => {
              const gtmFen = currentGtmPrompt?.fen_before || new Chess().fen();
              const { topSide, bottomSide } = getOrientationSides(gtmSide);
              return (
                <>
                  <CapturedMaterialStrip fen={gtmFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
                  <AnalysisBoard
                    fen={gtmFen}
                    orientation={gtmSide}
                    boardThemeId={boardThemeId}
                    pieceThemeId={pieceThemeId}
                    onMoveAttempt={onGtmMove}
                    onFlip={() => {}}
                    onNavigate={(dir) => {
                      const prompts = gtmSession?.prompts || [];
                      if (!prompts.length) return;
                      if (dir === "first") setGtmIdx(0);
                      else if (dir === "prev") setGtmIdx((i) => Math.max(0, i - 1));
                      else if (dir === "next") setGtmIdx((i) => Math.min(prompts.length - 1, i + 1));
                      else if (dir === "last") setGtmIdx(prompts.length - 1);
                    }}
                    showPlayback={true}
                    boardWidth={boardSize}
                  />
                  <CapturedMaterialStrip fen={gtmFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
                </>
              );
            })()}
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Target className="w-4 h-4 text-emerald-400" />
                Guess the Move
              </div>
              <div className="flex gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setGtmSource("curated")}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    gtmSource === "curated" ? "bg-emerald-600 text-white" : "text-slate-400"
                  }`}
                >
                  Famous Master Games
                </button>
                <button
                  type="button"
                  onClick={() => setGtmSource("personal")}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    gtmSource === "personal" ? "bg-emerald-600 text-white" : "text-slate-400"
                  }`}
                >
                  Personal Games
                </button>
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-2 text-xs">
              {gtmSource === "curated" ? (
                <select
                  value={gtmCuratedSlug}
                  onChange={(e) => setGtmCuratedSlug(e.target.value)}
                  className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
                >
                  {curatedGames.map((g) => (
                    <option key={g.slug} value={g.slug}>
                      {g.title} ({g.result})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={gtmGameId}
                  onChange={(e) => setGtmGameId(e.target.value)}
                  className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
                >
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.white_player} vs {g.black_player} ({g.result})
                    </option>
                  ))}
                </select>
              )}
              <select
                value={gtmSide}
                onChange={(e) => setGtmSide(e.target.value as "white" | "black")}
                className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
              >
                <option value="white">Play White</option>
                <option value="black">Play Black</option>
              </select>
            </div>
            <button
              type="button"
              onClick={startGuessTheMove}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
            >
              Start Session
            </button>

            {gtmSession && (
              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>
                    Move {gtmIdx + 1} / {gtmSession.prompts.length}
                  </span>
                  <span className="font-mono text-emerald-400">
                    Score: {gtmScore.right}/{gtmScore.total}
                  </span>
                </div>
                {gtmFeedback && (
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
                    {gtmFeedback}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. LIVE GAMES / LICHESS BROADCASTS */}
      {mode === "live" && (
        <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start w-full max-w-full min-w-0">
          <div className="space-y-1 w-full max-w-full min-w-0" style={{ maxWidth: boardSize + 36 }}>
            <CapturedMaterialStrip fen={activeLiveFen} side="black" label={activeLiveGame?.black_player || "Black"} />
            <div className="flex items-start gap-2 justify-center w-full max-w-full min-w-0">
              <EvalBar evalCp={liveEvalCp} mate={liveMate} orientation="white" heightPx={boardSize} fen={activeLiveFen} />
              <div style={{ maxWidth: boardSize }} className="flex-1 max-w-full min-w-0">
                <AnalysisBoard
                  fen={activeLiveFen}
                  orientation="white"
                  boardThemeId={boardThemeId}
                  pieceThemeId={pieceThemeId}
                  onMoveAttempt={() => false}
                  onFlip={() => {}}
                  onNavigate={(dir) => {
                    const max = activeLiveGame?.moves?.length || 0;
                    if (dir === "first") setLiveMoveIdx(0);
                    else if (dir === "prev") setLiveMoveIdx((i) => Math.max(0, i - 1));
                    else if (dir === "next") setLiveMoveIdx((i) => Math.min(max, i + 1));
                    else if (dir === "last") setLiveMoveIdx(max);
                  }}
                  lastMoveUci={
                    liveMoveIdx > 0 ? activeLiveGame?.moves?.[liveMoveIdx - 1]?.uci : null
                  }
                  interactive={false}
                  boardWidth={boardSize}
                />
              </div>
            </div>
            <CapturedMaterialStrip fen={activeLiveFen} side="white" label={activeLiveGame?.white_player || "White"} />
          </div>

          <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Radio className="w-4 h-4 text-rose-400" />
                  Live &amp; Top Tournament Broadcasts
                </h3>
                <div className="text-[11px] text-slate-400">
                  Powered by Lichess Broadcasts API ({broadcastSource || "loading"})
                </div>
              </div>
              <button
                type="button"
                onClick={loadBroadcasts}
                className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${liveLoading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            <select
              value={selectedRoundId}
              onChange={(e) => setSelectedRoundId(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
            >
              {broadcasts.map((b) =>
                (b.rounds || []).map((r: any) => (
                  <option key={r.id} value={r.id}>
                    {b.tour?.name} — {r.name} {r.ongoing ? "(LIVE)" : ""}
                  </option>
                ))
              )}
            </select>

            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {liveGames.map((lg, idx) => (
                <button
                  key={lg.id}
                  type="button"
                  onClick={() => {
                    setSelectedLiveGameIdx(idx);
                    setLiveMoveIdx(lg.moves?.length || 0);
                  }}
                  className={`w-full p-2 rounded-lg border text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                    selectedLiveGameIdx === idx
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-slate-800 bg-slate-950 hover:border-slate-700"
                  }`}
                >
                  <span className="truncate font-medium text-white">
                    {lg.white_player} {lg.white_elo ? `(${lg.white_elo})` : ""} vs{" "}
                    {lg.black_player} {lg.black_elo ? `(${lg.black_elo})` : ""}
                  </span>
                  <span className="font-mono text-emerald-400 shrink-0">{lg.status}</span>
                </button>
              ))}
            </div>

            {activeLiveGame && liveMoveIdx > 0 && activeLiveGame.moves?.[liveMoveIdx - 1] && (
              <OfflineCoachBubble
                fenBefore={activeLiveGame.moves[liveMoveIdx - 1].fen_before}
                moveUci={activeLiveGame.moves[liveMoveIdx - 1].uci}
                moveSan={activeLiveGame.moves[liveMoveIdx - 1].san}
                ply={liveMoveIdx}
                openingName={activeLiveGame.opening_name}
              />
            )}
          </div>
        </div>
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
