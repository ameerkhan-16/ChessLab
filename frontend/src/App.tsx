import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Arrow } from "react-chessboard";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Brain,
  Crown,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Swords,
  UserCircle2,
  Wrench,
} from "lucide-react";
import { apiRequest, downloadFileFromApi } from "./lib/api";
import { classifyLiveMove, cpToWinProbWhite, scoreToCpWhite } from "./lib/liveClassifier";
import { getOrientationSides } from "./lib/material";
import { getOpeningsBundle } from "./lib/offlineBackend";
import { analyzeGameReviewLocal } from "./lib/offlineReviewEngine";
import { getSavedUserRating } from "./lib/offlineStorage";
import { classifyMoveSound, playChessSound, resetSpeechDedup, stopSpeaking } from "./lib/soundAndVoice";
import { getReviewPresetDepths, sharedEngine } from "./lib/stockfishWorker";
import { formatEtaLabel } from "./lib/textUtils";
import { useResponsiveBoardSize } from "./lib/useResponsiveBoardSize";
import {
  annotateNodeInTree,
  createInitialTree,
  deleteVariationBranch,
  findMainlineNodeAtPly,
  findNodeById,
  findParentById,
  findPathToNode,
  insertEngineLineIntoTree,
  insertMoveIntoTree,
  STANDARD_FEN,
} from "./lib/variationTree";
import { AppTab, useAppStore } from "./store/useAppStore";
import { EngineEvalResult, MoveAnalysis, SavedVariation } from "./types/chess";
import { AnalysisBoard } from "./components/AnalysisBoard";
import { AuthView } from "./components/AuthView";
import { CapturedMaterialStrip } from "./components/CapturedMaterialStrip";
import { CoachSidebar } from "./components/CoachSidebar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { EvalBar } from "./components/EvalBar";
import { GameReviewPanel } from "./components/GameReviewPanel";
import { ImportModal } from "./components/ImportModal";
import { MoveListAndVariations } from "./components/MoveListAndVariations";
import { OfflineCoachBubble } from "./components/OfflineCoachBubble";
import { ProfileModal } from "./components/ProfileModal";
import { SettingsModal } from "./components/SettingsModal";
import { SharedAnalysisView } from "./components/SharedAnalysisView";
import { WorkspaceSettingsSheet } from "./components/WorkspaceSettingsSheet";

const GameLibrary = lazy(() =>
  import("./components/GameLibrary").then((m) => ({ default: m.GameLibrary }))
);
const PlayVsEngineView = lazy(() =>
  import("./components/PlayVsEngineView").then((m) => ({ default: m.PlayVsEngineView }))
);
const OpeningExplorerView = lazy(() =>
  import("./components/OpeningExplorerView").then((m) => ({ default: m.OpeningExplorerView }))
);
const AnalyticsView = lazy(() =>
  import("./components/AnalyticsView").then((m) => ({ default: m.AnalyticsView }))
);
const TrainingView = lazy(() =>
  import("./components/TrainingView").then((m) => ({ default: m.TrainingView }))
);
const ToolsAndCompareView = lazy(() =>
  import("./components/ToolsAndCompareView").then((m) => ({ default: m.ToolsAndCompareView }))
);

const TabLoadingFallback: React.FC = () => (
  <div className="rounded-lg bg-slate-900 border border-slate-800 p-8 text-center text-xs text-slate-400">
    Loading view…
  </div>
);

export function App() {
  const {
    user,
    authChecked,
    bootstrapAuth,
    logout,
    activeTab,
    setActiveTab,
    theme,
    setTheme,
    boardThemeId,
    pieceThemeId,
    games,
    activeGame,
    activeReview,
    setActiveReview,
    variationTree,
    setVariationTree,
    activeNodeId,
    setActiveNodeId,
    savedVariations,
    refreshSavedVariations,
    boardOrientation,
    setBoardOrientation,
    engineSettings,
    liveEval,
    setLiveEval,
    engineAnalyzing,
    setEngineAnalyzing,
    reviewProgress,
    setReviewProgress,
    settingsOpen,
    openSettings,
    closeSettings,
    profileModalOpen,
    setProfileModalOpen,
    analysisFocusMode,
    setAnalysisFocusMode,
    inWorkspace,
    setInWorkspace,
    reviewShowArrows,
    reviewShowClassification,
    reviewShowCoachBubble,
    setReviewShowArrows,
    setReviewShowClassification,
    setReviewShowCoachBubble,
    selectGame,
    fetchGames,
    toasts,
    dismissToast,
    pushToast,
  } = useAppStore();

  const [shareSlug, setShareSlug] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("share");
  });
  const [importOpen, setImportOpen] = useState(false);
  const [analyticsVisited, setAnalyticsVisited] = useState(() => activeTab === "analytics");
  useEffect(() => {
    if (activeTab === "analytics") setAnalyticsVisited(true);
  }, [activeTab]);
  useEffect(() => {
    const onOpenReviewStep = (ev: Event) => {
      const step = (ev as CustomEvent<{ step?: "summary" | "board" }>)?.detail?.step;
      if (step === "summary" || step === "board") {
        setAnalysisSubTab("moves");
        setReviewStep(step);
      }
    };
    window.addEventListener("chesslab:open-review-step", onOpenReviewStep);
    return () => window.removeEventListener("chesslab:open-review-step", onOpenReviewStep);
  }, []);
  const [analysisSubTab, setAnalysisSubTab] = useState<"moves" | "review">("moves");
  const [reviewStep, setReviewStep] = useState<"none" | "summary" | "board">("none");
  const reviewBoardTopRef = useRef<HTMLDivElement | null>(null);
  const [analysisSettingsOpen, setAnalysisSettingsOpen] = useState(false);
  const [showAnalysisEvalBar, setShowAnalysisEvalBar] = useState(true);
  const [hintArrows, setHintArrows] = useState<Arrow[]>([]);
  const [analysisGameQuery, setAnalysisGameQuery] = useState("");
  const [analysisGameFilter, setAnalysisGameFilter] = useState<"all" | "reviewed" | "unreviewed" | "bot">("all");
  const [customMoveAnalyses, setCustomMoveAnalyses] = useState<Record<string, MoveAnalysis>>({});
  const analysisBoardWidth = useResponsiveBoardSize(500, 290);
  const evalCacheRef = useRef<Map<string, EngineEvalResult>>(new Map());
  const pendingWhatIfRef = useRef<{
    nodeId: string;
    fenBefore: string;
    fenAfter: string;
    uci: string;
    san: string;
    ply: number;
    moveNumber: number;
    color: "white" | "black";
  } | null>(null);

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  // Cancel any queued/in-flight TTS whenever the user switches tabs or leaves a workspace
  useEffect(() => {
    stopSpeaking();
    resetSpeechDedup();
  }, [activeTab, inWorkspace]);

  const activeNode = useMemo(
    () => findNodeById(variationTree, activeNodeId) || variationTree,
    [variationTree, activeNodeId]
  );

  const parentNode = useMemo(
    () => findParentById(variationTree, activeNode.id),
    [variationTree, activeNode.id]
  );

  const activeFen = activeNode.fen || activeGame?.initial_fen || STANDARD_FEN;
  const activeFenBefore = parentNode?.fen || activeGame?.initial_fen || STANDARD_FEN;

  const activeMoveHistorySan = useMemo(() => {
    return findPathToNode(variationTree, activeNode.id)
      .filter((n) => n.id !== "root")
      .map((n) => n.san);
  }, [variationTree, activeNode.id]);

  const activeMoveAnalysis = useMemo(() => {
    if (activeNode.id === "root" || activeNode.ply === 0) return null;
    if (activeReview && activeNode.source === "mainline") {
      return activeReview.moves_analysis.find((m) => m.ply === activeNode.ply) || null;
    }
    return customMoveAnalyses[activeNode.id] || null;
  }, [activeReview, activeNode, customMoveAnalyses]);

  useEffect(() => {
    setCustomMoveAnalyses({});
    pendingWhatIfRef.current = null;
  }, [activeGame?.id]);

  // Hide main tab strip / bottom navigation whenever inside an Analysis / Review isolated workspace
  useEffect(() => {
    if (activeTab === "analysis") {
      setInWorkspace(analysisFocusMode || reviewStep !== "none");
    }
  }, [activeTab, analysisFocusMode, reviewStep, setInWorkspace]);

  // Populate eval cache from saved review so branching off mainline moves gets instant pre-evals
  useEffect(() => {
    if (!activeReview?.moves_analysis) return;
    for (const m of activeReview.moves_analysis) {
      if (m.fen_before && !evalCacheRef.current.has(m.fen_before)) {
        evalCacheRef.current.set(m.fen_before, {
          fen: m.fen_before,
          depth: activeReview.depth || 12,
          eval_cp: m.eval_before_cp,
          mate: m.mate_before ?? null,
          best_move_uci: m.best_move_uci ?? null,
          pv_uci: m.pv_uci || [],
          multipv: [],
        });
      }
      if (m.fen_after && !evalCacheRef.current.has(m.fen_after)) {
        evalCacheRef.current.set(m.fen_after, {
          fen: m.fen_after,
          depth: activeReview.depth || 12,
          eval_cp: m.eval_after_cp,
          mate: m.mate_after ?? null,
          best_move_uci: null,
          pv_uci: [],
          multipv: [],
        });
      }
    }
  }, [activeReview]);

  // Cache live engine snapshots & classify pending what-if custom moves cleanly
  useEffect(() => {
    if (!liveEval || liveEval.depth <= 0) return;
    evalCacheRef.current.set(liveEval.fen, liveEval);

    const pending = pendingWhatIfRef.current;
    if (!pending || liveEval.fen !== pending.fenAfter) return;
    if (liveEval.depth < 14) return;

    const beforeEval = evalCacheRef.current.get(pending.fenBefore);
    if (!beforeEval) return;

    let secondGap = 0;
    if ((beforeEval.multipv?.length || 0) >= 2) {
      const cp1 = scoreToCpWhite(beforeEval.multipv[0].eval_cp, beforeEval.multipv[0].mate);
      const cp2 = scoreToCpWhite(beforeEval.multipv[1].eval_cp, beforeEval.multipv[1].mate);
      const w1 = pending.color === "white" ? cpToWinProbWhite(cp1) : 100 - cpToWinProbWhite(cp1);
      const w2 = pending.color === "white" ? cpToWinProbWhite(cp2) : 100 - cpToWinProbWhite(cp2);
      secondGap = Math.max(0, w1 - w2);
    }
    let bestSanBefore: string | null = null;
    if (beforeEval.best_move_uci) {
      try {
        const c = new Chess(pending.fenBefore);
        const bm = c.move({
          from: beforeEval.best_move_uci.slice(0, 2),
          to: beforeEval.best_move_uci.slice(2, 4),
          promotion: beforeEval.best_move_uci[4] || undefined,
        });
        bestSanBefore = bm?.san || null;
      } catch {
        // ignore
      }
    }

    const prevNode = findParentById(variationTree, pending.nodeId);
    const prevParent = prevNode ? findParentById(variationTree, prevNode.id) : null;
    const prevAnalysis =
      prevParent && prevNode
        ? activeReview?.moves_analysis?.find((m) => m.ply === prevNode.ply) ||
          customMoveAnalyses[prevNode.id] ||
          null
        : null;
    const isOpeningPhaseBook =
      Boolean(activeReview?.summary?.book_depth) &&
      pending.ply <= (activeReview?.summary?.book_depth || 0);

    const analysis = classifyLiveMove({
      fenBefore: pending.fenBefore,
      fenAfter: pending.fenAfter,
      moveUci: pending.uci,
      moveSan: pending.san,
      ply: pending.ply,
      moveNumber: pending.moveNumber,
      color: pending.color,
      evalBeforeCp: beforeEval.eval_cp,
      mateBefore: beforeEval.mate,
      evalAfterCp: liveEval.eval_cp,
      mateAfter: liveEval.mate,
      bestMoveUciBefore: beforeEval.best_move_uci,
      bestMoveSanBefore: bestSanBefore,
      secondLineWinGap: secondGap,
      inBook: isOpeningPhaseBook,
      prevOpponentClassification: prevAnalysis?.classification || null,
    });
    setCustomMoveAnalyses((prev) => ({ ...prev, [pending.nodeId]: analysis }));
  }, [liveEval, variationTree, activeReview, customMoveAnalyses]);

  const filteredAnalysisGames = useMemo(() => {
    const q = analysisGameQuery.trim().toLowerCase();
    return games.filter((g) => {
      if (analysisGameFilter === "reviewed" && !g.is_reviewed) return false;
      if (analysisGameFilter === "unreviewed" && g.is_reviewed) return false;
      if (
        analysisGameFilter === "bot" &&
        !["bot", "vs_engine", "engine_vs_engine", "opening_bot"].includes(g.source)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.white_player.toLowerCase().includes(q) ||
        g.black_player.toLowerCase().includes(q) ||
        (g.opening_name || "").toLowerCase().includes(q) ||
        (g.eco || "").toLowerCase().includes(q) ||
        g.result.toLowerCase().includes(q) ||
        g.source.toLowerCase().includes(q)
      );
    });
  }, [games, analysisGameQuery, analysisGameFilter]);

  const triggerPositionAnalysis = useCallback(
    async (fen: string) => {
      setEngineAnalyzing(true);
      setLiveEval({
        fen,
        depth: 0,
        eval_cp: null,
        mate: null,
        best_move_uci: null,
        pv_uci: [],
        multipv: [],
      });
      try {
        await sharedEngine.init(
          engineSettings.useMultiThread,
          engineSettings.engineId,
          engineSettings.profile
        );
        const result = await sharedEngine.analyzePosition(fen, {
          depth: engineSettings.depth,
          movetimeMs: 0,
          skillLevel: 20,
          multiPv: engineSettings.multiPv,
          engineId: engineSettings.engineId,
          profile: engineSettings.profile,
          useMultiThread: engineSettings.useMultiThread,
          onUpdate: (partial) => {
            if (partial.depth > 0) {
              setLiveEval(partial);
            }
          },
        });
        if (result.fen === fen && (result.depth > 0 || result.best_move_uci)) {
          setLiveEval(result);
        }
      } catch {
        // ignore if cancelled or worker unavailable
      } finally {
        setEngineAnalyzing(false);
      }
    },
    [
      engineSettings.depth,
      engineSettings.multiPv,
      engineSettings.useMultiThread,
      engineSettings.engineId,
      engineSettings.profile,
      setEngineAnalyzing,
      setLiveEval,
    ]
  );

  useEffect(() => {
    if (!user || activeTab !== "analysis" || !engineSettings.autoAnalyze || reviewProgress.running) {
      return;
    }
    setHintArrows([]);
    const timer = window.setTimeout(() => {
      triggerPositionAnalysis(activeFen);
    }, 150);
    return () => {
      window.clearTimeout(timer);
      if (!useAppStore.getState().reviewProgress.running) {
        sharedEngine.stopSearch();
      }
    };
  }, [user, activeTab, activeFen, engineSettings.autoAnalyze, reviewProgress.running, triggerPositionAnalysis]);

  const handleToggleEngine = useCallback(() => {
    if (engineAnalyzing) {
      sharedEngine.stopSearch();
      setEngineAnalyzing(false);
    } else {
      triggerPositionAnalysis(activeFen);
    }
  }, [engineAnalyzing, activeFen, setEngineAnalyzing, triggerPositionAnalysis]);

  const handleBoardMoveAttempt = useCallback(
    (from: string, to: string, promotion?: string): boolean => {
      const chess = new Chess(activeFen);
      try {
        const move = chess.move({ from, to, promotion: promotion || "q" });
        if (!move) return false;
        const uci = `${from}${to}${move.promotion || ""}`;
        const fenAfter = chess.fen();
        const res = insertMoveIntoTree(variationTree, activeNode.id, {
          uci,
          san: move.san,
          fenAfter,
          source: "custom",
        });

        const nextPly = (activeNode.ply || 0) + 1;
        const nextMoveNum = Math.ceil(nextPly / 2);
        const moverColor: "white" | "black" = move.color === "w" ? "white" : "black";

        // Snapshot current eval as pre-move eval if not cached yet
        if (!evalCacheRef.current.has(activeFen) && liveEval?.fen === activeFen && liveEval.depth > 0) {
          evalCacheRef.current.set(activeFen, liveEval);
        }

        // Only evaluate as what-if if node isn't already classified as mainline
        const insertedNode = findNodeById(res.tree, res.insertedNodeId);
        if (insertedNode && insertedNode.source !== "mainline") {
          pendingWhatIfRef.current = {
            nodeId: res.insertedNodeId,
            fenBefore: activeFen,
            fenAfter,
            uci,
            san: move.san,
            ply: nextPly,
            moveNumber: nextMoveNum,
            color: moverColor,
          };
          // Ensure pre-move eval exists cleanly if user played before auto-analyze finished
          if (!evalCacheRef.current.has(activeFen)) {
            sharedEngine
              .analyzePosition(activeFen, { depth: 10, movetimeMs: 0, multiPv: 2, skillLevel: 20 })
              .then((preRes) => {
                if (preRes.depth > 0) {
                  evalCacheRef.current.set(activeFen, preRes);
                }
              })
              .catch(() => {});
          }
        }

        setVariationTree(res.tree);
        setActiveNodeId(res.insertedNodeId);
        playChessSound(
          classifyMoveSound({
            san: move.san,
            flags: move.flags,
            captured: move.captured,
            isCheck: chess.inCheck(),
            isGameOver: chess.isGameOver(),
          })
        );
        return true;
      } catch {
        return false;
      }
    },
    [activeFen, variationTree, activeNode.id, activeNode.ply, liveEval, setVariationTree, setActiveNodeId]
  );

  const handleNavigate = useCallback(
    (dir: "first" | "prev" | "next" | "last") => {
      if (dir === "first") {
        setActiveNodeId("root");
      } else if (dir === "prev") {
        const parent = findParentById(variationTree, activeNode.id);
        if (parent) setActiveNodeId(parent.id);
      } else if (dir === "next") {
        if (activeNode.children.length > 0) {
          const nextNode = activeNode.children[0];
          setActiveNodeId(nextNode.id);
          playChessSound(classifyMoveSound({ san: nextNode.san }));
        }
      } else if (dir === "last") {
        let curr = activeNode;
        while (curr.children.length > 0) {
          curr = curr.children[0];
        }
        setActiveNodeId(curr.id);
      }
    },
    [variationTree, activeNode, setActiveNodeId]
  );

  const handleRunGameReview = async () => {
    if (!activeGame) return;
    sharedEngine.stopSearch();
    setEngineAnalyzing(false);
    const totalPositions = activeGame.moves_json.length + 1;
    const presetInfo = getReviewPresetDepths(
      engineSettings.reviewSpeedPreset || "balanced",
      engineSettings.depth
    );
    const reviewDepth = presetInfo.deepDepth;
    const startedAtMs = Date.now();
    setReviewProgress({ running: true, done: 0, total: totalPositions, startedAtMs, etaMs: null });
    setAnalysisSubTab("review");
    setReviewStep("summary");

    try {
      const openings = await getOpeningsBundle().catch(() => ({ eco_by_epd: {} as any }));
      const { evaluations: evals, stats } = await sharedEngine.analyzeFullGameWithStats(
        activeGame.moves_json,
        activeGame.initial_fen,
        {
          quickDepth: presetInfo.quickDepth,
          depth: reviewDepth,
          movetimeMs: engineSettings.reviewMovetimeMs,
          engineId: engineSettings.engineId,
          profile: engineSettings.profile,
          ecoByEpd: openings.eco_by_epd,
          onPass1Complete: (pass1Evals) => {
            const pass1Local = analyzeGameReviewLocal(
              activeGame.moves_json,
              pass1Evals,
              openings.eco_by_epd,
              {
                engineName: sharedEngine.getEngineDisplayName(),
                depth: presetInfo.quickDepth,
                whiteElo: activeGame.white_elo,
                blackElo: activeGame.black_elo,
                result: activeGame.result,
                userRating: getSavedUserRating(),
              }
            );
            setActiveReview({
              id: `rev-pass1-${activeGame.id}`,
              game_id: activeGame.id,
              engine_name: sharedEngine.getEngineDisplayName(),
              depth: presetInfo.quickDepth,
              summary: {
                ...pass1Local.summary,
                review_speed_preset: presetInfo.preset,
                is_refining: true,
              },
              moves_analysis: pass1Local.moves_analysis,
            });
          },
          onProgress: (done, total) => {
            const elapsedMs = Date.now() - startedAtMs;
            const avgPerPos = done > 0 ? elapsedMs / done : 0;
            const remaining = Math.max(0, total - done);
            const etaMs = done >= 1 ? avgPerPos * remaining : null;
            setReviewProgress({ running: true, done, total, startedAtMs, etaMs });
          },
        }
      );

      const res = await apiRequest<{ review: any; puzzles_created: number }>(
        `/api/reviews/${activeGame.id}`,
        {
          method: "POST",
          body: JSON.stringify({
            engine_name: sharedEngine.getEngineDisplayName(),
            depth: reviewDepth,
            evaluations: evals,
            generate_puzzles: true,
          }),
        }
      );
      await fetchGames();
      if (res.review?.summary) {
        res.review.summary.review_speed_preset = presetInfo.preset;
        res.review.summary.review_stats = stats;
        res.review.summary.is_refining = false;
      }
      setActiveReview(res.review);
      pushToast(
        `Game Review complete in ${(stats.totalMs / 1000).toFixed(1)}s! ${res.puzzles_created} puzzle(s) generated.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Game review failed", "error");
    } finally {
      setReviewProgress({ running: false, done: 0, total: 0, startedAtMs: 0, etaMs: null });
    }
  };

  const handleAddEngineLine = (pvUci: string[], evalCp: number | null, mate: number | null) => {
    const res = insertEngineLineIntoTree(
      variationTree,
      activeNode.id,
      activeFen,
      pvUci,
      evalCp,
      mate
    );
    setVariationTree(res.tree);
    setActiveNodeId(res.firstChildId);
    pushToast("Engine variation added to tree (original game preserved)", "success");
  };

  const handleSaveVariationTree = async (name: string) => {
    if (!activeGame) {
      pushToast("Open or import a game first to save variations", "error");
      return;
    }
    await apiRequest(`/api/variations/${activeGame.id}`, {
      method: "POST",
      body: JSON.stringify({ name: name || "Analysis Tree", tree_json: variationTree }),
    });
    await refreshSavedVariations(activeGame.id);
    pushToast("Variation tree saved!", "success");
  };

  const handleLoadSavedVariation = (sv: SavedVariation) => {
    setVariationTree(sv.tree_json);
    setActiveNodeId(sv.tree_json.children[0]?.id || "root");
    pushToast(`Loaded variation "${sv.name}"`, "info");
  };

  const boardArrows = useMemo<Arrow[]>(() => {
    if (reviewStep === "board" && !reviewShowArrows) {
      return [];
    }
    const arrows: Arrow[] = [...hintArrows];
    if (liveEval?.multipv?.length && engineSettings.autoAnalyze) {
      liveEval.multipv.slice(0, 2).forEach((line, idx) => {
        const uci = line.pv_uci?.[0];
        if (uci && uci.length >= 4) {
          arrows.push({
            startSquare: uci.slice(0, 2),
            endSquare: uci.slice(2, 4),
            color: idx === 0 ? "rgba(16, 185, 129, 0.72)" : "rgba(56, 189, 248, 0.45)",
          });
        }
      });
    }
    return arrows;
  }, [hintArrows, liveEval, engineSettings.autoAnalyze, reviewStep, reviewShowArrows]);

  if (shareSlug) {
    return (
      <SharedAnalysisView
        slug={shareSlug}
        onExitShare={() => {
          window.history.replaceState({}, "", "/");
          setShareSlug(null);
        }}
      />
    );
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen cl-app-shell flex items-center justify-center text-xs text-slate-400">
        Initializing ChessLab…
      </div>
    );
  }

  if (!user) {
    return <AuthView />;
  }

  const navItems: Array<{ id: AppTab; label: string; icon: React.ReactNode }> = [
    { id: "analysis", label: "Analysis", icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: "library", label: "Library", icon: <FolderKanban className="w-4 h-4" /> },
    { id: "play", label: "Play", icon: <Swords className="w-4 h-4" /> },
    { id: "explorer", label: "Openings", icon: <BookOpen className="w-4 h-4" /> },
    { id: "analytics", label: "Analytics", icon: <BarChart3 className="w-4 h-4" /> },
    { id: "training", label: "Training", icon: <Brain className="w-4 h-4" /> },
    { id: "tools", label: "Tools", icon: <Wrench className="w-4 h-4" /> },
  ];

  const isLight = theme === "light";

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-hidden cl-app-shell flex flex-col">
      {/* Main Hub Top Bar — hidden inside isolated full-screen workspaces; safe-area cleared on Android */}
      {!inWorkspace && (
        <header
          className={`sticky top-0 z-30 border-b cl-safe-top ${
            isLight
              ? "bg-white border-zinc-200/80"
              : "bg-[#0c0e11] border-[var(--cl-border)]"
          }`}
        >
        <div className="max-w-[1600px] mx-auto px-2.5 sm:px-5 h-12 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 font-semibold text-sm tracking-tight shrink-0">
              <div className="w-7 h-7 rounded-md bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Crown className="w-3.5 h-3.5" />
              </div>
              <span className={`whitespace-nowrap ${isLight ? "text-zinc-900" : "text-[#eceae4]"}`}>
                ChessLab
              </span>
            </div>

            <nav className="hidden md:flex items-center gap-1 ml-1">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => setActiveTab(item.id)}
                  className={`h-8 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    activeTab === item.id
                      ? "bg-emerald-600 text-white"
                      : isLight
                      ? "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                      : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
                  }`}
                >
                  {item.icon}
                  <span className="hidden xl:inline">{item.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              title="Import Games or Positions (up to 10,000)"
              className="h-8 px-2.5 sm:px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Import</span>
            </button>

            <button
              type="button"
              onClick={() => setTheme(isLight ? "dark" : "light")}
              title="Toggle Day / Night Mode"
              className={`w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                isLight
                  ? "border-zinc-200 hover:bg-zinc-100 text-zinc-700"
                  : "border-slate-800 hover:bg-slate-800 text-slate-300"
              }`}
            >
              {isLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              title={`Profile & Login (${user.username})`}
              aria-label="Profile and Login"
              className={`w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                isLight
                  ? "border-zinc-200 hover:bg-zinc-100 text-zinc-700"
                  : "border-slate-800 hover:bg-slate-800 text-slate-300"
              }`}
            >
              <UserCircle2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => openSettings(null)}
              title="Themes, Engines, Sound & API Key Settings"
              className={`w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                isLight
                  ? "border-zinc-200 hover:bg-zinc-100 text-zinc-700"
                  : "border-slate-800 hover:bg-slate-800 text-slate-300"
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            <div className="hidden sm:flex items-center gap-1.5 pl-2 ml-0.5 border-l border-slate-800/40 text-xs">
              <span className="font-medium truncate max-w-[110px]">{user.username}</span>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-rose-500/15 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Mobile nav with right-edge fade hint so horizontal scroll is obvious */}
        <div className="md:hidden relative">
          <div className="flex items-center gap-1 overflow-x-auto px-3 pr-8 pb-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 shrink-0 ${
                  activeTab === item.id
                    ? "bg-emerald-600 text-white"
                    : isLight
                    ? "bg-zinc-100 text-zinc-700"
                    : "bg-slate-900 text-slate-300 border border-slate-800"
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute right-0 top-0 bottom-2 w-8 flex items-center justify-end pr-1 bg-gradient-to-l ${
              isLight ? "from-white via-white/80 to-transparent text-zinc-500" : "from-slate-950 via-slate-950/80 to-transparent text-slate-400"
            }`}
          >
            <span className="text-xs font-bold leading-none">›</span>
          </div>
        </div>
      </header>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1600px] w-full overflow-x-hidden mx-auto p-2 sm:p-2.5 min-w-0 flex flex-col">
        {activeTab === "analysis" && reviewStep === "summary" && (
          <div className="max-w-3xl mx-auto space-y-3 w-full min-w-0">
            <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs cl-safe-top">
              <button
                type="button"
                onClick={() => setReviewStep("none")}
                className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <span className="font-semibold text-white text-sm truncate flex-1 min-w-0">
                Game Review Summary
              </span>
              <button
                type="button"
                onClick={() => setAnalysisSettingsOpen(true)}
                aria-label="Review Settings"
                className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
            <GameReviewPanel
              game={activeGame}
              review={activeReview}
              progress={reviewProgress}
              onRunReview={handleRunGameReview}
              onJumpToPly={(ply) => {
                const target = findMainlineNodeAtPly(variationTree, ply);
                setActiveNodeId(target.id);
                setAnalysisSubTab("moves");
                setReviewStep("board");
              }}
              onExportReport={(fmt) => {
                if (!activeGame) return;
                downloadFileFromApi(
                  `/api/reviews/${activeGame.id}/report?format=${fmt}`,
                  `chesslab-report-${activeGame.id.slice(0, 8)}.${fmt === "json" ? "json" : "md"}`
                );
              }}
            />
            {activeReview && (
              <button
                type="button"
                onClick={() => {
                  const first = findMainlineNodeAtPly(variationTree, 1);
                  setActiveNodeId(first.id);
                  setAnalysisSubTab("moves");
                  setReviewStep("board");
                  requestAnimationFrame(() => {
                    if (reviewBoardTopRef.current) {
                      reviewBoardTopRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
                    } else {
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }
                  });
                }}
                className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm cursor-pointer"
              >
                Start Move-by-Move Review →
              </button>
            )}
          </div>
        )}

        {activeTab === "analysis" && reviewStep !== "summary" && (
          <div className="space-y-2.5 w-full max-w-full min-w-0">
            {(analysisFocusMode || reviewStep === "board") && (
              <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs cl-safe-top">
                <button
                  type="button"
                  onClick={() => {
                    if (reviewStep === "board") {
                      setReviewStep("summary");
                    } else {
                      setAnalysisFocusMode(false);
                      setActiveTab("library");
                    }
                  }}
                  className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {reviewStep === "board" ? "Summary" : "Library"}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-white truncate">
                    {activeGame
                      ? `${activeGame.white_player} vs ${activeGame.black_player}`
                      : "Analysis Board"}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate font-mono">
                    {activeGame?.result || ""}
                    {activeGame?.eco ? ` • ${activeGame.eco}` : ""}
                    {activeGame?.opening_name ? ` ${activeGame.opening_name}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {reviewStep !== "board" && (
                    <button
                      type="button"
                      onClick={() => setReviewStep("summary")}
                      disabled={!activeGame}
                      className="h-8 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{activeReview ? "Summary" : "Review"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAnalysisSettingsOpen(true)}
                    aria-label="Analysis Settings"
                    title="Analysis Settings"
                    className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          <div
            className={`grid gap-3 items-stretch w-full max-w-full min-w-0 ${
              reviewStep === "board"
                ? "md:grid-cols-[auto_1fr]"
                : "xl:grid-cols-[auto_370px_340px] md:grid-cols-[auto_minmax(280px,1fr)]"
            }`}
          >
            {/* Board Column */}
            <div ref={reviewBoardTopRef} className="flex flex-col gap-2 w-full max-w-full min-w-0 scroll-mt-3">
              {/* Compact Game Header + Direct Search & Filter (hidden in Analysis/Review Focus Mode) */}
              {!analysisFocusMode && reviewStep !== "board" && (
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-2.5 space-y-2 text-xs text-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1 basis-[200px]">
                    {games.length > 0 ? (
                      <select
                        value={activeGame?.id || ""}
                        onChange={(e) => e.target.value && selectGame(e.target.value)}
                        aria-label="Select game for analysis"
                        className="h-8 px-2 rounded-md bg-slate-950 border border-slate-800 text-xs w-full sm:w-auto sm:flex-1 sm:max-w-[320px] min-w-0"
                      >
                        {filteredAnalysisGames.slice(0, 200).map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.is_reviewed ? "★ " : ""}
                            {g.white_player} vs {g.black_player} ({g.result})
                            {g.eco ? ` • ${g.eco}` : ""}
                          </option>
                        ))}
                        {filteredAnalysisGames.length === 0 && (
                          <option value="">No matching games</option>
                        )}
                      </select>
                    ) : (
                      <span className="font-medium text-slate-300">Free Analysis Board</span>
                    )}
                    {activeNode.id !== "root" && (
                      <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-[11px] text-emerald-400 shrink-0 whitespace-nowrap">
                        {activeNode.move_number}
                        {activeNode.color === "white" ? "." : "..."} {activeNode.san}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleRunGameReview}
                    disabled={!activeGame || reviewProgress.running}
                    title="Run Full Game Review"
                    className="h-8 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span className="font-mono">
                      {reviewProgress.running
                        ? `${reviewProgress.done}/${reviewProgress.total}${
                            formatEtaLabel(reviewProgress.etaMs)
                              ? ` • ${formatEtaLabel(reviewProgress.etaMs)}`
                              : ""
                          }`
                        : "Review"}
                    </span>
                  </button>
                </div>

                {games.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="relative flex-1 min-w-[150px]">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={analysisGameQuery}
                        onChange={(e) => setAnalysisGameQuery(e.target.value)}
                        placeholder="Search player, ECO, opening, result..."
                        className="w-full h-7 pl-8 pr-2.5 rounded-md bg-slate-950 border border-slate-800 text-[11px]"
                      />
                    </div>
                    <select
                      value={analysisGameFilter}
                      onChange={(e) => setAnalysisGameFilter(e.target.value as any)}
                      aria-label="Filter games in Analysis"
                      className="h-7 px-2 rounded-md bg-slate-950 border border-slate-800 text-[11px]"
                    >
                      <option value="all">All ({games.length})</option>
                      <option value="reviewed">Analyzed</option>
                      <option value="unreviewed">Unanalyzed</option>
                      <option value="bot">Bots / Local</option>
                    </select>
                  </div>
                )}
              </div>
              )}

              {/* True upward-only Coach Bubble lock (Δy = 0px) + top/bottom captured material strips */}
              <div
                className={`${
                  reviewStep === "board" && !reviewShowCoachBubble
                    ? "pt-1"
                    : "pt-[152px] sm:pt-[136px]"
                } w-full max-w-full min-w-0 flex flex-col items-center`}
              >
                <div
                  className="relative w-full max-w-full min-w-0 space-y-1"
                  style={{ maxWidth: showAnalysisEvalBar ? analysisBoardWidth + 36 : analysisBoardWidth }}
                >
                  {!(reviewStep === "board" && !reviewShowCoachBubble) && (
                    <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
                      <OfflineCoachBubble
                        fenBefore={activeFenBefore}
                        moveUci={activeNode.id !== "root" ? activeNode.uci : null}
                        moveSan={activeNode.id !== "root" ? activeNode.san : null}
                        ply={activeNode.ply}
                        moveAnalysis={activeMoveAnalysis}
                        openingName={activeGame?.opening_name}
                        bestMoveUci={liveEval?.best_move_uci}
                        voiceChannel="coach"
                      />
                    </div>
                  )}
                  {(() => {
                    const { topSide, bottomSide } = getOrientationSides(boardOrientation);
                    const topName = topSide === "white" ? activeGame?.white_player : activeGame?.black_player;
                    const bottomName = bottomSide === "white" ? activeGame?.white_player : activeGame?.black_player;
                    return (
                      <>
                        <CapturedMaterialStrip fen={activeFen} side={topSide} label={topName} />
                        <div className="flex items-start gap-2 justify-center w-full max-w-full min-w-0">
                          {showAnalysisEvalBar && (
                            <EvalBar
                              evalCp={liveEval?.eval_cp ?? activeMoveAnalysis?.eval_after_cp}
                              mate={liveEval?.mate ?? activeMoveAnalysis?.mate_after ?? null}
                              orientation={boardOrientation}
                              heightPx={analysisBoardWidth}
                              fen={activeFen}
                            />
                          )}
                          <div style={{ maxWidth: analysisBoardWidth }} className="flex-1 max-w-full min-w-0">
                            <AnalysisBoard
                              fen={activeFen}
                              orientation={boardOrientation}
                              boardThemeId={boardThemeId}
                              pieceThemeId={pieceThemeId}
                              onMoveAttempt={handleBoardMoveAttempt}
                              onFlip={() =>
                                setBoardOrientation(boardOrientation === "white" ? "black" : "white")
                              }
                              onNavigate={handleNavigate}
                              onReset={() => {
                                if (
                                  variationTree.children.length > 0 &&
                                  !window.confirm("Reset board and clear the move list?")
                                ) {
                                  return;
                                }
                                setVariationTree(createInitialTree(STANDARD_FEN, []));
                                setActiveNodeId("root");
                                setActiveReview(null);
                                setCustomMoveAnalyses({});
                                setHintArrows([]);
                                pushToast("Board reset to starting position", "info");
                              }}
                              onToggleEngine={handleToggleEngine}
                              onHint={
                                reviewStep === "board"
                                  ? undefined
                                  : () => {
                                      if (liveEval?.best_move_uci) {
                                        setHintArrows([
                                          {
                                            startSquare: liveEval.best_move_uci.slice(0, 2),
                                            endSquare: liveEval.best_move_uci.slice(2, 4),
                                            color: "#f59e0b",
                                          },
                                        ]);
                                      }
                                    }
                              }
                              arrows={boardArrows}
                              lastMoveUci={activeNode.uci}
                              moveAnalysis={activeMoveAnalysis}
                              showClassification={reviewStep === "board" ? reviewShowClassification : true}
                              activeNode={activeNode}
                              boardWidth={analysisBoardWidth}
                            />
                          </div>
                        </div>
                        <CapturedMaterialStrip fen={activeFen} side={bottomSide} label={bottomName} />
                      </>
                    );
                  })()}
                </div>
              </div>
              {/* Compact Bottom Action Bar for Review Board */}
              {reviewStep === "board" && (
                <div
                  style={{ maxWidth: showAnalysisEvalBar ? analysisBoardWidth + 28 : analysisBoardWidth }}
                  className="w-full grid grid-cols-4 gap-1.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => handleNavigate("prev")}
                    className="h-9 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
                  >
                    ← Prev
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      // Chess.com-style "Show": step back to position BEFORE the played move and display the best-move arrow + continuation line
                      const bestUci = activeMoveAnalysis?.best_move_uci;
                      const pv = activeMoveAnalysis?.pv_uci || (bestUci ? [bestUci] : []);
                      if (activeMoveAnalysis && activeNode.ply > 0 && bestUci && bestUci.length >= 4) {
                        const parent = findParentById(variationTree, activeNode.id);
                        if (parent) {
                          setActiveNodeId(parent.id);
                          setHintArrows([
                            {
                              startSquare: bestUci.slice(0, 2),
                              endSquare: bestUci.slice(2, 4),
                              color: "#10b981",
                            },
                          ]);
                          if (pv.length > 0) {
                            const { tree: updated } = insertEngineLineIntoTree(
                              variationTree,
                              parent.id,
                              parent.fen,
                              pv.slice(0, 6),
                              activeMoveAnalysis.eval_before_cp ?? null,
                              activeMoveAnalysis.mate_before ?? null
                            );
                            setVariationTree(updated);
                          }
                          return;
                        }
                      }
                      const fallbackUci = bestUci || liveEval?.best_move_uci;
                      if (fallbackUci && fallbackUci.length >= 4) {
                        setHintArrows([
                          {
                            startSquare: fallbackUci.slice(0, 2),
                            endSquare: fallbackUci.slice(2, 4),
                            color: "#10b981",
                          },
                        ]);
                      }
                    }}
                    className="h-9 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium cursor-pointer"
                  >
                    Show
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      // Chess.com-style "Best": play the engine's best move from the position BEFORE the played move
                      const bestUci = activeMoveAnalysis?.best_move_uci;
                      if (activeMoveAnalysis && activeNode.ply > 0 && bestUci && bestUci.length >= 4) {
                        const parent = findParentById(variationTree, activeNode.id);
                        if (parent) {
                          try {
                            const b = new Chess(parent.fen);
                            const m = b.move({
                              from: bestUci.slice(0, 2),
                              to: bestUci.slice(2, 4),
                              promotion: bestUci[4] || undefined,
                            });
                            if (m) {
                              const { tree: nextTree, insertedNodeId } = insertMoveIntoTree(
                                variationTree,
                                parent.id,
                                {
                                  uci: bestUci,
                                  san: m.san,
                                  fenAfter: b.fen(),
                                  source: "engine",
                                }
                              );
                              setVariationTree(nextTree);
                              setActiveNodeId(insertedNodeId);
                              setHintArrows([
                                {
                                  startSquare: bestUci.slice(0, 2),
                                  endSquare: bestUci.slice(2, 4),
                                  color: "#10b981",
                                },
                              ]);
                            }
                          } catch {
                            // ignore invalid move
                          }
                          return;
                        }
                      }
                      const fallbackUci = bestUci || liveEval?.best_move_uci;
                      if (fallbackUci && fallbackUci.length >= 4) {
                        handleBoardMoveAttempt(fallbackUci.slice(0, 2), fallbackUci.slice(2, 4), fallbackUci[4]);
                      }
                    }}
                    className="h-9 rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-300 font-medium cursor-pointer"
                  >
                    Best
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavigate("next")}
                    className="h-9 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>

            {/* Middle Column: Moves / Variations (Review Summary strictly on first Summary step, never on Review Board) */}
            <div className="flex flex-col gap-2.5 w-full max-w-full min-w-0 min-h-0 xl:max-h-[calc(100dvh-76px)] overflow-y-auto overflow-x-hidden pr-0.5">
              {reviewStep !== "board" && (
                <div className="cl-tab-group flex-wrap min-w-0">
                  <button
                    type="button"
                    onClick={() => setAnalysisSubTab("moves")}
                    className={`flex-1 h-7 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      analysisSubTab === "moves"
                        ? "bg-emerald-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Moves &amp; Engine
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnalysisSubTab("review")}
                    className={`flex-1 h-7 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      analysisSubTab === "review"
                        ? "bg-emerald-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Game Review {activeReview ? "• Ready" : ""}
                  </button>
                </div>
              )}

              {reviewStep === "board" || analysisSubTab === "moves" ? (
                <MoveListAndVariations
                  tree={variationTree}
                  activeNodeId={activeNode.id}
                  activeFen={activeFen}
                  liveEval={liveEval}
                  engineAnalyzing={engineAnalyzing}
                  review={activeReview}
                  showClassification={reviewStep === "board" ? reviewShowClassification : true}
                  customMoveAnalyses={customMoveAnalyses}
                  savedVariations={savedVariations}
                  onSelectNode={setActiveNodeId}
                  onAddEngineLine={handleAddEngineLine}
                  onAnnotateNode={(nodeId, comment, nag) =>
                    setVariationTree(annotateNodeInTree(variationTree, nodeId, { comment, nag }))
                  }
                  onDeleteBranch={(nodeId) => {
                    const updated = deleteVariationBranch(variationTree, nodeId);
                    setVariationTree(updated);
                    if (activeNodeId === nodeId) setActiveNodeId("root");
                  }}
                  onSaveVariationTree={handleSaveVariationTree}
                  onLoadSavedVariation={handleLoadSavedVariation}
                  onExportVariationPgn={(varId) =>
                    activeGame &&
                    downloadFileFromApi(
                      `/api/variations/${activeGame.id}/${varId}/export/pgn`,
                      `variation-${varId.slice(0, 8)}.pgn`
                    )
                  }
                  onToggleEngine={handleToggleEngine}
                />
              ) : activeReview && !reviewProgress.running ? (
                <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">Game Review Saved</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {activeReview.engine_name} • Depth {activeReview.depth} — ready to view instantly without re-analyzing.
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setReviewStep("summary")}
                      className="h-9 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
                    >
                      View Summary
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const first = findMainlineNodeAtPly(variationTree, 1);
                        setActiveNodeId(first.id);
                        setAnalysisSubTab("moves");
                        setReviewStep("board");
                      }}
                      className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                    >
                      Move-by-Move Review
                    </button>
                  </div>
                  <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <span>Depth</span>
                      <select
                        value={engineSettings.depth}
                        onChange={(e) =>
                          useAppStore.getState().setEngineSettings({ depth: Number(e.target.value) })
                        }
                        title="Game Review search depth (up to 60)"
                        className="h-8 px-2 rounded-md bg-slate-950 border border-slate-700 text-xs font-mono text-slate-200 cursor-pointer"
                      >
                        {[10, 12, 14, 16, 18, 20, 24, 30, 40, 50, 60].map((d) => (
                          <option key={d} value={d}>
                            Depth {d}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={handleRunGameReview}
                      className="h-8 px-3 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Re-run Review
                    </button>
                  </div>
                </div>
              ) : (
                <GameReviewPanel
                  game={activeGame}
                  review={activeReview}
                  progress={reviewProgress}
                  onRunReview={handleRunGameReview}
                  onJumpToPly={(ply) => {
                    const target = findMainlineNodeAtPly(variationTree, ply);
                    setActiveNodeId(target.id);
                    setAnalysisSubTab("moves");
                    setReviewStep("board");
                  }}
                  onExportReport={(fmt) => {
                    if (!activeGame) return;
                    downloadFileFromApi(
                      `/api/reviews/${activeGame.id}/report?format=${fmt}`,
                      `chesslab-report-${activeGame.id.slice(0, 8)}.${fmt === "json" ? "json" : "md"}`
                    );
                  }}
                />
              )}
            </div>

            {/* Right Column: Personal AI Learner (hidden inside isolated Review Board to keep focus on Move List & controls) */}
            {reviewStep !== "board" && (
              <div className="xl:col-span-1 lg:col-span-2 w-full max-w-full min-w-0">
                <CoachSidebar
                  fen={activeFen}
                  gameId={activeGame?.id}
                  activeNode={activeNode}
                  liveEval={liveEval}
                  moveAnalysis={activeMoveAnalysis}
                  moveHistorySan={activeMoveHistorySan}
                />
              </div>
            )}
          </div>
          </div>
        )}

        {activeTab === "library" && (
          <ErrorBoundary sectionName="Game Library">
            <Suspense fallback={<TabLoadingFallback />}>
              <GameLibrary onOpenImport={() => setImportOpen(true)} />
            </Suspense>
          </ErrorBoundary>
        )}
        {activeTab === "play" && (
          <ErrorBoundary sectionName="Play vs Engine">
            <Suspense fallback={<TabLoadingFallback />}>
              <PlayVsEngineView />
            </Suspense>
          </ErrorBoundary>
        )}
        {activeTab === "explorer" && (
          <ErrorBoundary sectionName="Openings Explorer">
            <Suspense fallback={<TabLoadingFallback />}>
              <OpeningExplorerView />
            </Suspense>
          </ErrorBoundary>
        )}
        {/* Keep Analytics mounted once visited so switching back is truly 0ms instant */}
        {analyticsVisited && (
          <div className={activeTab === "analytics" ? "w-full" : "hidden"}>
            <ErrorBoundary sectionName="Analytics Dashboard">
              <Suspense fallback={<TabLoadingFallback />}>
                <AnalyticsView />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
        {activeTab === "training" && (
          <ErrorBoundary sectionName="Training & Puzzles">
            <Suspense fallback={<TabLoadingFallback />}>
              <TrainingView />
            </Suspense>
          </ErrorBoundary>
        )}
        {activeTab === "tools" && (
          <ErrorBoundary sectionName="Tools & Position Compare">
            <Suspense fallback={<TabLoadingFallback />}>
              <ToolsAndCompareView />
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <ProfileModal open={profileModalOpen} onClose={() => setProfileModalOpen(false)} />
      <SettingsModal open={settingsOpen} onClose={closeSettings} />
      <WorkspaceSettingsSheet
        open={analysisSettingsOpen}
        onClose={() => setAnalysisSettingsOpen(false)}
        title={reviewStep === "none" ? "Analysis Settings" : "Review Settings"}
        voiceChannel="coach"
        showEvalToggle
        evalEnabled={showAnalysisEvalBar}
        onToggleEval={() => setShowAnalysisEvalBar((v) => !v)}
        showEngineDepth
        engineDepth={engineSettings.depth}
        onChangeEngineDepth={(d) => useAppStore.getState().setEngineSettings({ depth: d })}
      >
        {reviewStep === "board" && (
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
              <span className="font-medium text-slate-200">Show arrows</span>
              <input
                type="checkbox"
                checked={reviewShowArrows}
                onChange={(e) => setReviewShowArrows(e.target.checked)}
                className="accent-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
              <span className="font-medium text-slate-200">Show move classification</span>
              <input
                type="checkbox"
                checked={reviewShowClassification}
                onChange={(e) => setReviewShowClassification(e.target.checked)}
                className="accent-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
              <span className="font-medium text-slate-200">Show coach bubble</span>
              <input
                type="checkbox"
                checked={reviewShowCoachBubble}
                onChange={(e) => setReviewShowCoachBubble(e.target.checked)}
                className="accent-emerald-500"
              />
            </label>
          </div>
        )}
      </WorkspaceSettingsSheet>

      {/* Toast Notifications — hidden behind/when modals are open so headers stay visible */}
      {!settingsOpen && !importOpen && !profileModalOpen && (
        <div
          className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+76px)] sm:bottom-4 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-4 z-40 space-y-1.5 max-w-[92vw] sm:max-w-sm pointer-events-none"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              onClick={() => dismissToast(t.id)}
              style={t.type === "error" ? { color: "#ffffff" } : undefined}
              className={`pointer-events-auto px-3 py-2 rounded-lg border text-xs font-medium shadow-md cursor-pointer transition-colors ${
                t.type === "error"
                  ? "bg-rose-700 border-rose-800 text-white"
                  : t.type === "success"
                  ? "bg-emerald-950/95 border-emerald-500/40 text-emerald-200"
                  : "bg-slate-900 border-slate-700 text-slate-200"
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
