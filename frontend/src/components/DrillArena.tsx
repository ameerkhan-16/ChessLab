import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Arrow } from "react-chessboard";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Lightbulb,
  Play,
  RotateCcw,
  Swords,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import { classifyLiveMove } from "../lib/liveClassifier";
import { getOrientationSides } from "../lib/material";
import { getCompletedDrillIds, markDrillCompleted } from "../lib/offlineStorage";
import { StockfishEngineClient } from "../lib/stockfishWorker";
import { formatEvalScore } from "../lib/themes";
import { useResponsiveBoardSize } from "../lib/useResponsiveBoardSize";
import { useAppStore } from "../store/useAppStore";
import { AnalysisBoard } from "./AnalysisBoard";
import { CapturedMaterialStrip } from "./CapturedMaterialStrip";
import { EvalBar } from "./EvalBar";
import { OfflineCoachBubble } from "./OfflineCoachBubble";

export interface DrillItem {
  id: string;
  category: "endgame" | "tactical" | "positional";
  subcategory: string;
  title: string;
  difficulty: string;
  fen: string;
  side_to_move: "white" | "black";
  goal_type: "checkmate" | "win_advantage" | "hold_draw" | "positional_plan";
  recommended_move_uci: string;
  recommended_move_san: string;
  target_eval_cp: number;
  key_squares: string[];
  coach_intro: string;
  coach_tip: string;
  coach_success: string;
}

const GOAL_LABELS: Record<DrillItem["goal_type"], string> = {
  checkmate: "Deliver Checkmate",
  win_advantage: "Convert Winning Advantage",
  hold_draw: "Hold the Draw",
  positional_plan: "Execute Positional Plan",
};

export const DrillArena: React.FC = () => {
  const {
    boardThemeId,
    pieceThemeId,
    engineSettings,
    fetchGames,
    selectGame,
    setActiveTab,
    pushToast,
  } = useAppStore();

  const [drills, setDrills] = useState<DrillItem[]>([]);
  const [category, setCategory] = useState<"all" | "endgame" | "tactical" | "positional">("all");
  const [subFilter, setSubFilter] = useState<string>("all");
  const [activeDrillId, setActiveDrillId] = useState<string>(() => {
    try {
      return localStorage.getItem("chesslab_active_drill_id") || "";
    } catch {
      return "";
    }
  });
  const [drillView, setDrillView] = useState<"list" | "board">("list");
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => getCompletedDrillIds());
  const recordDrillDone = (id: string) => {
    setCompletedIds(markDrillCompleted(id));
  };

  const chessRef = useRef<Chess>(new Chess());
  const engineRef = useRef<StockfishEngineClient | null>(null);

  const [fen, setFen] = useState<string>(new Chess().fen());
  const [movesSan, setMovesSan] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [lastUci, setLastUci] = useState<string | null>(null);
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const [evalCp, setEvalCp] = useState<number | null>(0);
  const [mate, setMate] = useState<number | null>(null);
  const [thinking, setThinking] = useState(false);
  const [drillCompleted, setDrillCompleted] = useState(false);
  const [coachNote, setCoachNote] = useState<{ headline: string; body: string }>({
    headline: "Select a Drill",
    body: "Choose any Endgame, Tactical, or Positional drill to play against Stockfish with live Coach feedback.",
  });

  useEffect(() => {
    apiRequest<DrillItem[]>("/api/training/drills")
      .then((list) => {
        setDrills(list);
        if (list.length > 0) {
          const done = getCompletedDrillIds();
          let savedId = "";
          try {
            savedId = localStorage.getItem("chesslab_active_drill_id") || "";
          } catch {
            // ignore
          }
          const saved = list.find((d) => d.id === savedId);
          const firstIncomplete = list.find((d) => !done.has(d.id));
          const initial = saved || firstIncomplete || list[0];
          setActiveDrillId(initial.id);
          startDrill(initial);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    engineRef.current = new StockfishEngineClient(false, engineSettings.engineId);
    return () => {
      engineRef.current?.terminate();
    };
  }, [engineSettings.engineId]);

  const subcategories = useMemo(() => {
    const base = category === "all" ? drills : drills.filter((d) => d.category === category);
    return Array.from(new Set(base.map((d) => d.subcategory)));
  }, [drills, category]);

  const filteredDrills = useMemo(() => {
    return drills.filter((d) => {
      if (category !== "all" && d.category !== category) return false;
      if (subFilter !== "all" && d.subcategory !== subFilter) return false;
      return true;
    });
  }, [drills, category, subFilter]);

  const activeDrill = useMemo(
    () => drills.find((d) => d.id === activeDrillId) || filteredDrills[0] || null,
    [drills, activeDrillId, filteredDrills]
  );

  const stepDrillBack = () => {
    if (thinking) return;
    const chess = chessRef.current;
    const undone = chess.undo();
    if (!undone) return;
    setRedoStack((prev) => [undone.san, ...prev]);
    const last = chess.history({ verbose: true }).slice(-1)[0];
    setFen(chess.fen());
    setMovesSan(chess.history());
    setLastUci(last ? `${last.from}${last.to}${last.promotion || ""}` : null);
    setArrows([]);
  };

  const stepDrillForward = () => {
    if (thinking || redoStack.length === 0) return;
    const [nextSan, ...rest] = redoStack;
    const chess = chessRef.current;
    const m = chess.move(nextSan);
    if (!m) return;
    setRedoStack(rest);
    setFen(chess.fen());
    setMovesSan(chess.history());
    setLastUci(`${m.from}${m.to}${m.promotion || ""}`);
    setArrows([]);
  };

  const showDrillBestMove = async () => {
    if (!activeDrill || thinking) return;
    const chess = chessRef.current;
    let moveUci = movesSan.length === 0 ? activeDrill.recommended_move_uci : "";
    let moveSan = movesSan.length === 0 ? activeDrill.recommended_move_san : "";
    if (!moveUci && engineRef.current) {
      setThinking(true);
      try {
        const res = await engineRef.current.analyzePosition(chess.fen(), {
          depth: 10,
          movetimeMs: 500,
          multiPv: 1,
          skillLevel: 18,
          engineId: engineSettings.engineId,
        });
        moveUci = res.best_move_uci || "";
      } finally {
        setThinking(false);
      }
    }
    if (moveUci && moveUci.length >= 4) {
      const m = chess.move({
        from: moveUci.slice(0, 2),
        to: moveUci.slice(2, 4),
        promotion: moveUci[4] || undefined,
      });
      if (m) {
        chess.undo();
        moveSan = m.san;
      }
      setArrows([
        {
          startSquare: moveUci.slice(0, 2),
          endSquare: moveUci.slice(2, 4),
          color: "#10b981",
        },
      ]);
      setCoachNote({
        headline: `Best Move: ${moveSan || moveUci}`,
        body: activeDrill.coach_tip || `Play ${moveSan || moveUci} to stay on the winning plan.`,
      });
    }
  };

  const startDrill = (drill: DrillItem) => {
    setActiveDrillId(drill.id);
    const b = new Chess(drill.fen);
    chessRef.current = b;
    setFen(b.fen());
    setMovesSan([]);
    setRedoStack([]);
    setLastUci(null);
    setArrows([]);
    setEvalCp(0);
    setMate(null);
    setThinking(false);
    setDrillCompleted(false);
    setCoachNote({
      headline: `${drill.title} (${drill.difficulty})`,
      body: `${drill.coach_intro} Tip: ${drill.coach_tip}`,
    });

    // Get baseline Stockfish evaluation for the starting drill position
    engineRef.current
      ?.analyzePosition(drill.fen, { depth: 11, movetimeMs: 450, multiPv: 1 })
      .then((res) => {
        setEvalCp(res.eval_cp);
        setMate(res.mate);
      })
      .catch(() => {});
  };

  const evaluateDrillCompletion = (
    drill: DrillItem,
    chessAfter: Chess,
    moveSan: string,
    moveUci: string,
    evalBeforeCp: number | null,
    mateBefore: number | null,
    evalAfterCp: number | null,
    mateAfter: number | null,
    bestUciBefore: string | null,
    plyCount: number
  ) => {
    const sign = drill.side_to_move === "white" ? 1 : -1;
    const cls = classifyLiveMove({
      fenBefore: fen,
      fenAfter: chessAfter.fen(),
      moveUci,
      moveSan,
      ply: plyCount,
      moveNumber: Math.ceil(plyCount / 2),
      color: drill.side_to_move,
      evalBeforeCp,
      mateBefore,
      evalAfterCp,
      mateAfter,
      bestMoveUciBefore: bestUciBefore,
    });

    if (chessAfter.isCheckmate()) {
      const winner = chessAfter.turn() === "w" ? "black" : "white";
      if (winner === drill.side_to_move) {
        setDrillCompleted(true);
        recordDrillDone(drill.id);
        setCoachNote({
          headline: `Checkmate! ${drill.title} Complete`,
          body: drill.coach_success,
        });
        return true;
      }
    }

    if (chessAfter.isDraw() || chessAfter.isStalemate() || chessAfter.isInsufficientMaterial()) {
      if (drill.goal_type === "hold_draw") {
        setDrillCompleted(true);
        recordDrillDone(drill.id);
        setCoachNote({
          headline: `Draw Held! ${drill.title} Complete`,
          body: drill.coach_success,
        });
      } else {
        setCoachNote({
          headline: "Game Drawn — Try Again",
          body: `That ended in a draw, whereas the goal is: ${GOAL_LABELS[drill.goal_type]}. Tip: ${drill.coach_tip}`,
        });
      }
      return true;
    }

    const humanPerspectiveCp = evalAfterCp !== null ? evalAfterCp * sign : null;
    if (
      drill.goal_type === "positional_plan" &&
      (moveUci === drill.recommended_move_uci ||
        (["brilliant", "great", "best", "excellent"].includes(cls.classification) && plyCount >= 2))
    ) {
      setDrillCompleted(true);
      recordDrillDone(drill.id);
      setCoachNote({
        headline: `Plan Executed! (${moveSan})`,
        body: `${drill.coach_success} Stockfish eval: ${formatEvalScore(evalAfterCp, mateAfter)}.`,
      });
      return false;
    }

    if (
      drill.goal_type === "hold_draw" &&
      plyCount >= 6 &&
      humanPerspectiveCp !== null &&
      humanPerspectiveCp >= drill.target_eval_cp
    ) {
      setDrillCompleted(true);
      recordDrillDone(drill.id);
      setCoachNote({
        headline: `Fortress Holding! (${moveSan})`,
        body: `${drill.coach_success} Current eval: ${formatEvalScore(evalAfterCp, mateAfter)}.`,
      });
      return false;
    }

    if (["blunder", "mistake", "missed_win"].includes(cls.classification)) {
      setCoachNote({
        headline: `${moveSan} (${cls.classification.replace("_", " ")})`,
        body: `Stockfish eval shifted to ${formatEvalScore(evalAfterCp, mateAfter)}. ${drill.coach_tip}`,
      });
    } else {
      setCoachNote({
        headline: `${moveSan} — ${cls.classification.toUpperCase()} (${formatEvalScore(evalAfterCp, mateAfter)})`,
        body:
          moveUci === drill.recommended_move_uci
            ? `Spot on! ${drill.coach_success}`
            : `Solid move! Keep pressing toward the goal (${GOAL_LABELS[drill.goal_type]}).`,
      });
    }
    return false;
  };

  const onDrillMove = (from: string, to: string, promotion?: string): boolean => {
    if (!activeDrill || thinking) return false;
    const chess = chessRef.current;
    const turnSide = chess.turn() === "w" ? "white" : "black";
    if (turnSide !== activeDrill.side_to_move || chess.isGameOver()) return false;

    const fenBeforeMove = chess.fen();
    const prevCp = evalCp;
    const prevMate = mate;

    try {
      const mv = chess.move({ from, to, promotion: promotion || "q" });
      if (!mv) return false;
      const uci = `${mv.from}${mv.to}${mv.promotion || ""}`;
      const nextFen = chess.fen();
      const nextHistory = [...movesSan, mv.san];
      setFen(nextFen);
      setMovesSan(nextHistory);
      setLastUci(uci);
      setArrows([]);

      if (engineRef.current) {
        setThinking(true);
        const bestHintBefore = nextHistory.length === 1 ? activeDrill.recommended_move_uci : null;
        engineRef.current
          .analyzePosition(nextFen, {
            depth: 12,
            movetimeMs: 550,
            multiPv: 1,
            skillLevel: 18,
          })
          .then((res) => {
            setEvalCp(res.eval_cp);
            setMate(res.mate);
            const ended = evaluateDrillCompletion(
              activeDrill,
              chess,
              mv.san,
              uci,
              prevCp,
              prevMate,
              res.eval_cp,
              res.mate,
              bestHintBefore,
              nextHistory.length
            );

            if (!ended && !chess.isGameOver() && res.best_move_uci) {
              const opp = chess.move({
                from: res.best_move_uci.slice(0, 2),
                to: res.best_move_uci.slice(2, 4),
                promotion: res.best_move_uci[4] || undefined,
              });
              if (opp) {
                setFen(chess.fen());
                setMovesSan([...nextHistory, opp.san]);
                setLastUci(res.best_move_uci);
                if (chess.isCheckmate()) {
                  setCoachNote({
                    headline: "Checkmated by Stockfish",
                    body: `Reset the drill and try again! Tip: ${activeDrill.coach_tip}`,
                  });
                } else if (chess.isDraw()) {
                  if (activeDrill.goal_type === "hold_draw") {
                    setDrillCompleted(true);
                    recordDrillDone(activeDrill.id);
                    setCoachNote({
                      headline: `Draw Held! ${activeDrill.title} Complete`,
                      body: activeDrill.coach_success,
                    });
                  }
                }
              }
            }
          })
          .catch(() => {})
          .finally(() => setThinking(false));
      } else {
        // Fallback if WASM engine unavailable in test environment
        if (fenBeforeMove === activeDrill.fen && uci === activeDrill.recommended_move_uci) {
          setDrillCompleted(true);
          recordDrillDone(activeDrill.id);
          setCoachNote({
            headline: `Strong Start! (${mv.san})`,
            body: activeDrill.coach_success,
          });
        }
      }
      return true;
    } catch {
      return false;
    }
  };

  const requestDrillHint = async () => {
    if (!activeDrill || thinking) return;
    if (movesSan.length === 0) {
      setArrows([
        {
          startSquare: activeDrill.recommended_move_uci.slice(0, 2),
          endSquare: activeDrill.recommended_move_uci.slice(2, 4),
          color: "#f59e0b",
        },
      ]);
      setCoachNote({
        headline: `Coach Hint: ${activeDrill.recommended_move_san}`,
        body: activeDrill.coach_tip,
      });
      return;
    }
    if (!engineRef.current) return;
    setThinking(true);
    try {
      const res = await engineRef.current.analyzePosition(fen, {
        depth: 12,
        movetimeMs: 600,
        multiPv: 1,
        skillLevel: 20,
      });
      if (res.best_move_uci) {
        setArrows([
          {
            startSquare: res.best_move_uci.slice(0, 2),
            endSquare: res.best_move_uci.slice(2, 4),
            color: "#f59e0b",
          },
        ]);
        setCoachNote({
          headline: "Engine Hint Highlighted",
          body: activeDrill.coach_tip,
        });
      }
    } finally {
      setThinking(false);
    }
  };

  const openInFullAnalysis = async () => {
    if (!activeDrill) return;
    try {
      const res = await apiRequest<{ games: Array<{ id: string }> }>("/api/games/import/fen", {
        method: "POST",
        body: JSON.stringify({
          fen: activeDrill.fen,
          event: `Drill: ${activeDrill.title}`,
          source: "fen_import",
        }),
      });
      await fetchGames();
      if (res.games?.[0]) {
        await selectGame(res.games[0].id);
        setActiveTab("analysis");
      }
    } catch (err: any) {
      pushToast(err?.message || "Could not open drill in analysis", "error");
    }
  };

  const counts = useMemo(
    () => ({
      all: drills.length,
      endgame: drills.filter((d) => d.category === "endgame").length,
      tactical: drills.filter((d) => d.category === "tactical").length,
      positional: drills.filter((d) => d.category === "positional").length,
    }),
    [drills]
  );

  const boardSize = useResponsiveBoardSize(460, 290);

  const openDrill = (d: DrillItem) => {
    try {
      localStorage.setItem("chesslab_active_drill_id", d.id);
    } catch {
      // ignore
    }
    startDrill(d);
    setDrillView("board");
  };

  const goNextDrill = () => {
    const pool = filteredDrills.length > 0 ? filteredDrills : drills;
    if (pool.length === 0) return;
    const idx = pool.findIndex((d) => d.id === activeDrill?.id);
    const next = pool[(idx + 1) % pool.length];
    if (next) openDrill(next);
  };

  // Step 1: Isolated Drills Library List
  if (drillView === "list") {
    return (
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Swords className="w-4 h-4 text-emerald-400" />
              Interactive Drills vs Stockfish ({drills.length} Drills)
            </h3>
            <p className="text-[11px] text-slate-400">
              Pick any Endgame, Tactical, or Positional drill to open its focused Drill Board.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-emerald-400">
              Completed: {completedIds.size}/{drills.length}
            </span>
            {activeDrill && (
              <button
                type="button"
                onClick={() => openDrill(activeDrill)}
                className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                Resume Drill
              </button>
            )}
          </div>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ["all", `All (${counts.all})`],
              ["endgame", `Endgame (${counts.endgame})`],
              ["tactical", `Tactical (${counts.tactical})`],
              ["positional", `Positional (${counts.positional})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCategory(id);
                setSubFilter("all");
              }}
              className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                category === id
                  ? "border-emerald-500 bg-emerald-600 text-white"
                  : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Subcategory filter */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={subFilter}
            onChange={(e) => setSubFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
          >
            <option value="all">All Subcategories ({filteredDrills.length})</option>
            {subcategories.map((sc) => (
              <option key={sc} value={sc}>
                {sc}
              </option>
            ))}
          </select>
        </div>

        {/* Drill Cards */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 content-start">
          {filteredDrills.map((d) => {
            const isSelected = activeDrill?.id === d.id;
            const isDone = completedIds.has(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => openDrill(d)}
                className={`p-3 rounded-xl border text-left text-xs transition cursor-pointer ${
                  isSelected
                    ? "border-emerald-500 bg-emerald-500/10"
                    : "border-slate-800 bg-slate-950 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                    {d.category} • {d.subcategory}
                  </span>
                  <div className="flex items-center gap-1">
                    {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      {d.difficulty}
                    </span>
                  </div>
                </div>
                <div className="font-semibold text-white mt-1 flex items-center gap-1.5">
                  <Play className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span className="truncate">{d.title}</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1 line-clamp-2">{d.coach_intro}</div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Step 2: Isolated Focused Drill Board View
  return (
    <div className="space-y-3 w-full max-w-full min-w-0">
      <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={() => setDrillView("list")}
          className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center gap-1 cursor-pointer"
        >
          ← Back to Drills
        </button>
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <div className="font-semibold text-white truncate">{activeDrill?.title || "Drill"}</div>
          {activeDrill && (
            <div className="text-[10.5px] text-slate-400 truncate">
              {activeDrill.category} • {activeDrill.subcategory} • Goal: {GOAL_LABELS[activeDrill.goal_type]}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={goNextDrill}
          className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          Next Drill →
        </button>
      </div>

      <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start">
      {/* Left: True upward-only Coach Bubble + Material Strips + EvalBar + Board + Controls */}
      <div className="pt-[152px] sm:pt-[136px] space-y-2 w-full" style={{ maxWidth: boardSize + 36 }}>
        <div className="relative w-full space-y-1">
          <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
            <OfflineCoachBubble
              fenBefore={fen}
              customHeadline={coachNote.headline}
              customMessage={coachNote.body}
            />
          </div>
          {(() => {
            const orient = activeDrill?.side_to_move || "white";
            const { topSide, bottomSide } = getOrientationSides(orient);
            return (
              <>
                <CapturedMaterialStrip fen={fen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
                <div className="flex items-start gap-2 justify-center">
                  <EvalBar
                    evalCp={evalCp}
                    mate={mate}
                    orientation={orient}
                    heightPx={boardSize}
                    fen={fen}
                  />
                  <div style={{ width: boardSize }} className="max-w-full min-w-0">
                    <AnalysisBoard
                      fen={fen}
                      orientation={orient}
                      boardThemeId={boardThemeId}
                      pieceThemeId={pieceThemeId}
                      onMoveAttempt={onDrillMove}
                      onFlip={() => {}}
                      onNavigate={(dir) => {
                        if (dir === "prev") stepDrillBack();
                        else if (dir === "next") stepDrillForward();
                        else if (dir === "first" && activeDrill) startDrill(activeDrill);
                      }}
                      arrows={arrows}
                      lastMoveUci={lastUci}
                      interactive={Boolean(activeDrill) && !thinking}
                      showPlayback={true}
                      boardWidth={boardSize}
                    />
                  </div>
                </div>
                <CapturedMaterialStrip fen={fen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
              </>
            );
          })()}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={stepDrillBack}
            disabled={!activeDrill || thinking || movesSan.length === 0}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prev
          </button>
          <button
            type="button"
            onClick={stepDrillForward}
            disabled={!activeDrill || thinking || redoStack.length === 0}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={requestDrillHint}
            disabled={!activeDrill || thinking}
            className="h-8 px-2.5 rounded-md bg-amber-500/12 border border-amber-500/25 hover:bg-amber-500/20 disabled:opacity-40 text-amber-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Lightbulb className="w-3.5 h-3.5" />
            Hint
          </button>
          <button
            type="button"
            onClick={showDrillBestMove}
            disabled={!activeDrill || thinking}
            className="h-8 px-2.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 disabled:opacity-40 text-emerald-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            Move
          </button>
          <button
            type="button"
            onClick={() => activeDrill && startDrill(activeDrill)}
            disabled={!activeDrill}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={openInFullAnalysis}
            disabled={!activeDrill}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1 ml-auto cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Full Analysis
          </button>
        </div>
      </div>

      {/* Right: Categorized Drills Library */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-3 min-w-0 flex flex-col h-full">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Swords className="w-4 h-4 text-emerald-400" />
              Interactive Drills vs Stockfish ({drills.length} Drills)
            </h3>
            <p className="text-[11px] text-slate-400">
              Endgame technique, tactical calculation, and positional strategy with instant Stockfish feedback
            </p>
          </div>
          <span className="text-xs font-mono text-emerald-400">
            Completed: {completedIds.size}/{drills.length}
          </span>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ["all", `All (${counts.all})`],
              ["endgame", `Endgame (${counts.endgame})`],
              ["tactical", `Tactical (${counts.tactical})`],
              ["positional", `Positional (${counts.positional})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCategory(id);
                setSubFilter("all");
              }}
              className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                category === id
                  ? "border-emerald-500 bg-emerald-600 text-white"
                  : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Subcategory filter */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={subFilter}
            onChange={(e) => setSubFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
          >
            <option value="all">All Subcategories ({filteredDrills.length})</option>
            {subcategories.map((sc) => (
              <option key={sc} value={sc}>
                {sc}
              </option>
            ))}
          </select>
          {activeDrill && (
            <span className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-[11px] font-mono text-amber-300">
              Goal: {GOAL_LABELS[activeDrill.goal_type]}
            </span>
          )}
          {thinking && <span className="text-[11px] font-mono text-emerald-400 ml-auto">Engine thinking…</span>}
        </div>

        {/* Drill Cards */}
        <div className="grid sm:grid-cols-2 gap-2 flex-1 min-h-[280px] max-h-[540px] overflow-y-auto pr-1 content-start">
          {filteredDrills.map((d) => {
            const isSelected = activeDrill?.id === d.id;
            const isDone = completedIds.has(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => startDrill(d)}
                className={`p-3 rounded-xl border text-left text-xs transition cursor-pointer ${
                  isSelected
                    ? "border-emerald-500 bg-emerald-500/10"
                    : "border-slate-800 bg-slate-950 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                    {d.category} • {d.subcategory}
                  </span>
                  <div className="flex items-center gap-1">
                    {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      {d.difficulty}
                    </span>
                  </div>
                </div>
                <div className="font-semibold text-white mt-1 flex items-center gap-1.5">
                  <Play className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span className="truncate">{d.title}</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1 line-clamp-2">{d.coach_intro}</div>
              </button>
            );
          })}
        </div>

        {/* Move Log & Status */}
        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-mono text-slate-300 flex-1 min-w-0 truncate">
            {movesSan.length === 0
              ? `Make your first move as ${activeDrill?.side_to_move || "white"} on the board.`
              : movesSan.map((s, i) => `${i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ` : ""}${s} `)}
          </div>
          {drillCompleted && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                Completed
              </span>
              <button
                type="button"
                onClick={goNextDrill}
                className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
              >
                Next Drill →
              </button>
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
};
