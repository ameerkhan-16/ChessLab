import React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, Award, Download, PlayCircle, Sparkles } from "lucide-react";
import { CLASSIFICATION_META, getChartPalette } from "../lib/themes";
import { estimateGameRatingClient } from "../lib/liveClassifier";
import { formatGamePerformanceRange } from "../lib/offlineReviewEngine";
import { formatEtaLabel } from "../lib/textUtils";
import { useAppStore } from "../store/useAppStore";
import { GameDetail, GameReview, MoveClassification } from "../types/chess";
import { ClassificationBadge } from "./ClassificationBadge";

interface GameReviewPanelProps {
  game: GameDetail | null;
  review: GameReview | null;
  progress: { running: boolean; done: number; total: number; startedAtMs?: number; etaMs?: number | null };
  onRunReview: () => void;
  onJumpToPly: (ply: number) => void;
  onExportReport: (format: "markdown" | "json") => void;
}

const ORDERED_CLASSIFICATIONS: MoveClassification[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "tricky",
  "book",
  "inaccuracy",
  "mistake",
  "missed_win",
  "blunder",
];

export const GameReviewPanel: React.FC<GameReviewPanelProps> = ({
  game,
  review,
  progress,
  onRunReview,
  onJumpToPly,
  onExportReport,
}) => {
  const theme = useAppStore((s) => s.theme);
  const engineSettings = useAppStore((s) => s.engineSettings);
  const setEngineSettings = useAppStore((s) => s.setEngineSettings);
  const palette = getChartPalette(theme);
  if (!game) {
    return (
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-6 text-center text-xs text-slate-400">
        Select or import a game to run Chess.com-style Game Review.
      </div>
    );
  }

  const summary = review?.summary;

  return (
    <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 sm:p-4 space-y-4 w-full max-w-full min-w-0 overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Award className="w-4 h-4 text-emerald-400 shrink-0" />
            Game Review
            <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300 capitalize">
              {summary?.review_speed_preset || engineSettings.reviewSpeedPreset || "balanced"}
            </span>
            {summary?.is_refining && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[10px] font-mono text-amber-300 animate-pulse">
                Refining…
              </span>
            )}
          </h3>
          <p className="text-xs text-slate-400 break-words">
            {game.white_player} vs {game.black_player} • {game.eco || "—"} {game.opening_name || ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {review && (
            <>
              <button
                type="button"
                onClick={() => onExportReport("markdown")}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Report (.md)
              </button>
              <button
                type="button"
                onClick={() => onExportReport("json")}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1 cursor-pointer"
              >
                JSON
              </button>
            </>
          )}
          <select
            value={engineSettings.depth}
            onChange={(e) => setEngineSettings({ depth: Number(e.target.value) })}
            disabled={progress.running}
            title="Game Review search depth (up to 60)"
            className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono"
          >
            {[10, 12, 14, 16, 18, 20, 24, 30, 40, 50, 60].map((d) => (
              <option key={d} value={d}>
                Depth {d}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={progress.running || game.moves_json.length === 0}
            onClick={onRunReview}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer tabular-nums min-w-[140px] justify-center"
          >
            <PlayCircle className="w-4 h-4 shrink-0" />
            {progress.running
              ? `Analyzing ${progress.done}/${progress.total}`
              : review
              ? "Re-run Review"
              : "Run Game Review"}
          </button>
        </div>
      </div>

      {progress.running && (
        <div className="space-y-1 min-h-[38px]">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
            <span className="tabular-nums truncate">
              Progress: {progress.done} / {progress.total} positions
            </span>
            <span className="text-emerald-400 tabular-nums shrink-0 min-w-[104px] text-right">
              {formatEtaLabel(progress.etaMs) || "Estimating…"}
            </span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800">
            <div
              className="bg-emerald-500 h-full transition-all duration-200"
              style={{
                width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      {!summary ? (
        <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400">
          Click <span className="text-emerald-400 font-semibold">Run Game Review</span> to run
          Stockfish WASM across every move, compute Accuracy, classify Brilliant/Great/Best/Miss/Mistake/Blunder moves, and auto-generate personal training puzzles.
        </div>
      ) : (
        <>
          {/* Side-by-Side White vs Black Comparison */}
          {(() => {
            const totalMovesHalf = Math.max(1, Math.ceil((game.ply_count || 20) / 2));
            const wRes =
              game.result === "1-0" ? "win" : game.result === "0-1" ? "loss" : game.result === "1/2-1/2" ? "draw" : null;
            const bRes =
              game.result === "0-1" ? "win" : game.result === "1-0" ? "loss" : game.result === "1/2-1/2" ? "draw" : null;
            const whiteEst =
              summary.white_estimated_rating ??
              (estimateGameRatingClient(summary.white_accuracy, summary.white_acpl, totalMovesHalf, game.black_elo, wRes) ?? 0);
            const blackEst =
              summary.black_estimated_rating ??
              (estimateGameRatingClient(summary.black_accuracy, summary.black_acpl, totalMovesHalf, game.white_elo, bRes) ?? 0);

            return (
              <div className="rounded-md bg-slate-950 border border-slate-800 overflow-hidden">
                <div className="grid grid-cols-2 divide-x divide-slate-800/70">
                  {/* White Column */}
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        title={game.white_player}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-white break-words leading-snug"
                      >
                        <span className="w-2.5 h-2.5 rounded-sm bg-white border border-slate-400 shrink-0" />
                        {game.white_player}
                      </span>
                      {game.white_elo && (
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {game.white_elo}
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Estimated Accuracy
                      </div>
                      <div className="text-2xl font-mono font-semibold text-white tabular-nums">
                        {summary.white_accuracy.toFixed(1)}%
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-800/70 text-[11px] gap-2">
                      <span className="text-slate-400">
                        {summary.white_rating_estimated
                          ? "Estimated Game Rating"
                          : "Estimated Performance"}
                      </span>
                      <span className="font-mono font-semibold text-emerald-400 tabular-nums whitespace-nowrap">
                        {formatGamePerformanceRange(whiteEst, totalMovesHalf)}
                      </span>
                    </div>
                  </div>

                  {/* Black Column */}
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        title={game.black_player}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-white break-words leading-snug"
                      >
                        <span className="w-2.5 h-2.5 rounded-sm bg-slate-800 border border-slate-500 shrink-0" />
                        {game.black_player}
                      </span>
                      {game.black_elo && (
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {game.black_elo}
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Estimated Accuracy
                      </div>
                      <div className="text-2xl font-mono font-semibold text-white tabular-nums">
                        {summary.black_accuracy.toFixed(1)}%
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-800/70 text-[11px] gap-2">
                      <span className="text-slate-400">
                        {summary.black_rating_estimated
                          ? "Estimated Game Rating"
                          : "Estimated Performance"}
                      </span>
                      <span className="font-mono font-semibold text-emerald-400 tabular-nums whitespace-nowrap">
                        {formatGamePerformanceRange(blackEst, totalMovesHalf)}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="px-3 py-1.5 border-t border-slate-800/70 text-[10px] text-slate-500 flex justify-end">
                  <span className="font-mono">{review?.engine_name} • d{review?.depth}</span>
                </div>
              </div>
            );
          })()}

          {/* Row-by-Row Classification Comparison */}
          <div className="rounded-md bg-slate-950 border border-slate-800 p-3">
            <div className="grid grid-cols-[44px_1fr_44px] items-center text-[10px] uppercase tracking-wider text-slate-400 pb-1.5 border-b border-slate-800/70 mb-1">
              <span className="text-center font-semibold">White</span>
              <span className="text-center font-semibold">Move Classification</span>
              <span className="text-center font-semibold">Black</span>
            </div>
            <div className="divide-y divide-slate-800/70">
              {ORDERED_CLASSIFICATIONS.map((cls) => {
                const meta = CLASSIFICATION_META[cls] || CLASSIFICATION_META.good;
                const extraW = cls === "missed_win" ? summary.classifications.white.missed_opportunity || 0 : 0;
                const extraB = cls === "missed_win" ? summary.classifications.black.missed_opportunity || 0 : 0;
                const wc = (summary.classifications.white[cls] || 0) + extraW;
                const bc = (summary.classifications.black[cls] || 0) + extraB;
                return (
                  <div
                    key={cls}
                    className="grid grid-cols-[44px_1fr_44px] items-center py-1.5 text-xs"
                  >
                    <span className="text-center font-mono font-semibold text-white tabular-nums">
                      {wc}
                    </span>
                    <span className="flex items-center justify-center gap-2 font-medium" style={{ color: meta.color }}>
                      <ClassificationBadge classification={cls} size="sm" title={meta.label} />
                      <span>{meta.label}</span>
                    </span>
                    <span className="text-center font-mono font-semibold text-white tabular-nums">
                      {bc}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Evaluation Graph */}
          {summary.eval_series.length > 0 && (
            <div className="p-3 rounded-md bg-slate-950 border border-slate-800">
              <div className="text-xs font-medium text-slate-300 mb-2 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                Evaluation Advantage Graph (click a point to jump)
              </div>
              <div className="h-36 min-h-[144px] w-full">
                <ResponsiveContainer width="100%" height={144}>
                  <AreaChart
                    data={summary.eval_series.map((pt: any) => ({
                      ...pt,
                      eval_cp: Number.isFinite(Number(pt?.eval_cp)) ? Number(pt.eval_cp) : 0,
                    }))}
                    onClick={(state: any) => {
                      const ply = state?.activePayload?.[0]?.payload?.ply;
                      if (typeof ply === "number") onJumpToPly(ply);
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                    <XAxis dataKey="ply" hide />
                    <YAxis domain={[-1000, 1000]} hide />
                    <ReferenceLine y={0} stroke="#64748b" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: palette.tooltipBg,
                        borderColor: palette.tooltipBorder,
                        color: palette.tooltipText,
                        fontSize: "11px",
                        borderRadius: "6px",
                      }}
                      formatter={(val: any) => [`${(Number(val) / 100).toFixed(2)}`, "Eval"]}
                      labelFormatter={(_, payload: any) => payload?.[0]?.payload?.label || ""}
                    />
                    <Area
                      type="monotone"
                      dataKey="eval_cp"
                      isAnimationActive={false}
                      strokeWidth={2}
                      stroke={theme === "light" ? "#2B5B84" : "#4A7BA8"}
                      fill={theme === "light" ? "#2B5B84" : "#4A7BA8"}
                      fillOpacity={0.22}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Phase Breakdown (hide phases with 0 moves, e.g. no endgame) */}
          {(() => {
            const visiblePhases = (["opening", "middlegame", "endgame"] as const).filter((ph) => {
              const wMoves = summary.phase_breakdown.white[ph]?.moves ?? 0;
              const bMoves = summary.phase_breakdown.black[ph]?.moves ?? 0;
              if (ph === "endgame") return wMoves > 0 || bMoves > 0;
              return true;
            });
            return (
              <div className={`grid gap-2 ${visiblePhases.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                {visiblePhases.map((ph) => (
                  <div key={ph} className="p-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs">
                    <div className="capitalize font-semibold text-slate-300">{ph}</div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      W: <span className="text-white font-mono">{summary.phase_breakdown.white[ph]?.accuracy ?? 0}%</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      B: <span className="text-white font-mono">{summary.phase_breakdown.black[ph]?.accuracy ?? 0}%</span>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Critical Moments */}
          {summary.critical_moments.length > 0 && (
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-xs font-semibold text-slate-300 mb-2 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Critical Moments
              </div>
              <div className="space-y-1.5">
                {summary.critical_moments.map((cm) => {
                  const meta = CLASSIFICATION_META[cm.classification] || CLASSIFICATION_META.good;
                  return (
                    <button
                      key={cm.ply}
                      type="button"
                      onClick={() => onJumpToPly(cm.ply)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs transition cursor-pointer"
                    >
                      <span className="font-mono">
                        {cm.move_number}
                        {cm.color === "white" ? "." : "..."} {cm.san}
                      </span>
                      <span className="flex items-center gap-2">
                        {cm.best_move_san && cm.best_move_san !== cm.san && (
                          <span className="text-[11px] text-emerald-400 font-mono">
                            Best: {cm.best_move_san}
                          </span>
                        )}
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                          style={{ color: meta.color, backgroundColor: meta.bg }}
                        >
                          {meta.label}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Strongest & Weakest Moves */}
          <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="font-semibold text-emerald-400 mb-1.5">Strongest Moves</div>
              {[...(summary.strongest_moves.white || []), ...(summary.strongest_moves.black || [])]
                .slice(0, 4)
                .map((m) => (
                  <button
                    key={m.ply}
                    type="button"
                    onClick={() => onJumpToPly(m.ply)}
                    className="w-full flex justify-between py-1 hover:text-white text-slate-300 font-mono cursor-pointer"
                  >
                    <span>
                      {m.move_number}
                      {m.color === "white" ? "." : "..."} {m.san}
                    </span>
                    <span className="text-emerald-400">{m.accuracy}%</span>
                  </button>
                ))}
            </div>
            <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="font-semibold text-rose-400 mb-1.5">Weakest Moves</div>
              {[...(summary.weakest_moves.white || []), ...(summary.weakest_moves.black || [])]
                .slice(0, 4)
                .map((m) => (
                  <button
                    key={m.ply}
                    type="button"
                    onClick={() => onJumpToPly(m.ply)}
                    className="w-full flex justify-between py-1 hover:text-white text-slate-300 font-mono cursor-pointer"
                  >
                    <span>
                      {m.move_number}
                      {m.color === "white" ? "." : "..."} {m.san}
                    </span>
                    <span className="text-rose-400">-{m.cp_loss} cp</span>
                  </button>
                ))}
            </div>
          </div>

          {summary.review_stats && (
            <div className="px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2">
              <span>
                Time: <strong className="text-slate-200">{(summary.review_stats.totalMs / 1000).toFixed(1)}s</strong>
                {" "}({summary.review_stats.msPerPos.toFixed(0)} ms/pos • {summary.review_stats.workerCount}w)
              </span>
              <span>
                Searched: <strong className="text-slate-200">{summary.review_stats.quickSearched}</strong> quick
                {" + "}
                <strong className="text-slate-200">{summary.review_stats.deepSearched}</strong> deep
                {" • "}
                Cache hits: <strong className="text-emerald-400">{summary.review_stats.cacheHits}</strong>
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
};
