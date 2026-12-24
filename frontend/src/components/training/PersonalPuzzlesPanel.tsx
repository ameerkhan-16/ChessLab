import React, { useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Eye, Flame, Lightbulb, Sparkles } from "lucide-react";
import { Arrow } from "react-chessboard";
import { apiRequest } from "../../lib/api";
import { getOrientationSides } from "../../lib/material";
import { StockfishEngineClient } from "../../lib/stockfishWorker";
import { buildPieceOnlyHint, calcPuzzleStars, formatStarsText } from "../../lib/textUtils";
import { EngineSettings, TrainingPuzzle } from "../../types/chess";
import { AnalysisBoard } from "../AnalysisBoard";
import { CapturedMaterialStrip } from "../CapturedMaterialStrip";
import { OfflineCoachBubble } from "../OfflineCoachBubble";
import { formatWrongMoveCoachNote, useMoveHistoryNav } from "./trainingShared";

interface PersonalPuzzlesPanelProps {
  boardSize: number;
  boardThemeId: string;
  pieceThemeId: string;
  engineSettings: EngineSettings;
  pushToast: (msg: string, type?: "info" | "success" | "error") => void;
}

export const PersonalPuzzlesPanel: React.FC<PersonalPuzzlesPanelProps> = ({
  boardSize,
  boardThemeId,
  pieceThemeId,
  engineSettings,
  pushToast,
}) => {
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

  useEffect(() => {
    const qs = new URLSearchParams();
    if (themeFilter !== "all") qs.set("theme", themeFilter);
    if (dueOnly) qs.set("due_only", "true");
    Promise.all([
      apiRequest<TrainingPuzzle[]>(`/api/training/puzzles?${qs.toString()}`),
      apiRequest("/api/training/stats"),
    ])
      .then(([pList, st]) => {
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
      })
      .catch(() => {});
  }, [themeFilter, dueOnly]);

  const currentPuzzle = puzzles[activeIdx] || null;
  const boardFen = practiceFen || personalSolvedFen || currentPuzzle?.fen || new Chess().fen();
  const personalNav = useMoveHistoryNav(
    currentPuzzle?.id || currentPuzzle?.fen,
    boardFen || currentPuzzle?.fen
  );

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

  const orient = (currentPuzzle?.side_to_move || "white") as "white" | "black";
  const { topSide, bottomSide } = getOrientationSides(orient);

  return (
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
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300">{currentPuzzle.theme}</span>
                </div>
                <div className="text-slate-400">
                  Played{" "}
                  <span className="font-mono text-rose-300">{currentPuzzle.played_move_san || "?"}</span> (lost ~
                  {(currentPuzzle.cp_loss / 100).toFixed(1)} pawns).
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
  );
};
