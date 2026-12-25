import React, { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Cpu,
  ExternalLink,
  Filter,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  TrendingUp,
  User,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import { getOpeningsBundle } from "../lib/offlineBackend";
import { getReviewPresetDepths, StockfishEngineClient } from "../lib/stockfishWorker";
import { estimateGameRatingClient } from "../lib/liveClassifier";
import { formatEtaLabel } from "../lib/textUtils";
import { CLASSIFICATION_META, getChartPalette } from "../lib/themes";
import { useAppStore } from "../store/useAppStore";
import { GameDetail, MoveClassification } from "../types/chess";
import { ClassificationBadge } from "./ClassificationBadge";

const ALL_CLS: MoveClassification[] = [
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

const TC_COLORS: Record<string, string> = {
  bullet: "#f59e0b",
  blitz: "#38bdf8",
  rapid: "#10b981",
  classical: "#a855f7",
  correspondence: "#ec4899",
};

type BatchStatusState = {
  status: "idle" | "running" | "paused";
  doneGames: number;
  totalGames: number;
  currentLabel: string;
  plyDone: number;
  plyTotal: number;
  startedAtMs: number;
  etaMs: number | null;
};

const EMPTY_BATCH_STATE: BatchStatusState = {
  status: "idle",
  doneGames: 0,
  totalGames: 0,
  currentLabel: "",
  plyDone: 0,
  plyTotal: 0,
  startedAtMs: 0,
  etaMs: null,
};

// Persistent module-level singleton so batch analysis continues running in the background across tab switches
let sharedBatchState: BatchStatusState = { ...EMPTY_BATCH_STATE };
const sharedBatchListeners = new Set<(s: BatchStatusState) => void>();
let sharedPauseFlag = false;
let sharedCancelFlag = false;
let sharedBatchEngine: StockfishEngineClient | null = null;
let sharedBatchQueue: Array<{ id: string; white_player: string; black_player: string; ply_count: number }> = [];
let sharedBatchIndex = 0;
let sharedBatchDepth = 10;
let sharedBatchLoopActive = false;

function downsampleSeries<T>(items: T[], maxPoints = 220): T[] {
  if (!Array.isArray(items) || items.length <= maxPoints) return items || [];
  const step = (items.length - 1) / (maxPoints - 1);
  const out: T[] = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(items[Math.round(i * step)]);
  }
  return out;
}

function updateSharedBatchState(patch: Partial<BatchStatusState> | ((s: BatchStatusState) => BatchStatusState)) {
  const prev = sharedBatchState;
  const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
  if (
    prev.status === next.status &&
    prev.doneGames === next.doneGames &&
    prev.totalGames === next.totalGames &&
    prev.currentLabel === next.currentLabel &&
    prev.plyDone === next.plyDone &&
    prev.plyTotal === next.plyTotal &&
    prev.startedAtMs === next.startedAtMs &&
    prev.etaMs === next.etaMs
  ) {
    return;
  }
  sharedBatchState = next;
  for (const fn of sharedBatchListeners) fn(sharedBatchState);
}

// Module-level + localStorage analytics cache so tab switches AND full reloads render in 0ms
const ANALYTICS_SNAPSHOT_KEY = "chesslab_analytics_snapshot_v1";
const analyticsResponseCache = new Map<string, any>();

function readPersistedAnalytics(key: string): any | null {
  if (analyticsResponseCache.has(key)) return analyticsResponseCache.get(key);
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(ANALYTICS_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.key === key && parsed.data) {
      analyticsResponseCache.set(key, parsed.data);
      return parsed.data;
    }
  } catch {
    // ignore corrupt snapshot
  }
  return null;
}

function writePersistedAnalytics(key: string, data: any): void {
  analyticsResponseCache.set(key, data);
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ANALYTICS_SNAPSHOT_KEY, JSON.stringify({ key, data }));
  } catch {
    // ignore storage quota errors on huge libraries
  }
}

export function clearAnalyticsCache(): void {
  analyticsResponseCache.clear();
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(ANALYTICS_SNAPSHOT_KEY);
    } catch {
      // ignore
    }
  }
}

export const AnalyticsView: React.FC = () => {
  const { theme, games, engineSettings, fetchGames, selectGame, setActiveTab, pushToast } = useAppStore();
  const [analyticsTab, setAnalyticsTab] = useState<"account" | "bots">("account");
  const [timeClass, setTimeClass] = useState("all");
  const [color, setColor] = useState("all");
  const [playerFilter, setPlayerFilter] = useState(() => {
    try {
      return localStorage.getItem("chesslab_primary_account") || "all";
    } catch {
      return "all";
    }
  });
  const [manageOpen, setManageOpen] = useState(false);
  const [manageQuery, setManageQuery] = useState("");
  const [ratingMode, setRatingMode] = useState<"combined" | "split">("split");

  const safeGamesCount = Array.isArray(games) ? games.length : 0;
  const safeReviewedCount = Array.isArray(games)
    ? games.filter((g) => g.is_reviewed).length
    : 0;
  const gamesSignature = useMemo(
    () =>
      Array.isArray(games)
        ? games
            .map((g) => `${g.id}:${g.is_reviewed ? 1 : 0}:${(g as any).include_in_analytics !== false ? 1 : 0}`)
            .join(",")
        : "",
    [games]
  );
  const cacheKey = `${timeClass}|${color}|${playerFilter}|${safeGamesCount}|${safeReviewedCount}|${gamesSignature}`;

  const [data, setData] = useState<any>(() => readPersistedAnalytics(cacheKey));

  // Batch Multi-Game Analysis Queue (persists across tab switches via singleton above)
  const [batchLimit, setBatchLimit] = useState<number>(10);
  const [batchDepth, setBatchDepth] = useState<number>(() => sharedBatchDepth);
  const [batchState, setBatchState] = useState<BatchStatusState>(() => sharedBatchState);

  useEffect(() => {
    const listener = (s: BatchStatusState) => {
      setBatchState((prev) => (prev === s ? prev : s));
    };
    sharedBatchListeners.add(listener);
    setBatchState((prev) => (prev === sharedBatchState ? prev : sharedBatchState));
    return () => {
      sharedBatchListeners.delete(listener);
    };
  }, []);

  const loadAnalytics = async (forceRefresh = false) => {
    if (!forceRefresh) {
      const cached = readPersistedAnalytics(cacheKey);
      if (cached) {
        setData((prev: any) => (prev === cached ? prev : cached));
        return;
      }
    }
    try {
      const qs = new URLSearchParams({
        time_class: timeClass,
        color,
        player: playerFilter,
      });
      const res = await apiRequest(`/api/analytics/player?${qs.toString()}`);
      writePersistedAnalytics(cacheKey, res);
      setData(res);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAnalytics(false);
  }, [cacheKey]);

  const toggleGameInclusion = async (gameId: string, nextValue: boolean) => {
    try {
      await apiRequest(`/api/games/${gameId}`, {
        method: "PATCH",
        body: JSON.stringify({ include_in_analytics: nextValue }),
      });
      clearAnalyticsCache();
      await Promise.all([loadAnalytics(true), fetchGames()]);
    } catch (err: any) {
      pushToast(err?.message || "Failed to update game analytics flag", "error");
    }
  };

  const bulkSetAnalytics = async (gameIds: string[], include: boolean) => {
    if (gameIds.length === 0) return;
    try {
      await apiRequest("/api/games/analytics-bulk", {
        method: "POST",
        body: JSON.stringify({ game_ids: gameIds, include_in_analytics: include }),
      });
      clearAnalyticsCache();
      await Promise.all([loadAnalytics(true), fetchGames()]);
      pushToast(
        `${include ? "Included" : "Excluded"} ${gameIds.length} game(s) in Analytics`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Bulk update failed", "error");
    }
  };

  const runBatchLoop = async (resume = false) => {
    if (sharedBatchLoopActive) return;
    sharedBatchLoopActive = true;
    sharedCancelFlag = false;
    sharedPauseFlag = false;
    sharedBatchDepth = batchDepth;

    if (!resume) {
      const maxAllowed = Math.max(1, Math.min(10000, unreviewed_count || 10000));
      const clampedLimit = Math.max(1, Math.min(maxAllowed, Math.floor(Number(batchLimit) || 1)));
      const queue = await apiRequest<
        Array<{
          id: string;
          white_player: string;
          black_player: string;
          ply_count: number;
        }>
      >(`/api/analytics/unreviewed-games?limit=${clampedLimit}`);

      if (!queue.length) {
        sharedBatchLoopActive = false;
        pushToast("All games in your library are already analyzed!", "info");
        return;
      }
      sharedBatchQueue = queue;
      sharedBatchIndex = 0;
    }

    if (!sharedBatchEngine) {
      sharedBatchEngine = new StockfishEngineClient(false, engineSettings.engineId);
    }

    const queue = sharedBatchQueue;
    const batchStartedAt = resume && sharedBatchState.startedAtMs ? sharedBatchState.startedAtMs : Date.now();
    let totalPliesCompleted = 0;
    const estAvgPliesPerGame = Math.max(
      10,
      Math.round(queue.reduce((acc, q) => acc + (q.ply_count || 30) + 1, 0) / Math.max(1, queue.length))
    );
    updateSharedBatchState({
      status: "running",
      doneGames: sharedBatchIndex,
      totalGames: queue.length,
      startedAtMs: batchStartedAt,
    });

    try {
      const openings = await getOpeningsBundle().catch(() => ({ eco_by_epd: {} as any }));
      const presetInfo = getReviewPresetDepths(
        engineSettings.reviewSpeedPreset || "balanced",
        sharedBatchDepth
      );
      await sharedBatchEngine.init(false, engineSettings.engineId, engineSettings.profile);
      for (let i = sharedBatchIndex; i < queue.length; i++) {
        await new Promise((r) => setTimeout(r, 0));
        sharedBatchIndex = i;
        if (sharedCancelFlag) break;
        if (sharedPauseFlag) {
          updateSharedBatchState((s) => ({ ...s, status: "paused", doneGames: i }));
          return;
        }

        const item = queue[i];
        updateSharedBatchState((s) => ({
          ...s,
          status: "running",
          currentLabel: `${item.white_player} vs ${item.black_player}`,
          plyDone: 0,
          plyTotal: item.ply_count + 1,
        }));

        try {
          const detail = await apiRequest<GameDetail>(`/api/games/${item.id}`);
          const evals = await sharedBatchEngine.analyzeFullGame(
            detail.moves_json,
            detail.initial_fen,
            {
              quickDepth: presetInfo.quickDepth,
              depth: presetInfo.deepDepth,
              movetimeMs: engineSettings.reviewMovetimeMs,
              engineId: engineSettings.engineId,
              profile: engineSettings.profile,
              ecoByEpd: openings.eco_by_epd,
              shouldCancel: () => sharedCancelFlag || sharedPauseFlag,
              onProgress: (done, total) => {
                const overallPliesDone = totalPliesCompleted + done;
                const remainingGames = Math.max(0, queue.length - i - 1);
                const remainingPlies = Math.max(0, total - done) + remainingGames * estAvgPliesPerGame;
                const elapsedMs = Date.now() - batchStartedAt;
                const etaMs = overallPliesDone >= 2 ? (elapsedMs / overallPliesDone) * remainingPlies : null;
                updateSharedBatchState((s) => ({ ...s, plyDone: done, plyTotal: total, etaMs }));
              },
            }
          );
          if (sharedPauseFlag) {
            updateSharedBatchState((s) => ({ ...s, status: "paused", doneGames: i }));
            return;
          }
          if (sharedCancelFlag) break;

          totalPliesCompleted += detail.moves_json.length + 1;
          await apiRequest(`/api/reviews/${item.id}`, {
            method: "POST",
            body: JSON.stringify({
              engine_name: sharedBatchEngine.getEngineDisplayName(),
              depth: sharedBatchDepth,
              evaluations: evals,
              generate_puzzles: true,
            }),
          });
          await loadAnalytics();
        } catch (gameErr: any) {
          if (gameErr?.message === "Analysis cancelled") {
            if (sharedPauseFlag) {
              updateSharedBatchState((s) => ({ ...s, status: "paused", doneGames: i }));
              return;
            }
            throw gameErr;
          }
          pushToast(
            `Skipped ${item.white_player} vs ${item.black_player}: ${gameErr?.message || "engine error"}`,
            "error"
          );
        }

        sharedBatchIndex = i + 1;
        updateSharedBatchState((s) => ({ ...s, doneGames: i + 1 }));
        await new Promise((r) => setTimeout(r, 120));
      }
      await fetchGames();
      if (!sharedCancelFlag && !sharedPauseFlag) {
        pushToast("Batch analytics queue complete!", "success");
        sharedBatchQueue = [];
        sharedBatchIndex = 0;
        updateSharedBatchState({ ...EMPTY_BATCH_STATE });
      } else if (sharedCancelFlag) {
        sharedBatchQueue = [];
        sharedBatchIndex = 0;
        updateSharedBatchState({ ...EMPTY_BATCH_STATE });
      }
    } catch (err: any) {
      if (err?.message !== "Analysis cancelled") {
        pushToast(err?.message || "Batch analysis stopped", "error");
      }
      if (!sharedPauseFlag) {
        sharedBatchQueue = [];
        sharedBatchIndex = 0;
        updateSharedBatchState({ ...EMPTY_BATCH_STATE });
      }
    } finally {
      sharedBatchLoopActive = false;
    }
  };

  const runBatchAnalysis = () => runBatchLoop(false);

  const palette = useMemo(() => getChartPalette(theme), [theme]);

  // All derived chart arrays memoized & downsampled BEFORE any early return (stable hook order, <16ms clicks even at 10k games)
  const rawRatingHistory: any[] = data?.rating_history || [];
  const rawRatingByTc: Record<string, any[]> = data?.rating_history_by_time_class || {};
  const rawAccuracyTrend: any[] = useMemo(() => {
    const arr = Array.isArray(data?.accuracy_trend) ? [...data.accuracy_trend] : [];
    return arr.sort((a, b) =>
      String(a?.date_played || a?.date || "").localeCompare(String(b?.date_played || b?.date || ""))
    );
  }, [data?.accuracy_trend]);
  const rawClassificationTally: Record<string, number> = data?.classification_tally || {};

  const activeTcKeys = useMemo(
    () => Object.keys(rawRatingByTc).filter((k) => (rawRatingByTc[k] || []).length > 0),
    [rawRatingByTc]
  );

  const splitRatingData = useMemo(() => {
    const sampled = downsampleSeries(rawRatingHistory, 220);
    if (ratingMode === "combined" || activeTcKeys.length <= 1) return sampled;
    return sampled.map((pt: any) => ({
      ...pt,
      [pt.time_class]: pt.elo,
    }));
  }, [rawRatingHistory, ratingMode, activeTcKeys]);

  const sampledAccuracyTrend = useMemo(
    () => downsampleSeries(rawAccuracyTrend, 220),
    [rawAccuracyTrend]
  );

  const totalClassifiedMoves = useMemo(
    () =>
      Object.values(rawClassificationTally).reduce(
        (acc: number, v: any) => acc + Number(v || 0),
        0
      ),
    [rawClassificationTally]
  );

  if (!data) {
    return (
      <div className="p-8 text-center text-sm text-slate-400">
        Loading player analytics...
      </div>
    );
  }

  const {
    totals = { games: 0, wins: 0, draws: 0, losses: 0, reviewed_games: 0 },
    by_color = { white: { win_rate: 0, games: 0 }, black: { win_rate: 0, games: 0 } },
    by_time_class = [],
    opening_performance = [],
    rating_history = [],
    rating_summary = {},
    accuracy_trend = [],
    classification_tally = {},
    weaknesses = [],
    historical_comparison,
    unreviewed_count = 0,
    available_players = [],
    excluded_count = 0,
    engine_vs_engine_excluded = 0,
    analytics_games = [],
    bot_analytics,
  } = data;

  return (
    <div className="space-y-4">
      {/* Header & Filters */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">Player Performance Analytics</h2>
            {(engine_vs_engine_excluded > 0 || excluded_count > 0) && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400">
                {engine_vs_engine_excluded > 0 ? `${engine_vs_engine_excluded} EvE` : ""}
                {engine_vs_engine_excluded > 0 && excluded_count > 0 ? " • " : ""}
                {excluded_count > 0 ? `${excluded_count} games excluded (not your games)` : ""}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="cl-tab-group text-xs">
              <button
                type="button"
                onClick={() => setAnalyticsTab("account")}
                className={`h-7 px-2.5 rounded-md font-medium flex items-center gap-1.5 cursor-pointer ${
                  analyticsTab === "account" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <User className="w-3.5 h-3.5" />
                My Account
              </button>
              <button
                type="button"
                onClick={() => setAnalyticsTab("bots")}
                className={`h-7 px-2.5 rounded-md font-medium flex items-center gap-1.5 cursor-pointer ${
                  analyticsTab === "bots" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <Bot className="w-3.5 h-3.5" />
                Bot &amp; Engine ({bot_analytics?.totals?.games || 0})
              </button>
            </div>
            {analyticsTab === "account" && (
              <>
                <select
                  value={playerFilter}
                  onChange={(e) => {
                    const next = e.target.value;
                    setPlayerFilter(next);
                    try {
                      localStorage.setItem("chesslab_primary_account", next);
                    } catch {
                      // ignore
                    }
                  }}
                  aria-label="Filter analytics by primary account"
                  className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs max-w-[190px]"
                >
                  <option value="all">
                    {data?.primary_account ? `Primary Account (Auto: ${data.primary_account})` : "Primary Account (Auto)"}
                  </option>
                  {(available_players || []).map((p: any) => {
                    const name = typeof p === "string" ? p : p.name;
                    const count = typeof p === "string" ? "" : ` (${p.count}g)`;
                    return (
                      <option key={name} value={name}>
                        {name}
                        {count}
                      </option>
                    );
                  })}
                </select>
                <select
                  value={timeClass}
                  onChange={(e) => setTimeClass(e.target.value)}
                  className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs"
                >
                  <option value="all">All Time Controls</option>
                  <option value="bullet">Bullet</option>
                  <option value="blitz">Blitz</option>
                  <option value="rapid">Rapid</option>
                  <option value="classical">Classical</option>
                </select>
              </>
            )}
            <select
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs"
            >
              <option value="all">White &amp; Black</option>
              <option value="white">White Only</option>
              <option value="black">Black Only</option>
            </select>
            {analyticsTab === "account" && (
              <button
                type="button"
                onClick={() => setManageOpen((v) => !v)}
                className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                  manageOpen
                    ? "bg-emerald-600 text-white border-emerald-500"
                    : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Manage Games
              </button>
            )}
          </div>
        </div>

        {analyticsTab === "account" && manageOpen && (
          <div className="pt-2.5 border-t border-slate-800 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={manageQuery}
                  onChange={(e) => setManageQuery(e.target.value)}
                  placeholder="Filter games to include/exclude from Analytics..."
                  className="h-7 px-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs flex-1 max-w-sm"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const botIds = (analytics_games || [])
                      .filter((g: any) =>
                        ["bot", "vs_engine", "opening_bot"].includes(g.source) &&
                        g.include_in_analytics
                      )
                      .map((g: any) => g.id);
                    bulkSetAnalytics(botIds, false);
                  }}
                  className="h-7 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-medium cursor-pointer"
                >
                  Exclude All Bot Games
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const importedIds = (analytics_games || [])
                      .filter(
                        (g: any) =>
                          !["bot", "vs_engine", "engine_vs_engine", "opening_bot"].includes(
                            g.source
                          ) && !g.include_in_analytics
                      )
                      .map((g: any) => g.id);
                    bulkSetAnalytics(importedIds, true);
                  }}
                  className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium cursor-pointer"
                >
                  Include All Imported
                </button>
              </div>
            </div>

            <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/70 rounded-md bg-slate-950 border border-slate-800">
              {(analytics_games || [])
                .filter((g: any) => {
                  const q = manageQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    g.white_player.toLowerCase().includes(q) ||
                    g.black_player.toLowerCase().includes(q) ||
                    g.source.toLowerCase().includes(q)
                  );
                })
                .map((g: any) => (
                  <label
                    key={g.id}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-slate-900/60 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={Boolean(g.include_in_analytics)}
                        onChange={(e) => toggleGameInclusion(g.id, e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span className="truncate font-medium text-slate-200">
                        {g.white_player} vs {g.black_player}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        ({g.result})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono text-slate-400">
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800">
                        {g.source}
                      </span>
                      <span>{g.date_played}</span>
                    </div>
                  </label>
                ))}
            </div>
          </div>
        )}
      </div>

      {analyticsTab === "bots" ? (
        <div className="space-y-4">
          {/* Bot / Engine KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
              <div className="text-[11px] font-medium text-slate-400">Bot &amp; Engine Win Rate</div>
              <div className="text-xl font-mono font-semibold text-white mt-1 tabular-nums">
                {bot_analytics?.win_rate ?? 0}%
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                {bot_analytics?.totals?.wins || 0}W / {bot_analytics?.totals?.draws || 0}D /{" "}
                {bot_analytics?.totals?.losses || 0}L ({bot_analytics?.totals?.games || 0})
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
              <div className="text-[11px] font-medium text-slate-400">White vs Black vs Bots</div>
              <div className="text-xs font-mono font-semibold text-white mt-1.5">
                White: {bot_analytics?.by_color?.white?.win_rate ?? 0}%{" "}
                <span className="text-slate-400 font-normal">
                  ({bot_analytics?.by_color?.white?.games || 0}g)
                </span>
              </div>
              <div className="text-xs font-mono font-semibold text-slate-300 mt-1">
                Black: {bot_analytics?.by_color?.black?.win_rate ?? 0}%{" "}
                <span className="text-slate-400 font-normal">
                  ({bot_analytics?.by_color?.black?.games || 0}g)
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
              <div className="text-[11px] font-medium text-slate-400">Avg Accuracy vs Bots</div>
              <div className="text-xl font-mono font-semibold text-emerald-400 mt-1 tabular-nums">
                {bot_analytics?.avg_accuracy !== null && bot_analytics?.avg_accuracy !== undefined
                  ? `${bot_analytics.avg_accuracy}%`
                  : "—"}
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                {bot_analytics?.reviewed_games || 0} reviewed • ACPL {bot_analytics?.avg_acpl ?? "—"}
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
              <div className="text-[11px] font-medium text-slate-400">Opponents Faced</div>
              <div className="text-xl font-mono font-semibold text-white mt-1 tabular-nums">
                {bot_analytics?.by_bot?.length || 0}
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                Isolated from online rating
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-emerald-400" />
                Performance by Bot / Engine
              </div>
              {!bot_analytics?.by_bot?.length ? (
                <div className="text-xs text-slate-400 py-6">
                  No saved Bot or Engine games yet. Play a match in Play vs Engine and click Save &amp; Review!
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Bot / Engine</th>
                        <th className="py-2 pr-3 font-medium">Elo</th>
                        <th className="py-2 pr-3 font-medium">Games</th>
                        <th className="py-2 pr-3 font-medium">W/D/L</th>
                        <th className="py-2 pr-3 font-medium">Win %</th>
                        <th className="py-2 font-medium">Acc</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {bot_analytics.by_bot.map((b: any) => (
                        <tr key={b.bot_name} className="text-slate-200">
                          <td className="py-2 pr-3 font-medium">{b.bot_name}</td>
                          <td className="py-2 pr-3 font-mono text-slate-400">{b.bot_elo || "—"}</td>
                          <td className="py-2 pr-3 font-mono">{b.games}</td>
                          <td className="py-2 pr-3 font-mono">
                            {b.wins}/{b.draws}/{b.losses}
                          </td>
                          <td className="py-2 pr-3 font-mono font-semibold text-emerald-400">
                            {b.win_rate}%
                          </td>
                          <td className="py-2 font-mono">
                            {b.avg_accuracy !== null ? `${b.avg_accuracy}%` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
              <div className="text-xs font-semibold text-white">Recent Bot &amp; Engine Matches</div>
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                {!bot_analytics?.recent_games?.length ? (
                  <div className="text-xs text-slate-400 py-6">No saved bot matches yet.</div>
                ) : (
                  bot_analytics.recent_games.map((g: any) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={async () => {
                        await selectGame(g.id);
                        setActiveTab("analysis");
                      }}
                      className="w-full p-2.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 flex items-center justify-between gap-2 text-xs cursor-pointer"
                    >
                      <div className="min-w-0 text-left">
                        <div className="font-medium text-white truncate">
                          vs {g.bot_name} {g.bot_elo ? `(${g.bot_elo})` : ""} •{" "}
                          <span className="capitalize text-slate-400">{g.user_color}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {g.date_played} • {g.eco || ""} {g.opening_name || g.source}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono">
                        {(g.accuracy ?? g.user_accuracy) !== null &&
                          (g.accuracy ?? g.user_accuracy) !== undefined && (
                            <span className="text-emerald-400">
                              {g.accuracy ?? g.user_accuracy}%
                            </span>
                          )}
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-200">
                          {g.result}
                        </span>
                        <ExternalLink className="w-3 h-3 text-slate-400" />
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
      {/* Batch Multi-Game Analysis Queue (Analytics Only) */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-emerald-400" />
              Batch Multi-Game Analysis Queue (<span className="font-mono">{unreviewed_count ?? 0}</span> unreviewed)
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Analyze multiple unreviewed games in the background with low-RAM throttling to populate accuracy, move classifications, and weakness insights.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <label htmlFor="analytics-batch-count" className="text-[11px] text-slate-400">
                Games:
              </label>
              <input
                id="analytics-batch-count"
                type="number"
                min={1}
                max={Math.max(1, Math.min(10000, unreviewed_count || 10000))}
                value={batchLimit}
                disabled={batchState.status !== "idle"}
                onChange={(e) => {
                  const maxVal = Math.max(1, Math.min(10000, unreviewed_count || 10000));
                  const parsed = Math.floor(Number(e.target.value));
                  if (!Number.isFinite(parsed)) {
                    setBatchLimit(1);
                  } else {
                    setBatchLimit(Math.max(1, Math.min(maxVal, parsed)));
                  }
                }}
                className="w-20 h-8 px-2 rounded-md bg-slate-950 border border-slate-800 font-mono tabular-nums"
              />
              <span className="text-[10px] font-mono text-slate-500">
                (1–{Math.max(1, Math.min(10000, unreviewed_count || 10000))})
              </span>
            </div>
            <select
              value={batchDepth}
              disabled={batchState.status !== "idle"}
              onChange={(e) => setBatchDepth(Number(e.target.value))}
              className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 font-mono"
            >
              <option value={8}>Depth 8 (Fastest / 4GB RAM)</option>
              <option value={10}>Depth 10 (Balanced)</option>
              <option value={12}>Depth 12 (Accurate)</option>
              <option value={16}>Depth 16 (Deep)</option>
              <option value={20}>Depth 20 (Very Deep)</option>
            </select>

            {batchState.status === "idle" ? (
              <button
                type="button"
                onClick={runBatchAnalysis}
                disabled={!unreviewed_count}
                className="h-8 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Analyze Queue
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (batchState.status === "paused") {
                      runBatchLoop(true);
                    } else {
                      sharedPauseFlag = true;
                      updateSharedBatchState((s) => ({ ...s, status: "paused" }));
                    }
                  }}
                  className="h-8 px-3 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  {batchState.status === "paused" ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sharedCancelFlag = true;
                    sharedPauseFlag = false;
                    if (!sharedBatchLoopActive) {
                      sharedBatchQueue = [];
                      sharedBatchIndex = 0;
                      updateSharedBatchState({ ...EMPTY_BATCH_STATE });
                    }
                  }}
                  className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>

        {batchState.status !== "idle" && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] text-slate-300">
              <span>
                {batchState.status === "paused" ? "Paused" : "Analyzing"}: {batchState.currentLabel}{" "}
                <span className="font-mono">(ply {batchState.plyDone}/{batchState.plyTotal})</span>
              </span>
              <span className="font-mono text-emerald-400">
                {batchState.doneGames} / {batchState.totalGames} games
                {formatEtaLabel(batchState.etaMs) ? ` • ${formatEtaLabel(batchState.etaMs)}` : ""}
              </span>
            </div>
            <div className="w-full h-1.5 rounded bg-slate-950 border border-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-200"
                style={{
                  width: `${
                    batchState.totalGames
                      ? Math.round((batchState.doneGames / batchState.totalGames) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Top KPI Cards */}
      {(() => {
        const effectivePlayerTarget =
          playerFilter !== "all" ? playerFilter : (data?.primary_account || null);
        const reviewedPlayerGames = (Array.isArray(analytics_games) ? analytics_games : [])
          .filter((g: any) => g.is_reviewed && g.include_in_analytics !== false)
          .filter((g: any) => {
            if (!effectivePlayerTarget) return true;
            const target = effectivePlayerTarget.toLowerCase();
            return (
              String(g.white_player || "").toLowerCase() === target ||
              String(g.black_player || "").toLowerCase() === target
            );
          })
          .sort((a: any, b: any) => String(b.date_played || "").localeCompare(String(a.date_played || "")))
          .slice(0, 20);
        const perfs: number[] = [];
        for (const g of reviewedPlayerGames) {
          let isBlack = false;
          if (effectivePlayerTarget) {
            isBlack =
              String(g.black_player || "").toLowerCase() ===
              effectivePlayerTarget.toLowerCase();
          } else {
            isBlack = g.user_color === "black";
          }
          const acc = isBlack ? g.black_accuracy : g.white_accuracy;
          const oppElo = isBlack ? g.white_elo : g.black_elo;
          const moveCount = Math.max(1, Math.ceil((g.ply_count || 30) / 2));
          if (typeof acc === "number" && acc > 0) {
            const acpl = Math.max(0, (100 - acc) * 2.2);
            const resForSide =
              g.result === "1/2-1/2"
                ? "draw"
                : (g.result === "1-0" && !isBlack) || (g.result === "0-1" && isBlack)
                ? "win"
                : "loss";
            perfs.push(
          estimateGameRatingClient(acc, acpl, moveCount, oppElo, resForSide) ?? 0
        );
          }
        }
        const estimatedStrength = perfs.length
          ? Math.round(perfs.reduce((a, b) => a + b, 0) / perfs.length / 10) * 10
          : null;
        return (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
              <div className="text-[11px] font-medium text-slate-400">Estimated strength</div>
              <div className="text-xl font-mono font-semibold text-emerald-400 mt-1 tabular-nums">
                {estimatedStrength !== null ? estimatedStrength : "—"}
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                {perfs.length > 0 ? `Avg of last ${perfs.length} reviewed` : "Review games to estimate"}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
              <div className="text-[11px] font-medium text-slate-400">Games &amp; Win Rate</div>
              <div className="text-xl font-mono font-semibold text-white mt-1 tabular-nums">{data.win_rate}%</div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                {totals.wins}W / {totals.draws}D / {totals.losses}L ({totals.games})
              </div>
            </div>

        <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400">White vs Black</div>
          <div className="text-xs font-mono font-semibold text-white mt-1.5">
            White: {by_color.white.win_rate}% <span className="text-slate-400 font-normal">({by_color.white.games}g)</span>
          </div>
          <div className="text-xs font-mono font-semibold text-slate-300 mt-1">
            Black: {by_color.black.win_rate}% <span className="text-slate-400 font-normal">({by_color.black.games}g)</span>
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400">Reviewed Games</div>
          <div className="text-xl font-mono font-semibold text-emerald-400 mt-1 tabular-nums">
            {data.blunder_stats?.reviewed_games ?? totals?.reviewed_games ?? 0}
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-1">
            {totalClassifiedMoves} classified moves
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-900 border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400">Historical Comparison</div>
          <div className="text-xs text-slate-300 mt-1.5 font-mono">
            Earlier ({historical_comparison?.earlier?.games ?? 0}g):{" "}
            <strong className="text-white">{historical_comparison?.earlier?.win_rate ?? 0}%</strong>
          </div>
          <div className="text-xs text-emerald-400 mt-1 font-mono">
            Recent ({historical_comparison?.recent?.games ?? 0}g):{" "}
            <strong>{historical_comparison?.recent?.win_rate ?? 0}%</strong>
          </div>
        </div>
      </div>
        );
      })()}

      {/* Full Move Classification Tally */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-white">
            Move Classification Breakdown
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            Total Moves: {totalClassifiedMoves}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
          {ALL_CLS.map((cls) => {
            const meta = CLASSIFICATION_META[cls];
            const count = Number(classification_tally?.[cls] || 0);
            const pct = totalClassifiedMoves ? ((count / totalClassifiedMoves) * 100).toFixed(1) : "0.0";
            return (
              <div
                key={cls}
                className="p-2.5 rounded-md bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ClassificationBadge classification={cls} size="sm" title={meta.label} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-200 truncate">
                      {meta.label}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">{pct}%</div>
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-white tabular-nums">{count}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-sky-400" />
              Rating History (Chronological)
            </div>
            <div className="cl-tab-group text-[11px]">
              <button
                type="button"
                onClick={() => setRatingMode("split")}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  ratingMode === "split" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                By Speed
              </button>
              <button
                type="button"
                onClick={() => setRatingMode("combined")}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  ratingMode === "combined" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                Combined
              </button>
            </div>
          </div>

          {rating_summary && Object.keys(rating_summary).length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {Object.entries(rating_summary).map(([tc, info]: [string, any]) => (
                <div
                  key={tc}
                  className="px-2 py-1 rounded-md bg-slate-950 border border-slate-800 flex items-center gap-1.5"
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: TC_COLORS[tc] || "#38bdf8" }}
                  />
                  <span className="capitalize font-medium text-slate-200">{tc}:</span>
                  <span className="font-mono text-white">{info.latest}</span>
                  <span
                    className={`font-mono ${
                      info.delta >= 0 ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    ({info.delta >= 0 ? "+" : ""}
                    {info.delta})
                  </span>
                  <span className="text-slate-500 font-mono">Peak {info.peak}</span>
                </div>
              ))}
            </div>
          )}

          <div className="h-56">
            {rating_history.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={splitRatingData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                  <XAxis
                    dataKey="timestamp_label"
                    tick={{ fontSize: 10, fill: palette.tick }}
                    minTickGap={24}
                  />
                  <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: palette.tick }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: palette.tooltipBg,
                      borderColor: palette.tooltipBorder,
                      color: palette.tooltipText,
                      fontSize: "12px",
                      borderRadius: "6px",
                    }}
                  />
                  {ratingMode === "split" && activeTcKeys.length > 1 ? (
                    <>
                      <Legend wrapperStyle={{ fontSize: "11px" }} />
                      {activeTcKeys.map((tc) => (
                        <Line
                          key={tc}
                          type="monotone"
                          dataKey={tc}
                          name={tc}
                          connectNulls
                          isAnimationActive={false}
                          stroke={TC_COLORS[tc] || "#38bdf8"}
                          strokeWidth={1.75}
                          dot={false}
                        />
                      ))}
                    </>
                  ) : (
                    <Line
                      type="monotone"
                      dataKey="elo"
                      name="Elo"
                      isAnimationActive={false}
                      stroke="#38bdf8"
                      strokeWidth={1.75}
                      dot={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Import rated games to see your Elo trajectory.
              </div>
            )}
          </div>
        </div>

        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4">
          <div className="text-xs font-semibold text-slate-200 mb-3 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Accuracy Trends (Reviewed Games)
          </div>
          <div className="h-56">
            {accuracy_trend.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={sampledAccuracyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: palette.tick }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: palette.tick }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: palette.tooltipBg,
                      borderColor: palette.tooltipBorder,
                      color: palette.tooltipText,
                      fontSize: "12px",
                      borderRadius: "6px",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="accuracy"
                    isAnimationActive={false}
                    dot={false}
                    stroke={theme === "light" ? "#2B5B84" : "#5B9BD5"}
                    strokeWidth={1.75}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Use the Batch Queue above or Game Review to populate accuracy trends.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Time Control Breakdown & Weakness Detection */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4">
          <div className="text-xs font-semibold text-slate-200 mb-3">
            Time-Control Performance
          </div>
          <div className="h-52">
            {by_time_class.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={by_time_class}>
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                  <XAxis dataKey="time_class" tick={{ fontSize: 11, fill: palette.tick }} />
                  <YAxis tick={{ fontSize: 10, fill: palette.tick }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: palette.tooltipBg,
                      borderColor: palette.tooltipBorder,
                      color: palette.tooltipText,
                      fontSize: "12px",
                      borderRadius: "6px",
                    }}
                  />
                  <Bar dataKey="wins" fill="#10b981" name="Wins" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="draws" fill="#64748b" name="Draws" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="losses" fill="#f43f5e" name="Losses" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No games yet.
              </div>
            )}
          </div>
        </div>

        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-2.5">
          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            Automated Weakness Detection
          </div>
          {weaknesses.length === 0 ? (
            <div className="text-xs text-slate-400 py-6">
              No major statistical weaknesses flagged yet (or review more games to unlock phase &amp; blunder diagnostics).
            </div>
          ) : (
            weaknesses.map((w: any, idx: number) => (
              <div
                key={idx}
                className="p-3 rounded-md bg-amber-500/10 border border-amber-500/25 text-xs"
              >
                <div className="font-semibold text-amber-300">
                  {w.area} — {w.metric}
                </div>
                <div className="text-slate-300 mt-0.5">{w.recommendation}</div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Opening Performance Table */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4">
        <div className="text-xs font-semibold text-slate-200 mb-3">Opening Performance</div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 pr-3 font-medium">ECO</th>
                <th className="py-2 pr-3 font-medium">Opening</th>
                <th className="py-2 pr-3 font-medium">Games</th>
                <th className="py-2 pr-3 font-medium">W / D / L</th>
                <th className="py-2 pr-3 font-medium">Win %</th>
                <th className="py-2 font-medium">Avg Accuracy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {opening_performance.map((op: any, i: number) => (
                <tr key={i} className="text-slate-200 hover:bg-slate-950/60">
                  <td className="py-2 pr-3 font-mono text-emerald-300">{op.eco}</td>
                  <td className="py-2 pr-3">{op.opening_name}</td>
                  <td className="py-2 pr-3 font-mono">{op.games}</td>
                  <td className="py-2 pr-3 font-mono">
                    {op.wins}/{op.draws}/{op.losses}
                  </td>
                  <td className="py-2 pr-3 font-mono font-medium">{op.win_rate}%</td>
                  <td className="py-2 font-mono">
                    {op.avg_accuracy !== null ? `${op.avg_accuracy}%` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
