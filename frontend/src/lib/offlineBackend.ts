import { Chess } from "chess.js";
import { Collection, GameDetail, GameSummary, MoveRecord, SavedVariation, TrainingPuzzle } from "../types/chess";
import { hasLocalGeminiApiKey } from "./geminiClient";
import { explainMoveLocally } from "./offlineCoach";
import {
  analyzeGameReviewLocal,
  buildMarkdownReportLocal,
  detectOpeningFromEpds,
  extractPositionFactsLocal,
  fenToEpd,
} from "./offlineReviewEngine";
import {
  getDefaultOfflineUser,
  offlineStore,
  PuzzleProgressRecord,
  saveOfflineUser,
  setSavedChesscomUsername,
  setSavedLichessUsername,
  STORAGE_KEYS,
  StoredOfflineGame,
  StoredOfflineReview,
} from "./offlineStorage";
import { normalizeSearchText } from "./textUtils";

interface TrainingBundle {
  puzzles_meta: any;
  general_puzzles: any[];
  daily_puzzle: any;
  drills: any[];
  patterns: any[];
  curated_games: any[];
  curated_sessions: Record<string, { white: any; black: any }>;
}

interface OpeningsBundle {
  families: any[];
  trees: Record<string, any>;
  repertoire: any[];
  eco_by_epd: Record<string, { eco: string; name: string; ply: number }>;
  book_continuations: Record<string, string[]>;
}

let trainingPromise: Promise<TrainingBundle> | null = null;
let openingsPromise: Promise<OpeningsBundle> | null = null;

async function getTrainingBundle(): Promise<TrainingBundle> {
  if (!trainingPromise) {
    trainingPromise = fetch("/offline-data/training_bundle.json").then((r) => {
      if (!r.ok) throw new Error(`Failed to load training_bundle.json (${r.status})`);
      return r.json();
    });
  }
  return trainingPromise;
}

async function getOpeningsBundle(): Promise<OpeningsBundle> {
  if (!openingsPromise) {
    openingsPromise = fetch("/offline-data/openings_bundle.json").then((r) => {
      if (!r.ok) throw new Error(`Failed to load openings_bundle.json (${r.status})`);
      return r.json();
    });
  }
  return openingsPromise;
}

function makeId(prefix = "id"): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function timeControlClass(tc: string): string {
  if (!tc || tc === "-" || tc === "?" || tc === "*") return "unknown";
  if (tc.includes("/")) return "daily";
  const parts = tc.split("+");
  const base = parseInt(parts[0], 10);
  const inc = parts[1] ? parseInt(parts[1], 10) : 0;
  if (Number.isNaN(base)) return "unknown";
  const total = base + 40 * (Number.isNaN(inc) ? 0 : inc);
  if (total < 180) return "bullet";
  if (total < 600) return "blitz";
  if (total < 1800) return "rapid";
  return "classical";
}

function splitPgnGames(pgnText: string): string[] {
  const normalized = pgnText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const chunks = normalized.split(/\n(?=\[Event\s)/);
  return chunks.map((c) => c.trim()).filter(Boolean);
}

function hashString(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `h_${(h >>> 0).toString(16)}_${text.length}`;
}

function parseSinglePgn(
  pgnChunk: string,
  ecoByEpd: Record<string, { eco: string; name: string; ply: number }>
): Omit<
  StoredOfflineGame,
  "id" | "created_at" | "is_reviewed" | "is_public" | "tags" | "collection_id"
> | null {
  const chess = new Chess();
  try {
    chess.loadPgn(pgnChunk);
  } catch {
    return null;
  }
  const headers = chess.getHeaders();
  const initialFen = headers.FEN || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const history = chess.history({ verbose: true });

  const replay = new Chess(initialFen);
  const moves: MoveRecord[] = [];
  const epds: string[] = [fenToEpd(replay.fen())];
  for (let i = 0; i < history.length; i++) {
    const mv = history[i];
    const fenBefore = replay.fen();
    const res = replay.move(mv.san);
    if (!res) break;
    const fenAfter = replay.fen();
    const epdBefore = fenToEpd(fenBefore);
    const epdAfter = fenToEpd(fenAfter);
    epds.push(epdAfter);
    moves.push({
      ply: i + 1,
      move_number: Math.floor(i / 2) + 1,
      color: mv.color === "w" ? "white" : "black",
      san: mv.san,
      uci: `${mv.from}${mv.to}${mv.promotion || ""}`,
      fen_before: fenBefore,
      fen_after: fenAfter,
      epd_before: epdBefore,
      epd_after: epdAfter,
    });
  }

  const detected = detectOpeningFromEpds(epds.slice(1), ecoByEpd);
  const whitePlayer = headers.White || "White";
  const blackPlayer = headers.Black || "Black";
  const whiteElo = headers.WhiteElo ? parseInt(headers.WhiteElo, 10) || null : null;
  const blackElo = headers.BlackElo ? parseInt(headers.BlackElo, 10) || null : null;
  const tc = headers.TimeControl || "-";

  const uniqueRef =
    headers.Link ||
    (headers.Site && headers.Site.startsWith("https://lichess.org/") ? headers.Site : "") ||
    (headers.StartTime || headers.UTCTime
      ? `${headers.Date || ""}|${headers.StartTime || headers.UTCTime}`
      : "");
  const dedupKey = uniqueRef
    ? `ref|${uniqueRef.trim().toLowerCase()}`
    : `${whitePlayer.toLowerCase()}|${blackPlayer.toLowerCase()}|${headers.Date || ""}|${moves
        .map((m) => m.uci)
        .join(" ")}`;

  return {
    source: "pgn_paste",
    white_player: whitePlayer,
    black_player: blackPlayer,
    white_elo: whiteElo,
    black_elo: blackElo,
    result: headers.Result || "*",
    event: headers.Event || "Imported Game",
    site: headers.Site || "Offline",
    date_played: headers.Date || new Date().toISOString().slice(0, 10).replace(/-/g, "."),
    time_control: tc,
    time_class: timeControlClass(tc),
    eco: headers.ECO || detected.eco,
    opening_name: headers.Opening || detected.openingName,
    user_color: null,
    ply_count: moves.length,
    white_accuracy: null,
    black_accuracy: null,
    white_acpl: null,
    black_acpl: null,
    include_in_analytics: true,
    share_slug: null,
    initial_fen: initialFen,
    pgn: pgnChunk,
    moves_json: moves,
    headers_json: headers,
    notes: null,
    dedup_hash: hashString(dedupKey),
    epds,
  };
}

function toSummary(g: StoredOfflineGame): GameSummary {
  return {
    id: g.id,
    collection_id: g.collection_id,
    source: g.source,
    white_player: g.white_player,
    black_player: g.black_player,
    white_elo: g.white_elo,
    black_elo: g.black_elo,
    result: g.result,
    event: g.event,
    site: g.site,
    date_played: g.date_played,
    time_control: g.time_control,
    time_class: g.time_class,
    eco: g.eco,
    opening_name: g.opening_name,
    user_color: g.user_color,
    ply_count: g.ply_count,
    is_reviewed: g.is_reviewed,
    white_accuracy: g.white_accuracy,
    black_accuracy: g.black_accuracy,
    tags: g.tags || [],
    is_public: g.is_public,
    include_in_analytics: g.include_in_analytics ?? true,
    share_slug: g.share_slug,
    created_at: g.created_at,
  };
}

function isBotGame(g: StoredOfflineGame): boolean {
  const src = (g.source || "").toLowerCase();
  if (["bot", "vs_engine", "opening_bot"].includes(src)) return true;
  if ((g.tags || []).some((t) => ["vs-bot", "bot", "opening-practice"].includes(t.toLowerCase()))) return true;
  return false;
}

function isEngineVsEngineGame(g: StoredOfflineGame): boolean {
  return (g.source || "").toLowerCase() === "engine_vs_engine";
}

function inferSidesFromGames(games: StoredOfflineGame[]) {
  const user = getDefaultOfflineUser();
  const primaryNames = new Set<string>();
  if (user.chesscom_username) primaryNames.add(user.chesscom_username.toLowerCase());
  if (user.lichess_username) primaryNames.add(user.lichess_username.toLowerCase());
  return { primaryNames, user };
}

async function buildOfflineAnalytics(params: URLSearchParams) {
  const timeClassFilter = params.get("time_class") || "all";
  const colorFilter = params.get("color") || "all";
  const playerFilter = (params.get("player") || "all").trim();

  const allGames = await offlineStore.getAllGames();
  const { primaryNames } = inferSidesFromGames(allGames);
  const nameFreq = new Map<string, number>();
  const casing = new Map<string, string>();
  for (const g of allGames) {
    if (isBotGame(g) || isEngineVsEngineGame(g)) continue;
    for (const raw of [g.white_player, g.black_player]) {
      if (!raw || ["White", "Black", "Player", "Engine"].includes(raw)) continue;
      const lower = raw.toLowerCase();
      nameFreq.set(lower, (nameFreq.get(lower) || 0) + 1);
      if (!casing.has(lower)) casing.set(lower, raw);
    }
  }
  if (nameFreq.size > 0 && primaryNames.size === 0) {
    const top = Array.from(nameFreq.entries()).sort((a, b) => b[1] - a[1])[0][0];
    primaryNames.add(top);
  }
  const availablePlayers = Array.from(nameFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([lower, count]) => ({ name: casing.get(lower) || lower, count }));
  if (availablePlayers.length === 0 && primaryNames.size > 0) {
    for (const p of primaryNames) {
      availablePlayers.push({ name: casing.get(p) || p, count: 0 });
    }
  }

  const filteredRecords: Array<{ g: StoredOfflineGame; myColor: "white" | "black"; outcome: "win" | "loss" | "draw" }> = [];
  const analyticsCatalog: any[] = [];
  let excludedCount = 0;
  let engineVsEngineCount = 0;

  const botTotals = { games: 0, wins: 0, draws: 0, losses: 0 };
  const botAccs: number[] = [];
  const botAcpls: number[] = [];
  let botReviewed = 0;
  const botByColor = {
    white: { games: 0, wins: 0, draws: 0, losses: 0, accs: [] as number[] },
    black: { games: 0, wins: 0, draws: 0, losses: 0, accs: [] as number[] },
  };
  const byBotMap = new Map<string, { bot_name: string; games: number; wins: number; draws: number; losses: number; accs: number[] }>();
  const botRecent: any[] = [];

  for (const g of allGames) {
    if (isEngineVsEngineGame(g)) {
      engineVsEngineCount++;
      continue;
    }
    const myColor: "white" | "black" =
      g.user_color ||
      (primaryNames.has(g.black_player.toLowerCase()) ? "black" : "white");
    const myAcc = myColor === "white" ? g.white_accuracy : g.black_accuracy;
    const myAcpl = myColor === "white" ? g.white_acpl : g.black_acpl;
    const outcome: "win" | "loss" | "draw" =
      (myColor === "white" && g.result === "1-0") || (myColor === "black" && g.result === "0-1")
        ? "win"
        : (myColor === "white" && g.result === "0-1") || (myColor === "black" && g.result === "1-0")
        ? "loss"
        : "draw";

    if (isBotGame(g)) {
      const botName = myColor === "white" ? g.black_player : g.white_player;
      botTotals.games++;
      botTotals[outcome === "win" ? "wins" : outcome === "loss" ? "losses" : "draws"]++;
      if (g.is_reviewed) botReviewed++;
      if (typeof myAcc === "number") {
        botAccs.push(myAcc);
        botByColor[myColor].accs.push(myAcc);
      }
      if (typeof myAcpl === "number") botAcpls.push(myAcpl);
      botByColor[myColor].games++;
      botByColor[myColor][outcome === "win" ? "wins" : outcome === "loss" ? "losses" : "draws"]++;
      const bEntry = byBotMap.get(botName) || { bot_name: botName, games: 0, wins: 0, draws: 0, losses: 0, accs: [] };
      bEntry.games++;
      bEntry[outcome === "win" ? "wins" : outcome === "loss" ? "losses" : "draws"]++;
      if (typeof myAcc === "number") bEntry.accs.push(myAcc);
      byBotMap.set(botName, bEntry);
      botRecent.push({
        id: g.id,
        bot_name: botName,
        user_color: myColor,
        result: g.result,
        outcome,
        date_played: g.date_played,
        opening_name: g.opening_name,
        ply_count: g.ply_count,
        is_reviewed: g.is_reviewed,
        user_accuracy: myAcc,
      });
      continue;
    }

    analyticsCatalog.push({
      id: g.id,
      white_player: g.white_player,
      black_player: g.black_player,
      result: g.result,
      time_class: g.time_class,
      date_played: g.date_played,
      opening_name: g.opening_name,
      is_reviewed: g.is_reviewed,
      include_in_analytics: g.include_in_analytics ?? true,
      user_color: myColor,
      user_accuracy: myAcc,
    });

    if (g.include_in_analytics === false) {
      excludedCount++;
      continue;
    }
    if (timeClassFilter !== "all" && g.time_class !== timeClassFilter) continue;
    if (colorFilter !== "all" && myColor !== colorFilter) continue;
    if (playerFilter !== "all") {
      const pf = playerFilter.toLowerCase();
      if (g.white_player.toLowerCase() !== pf && g.black_player.toLowerCase() !== pf) continue;
    }
    filteredRecords.push({ g, myColor, outcome });
  }

  const avg = (arr: number[]) =>
    arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0.0;

  const totals = {
    games: filteredRecords.length,
    wins: filteredRecords.filter((r) => r.outcome === "win").length,
    losses: filteredRecords.filter((r) => r.outcome === "loss").length,
    draws: filteredRecords.filter((r) => r.outcome === "draw").length,
    reviewed_games: filteredRecords.filter((r) => r.g.is_reviewed).length,
    avg_accuracy: avg(
      filteredRecords
        .map((r) => (r.myColor === "white" ? r.g.white_accuracy : r.g.black_accuracy))
        .filter((x): x is number => typeof x === "number")
    ),
    avg_acpl: avg(
      filteredRecords
        .map((r) => (r.myColor === "white" ? r.g.white_acpl : r.g.black_acpl))
        .filter((x): x is number => typeof x === "number")
    ),
  };

  const byColor = (["white", "black"] as const).reduce((acc, c) => {
    const sub = filteredRecords.filter((r) => r.myColor === c);
    const w = sub.filter((r) => r.outcome === "win").length;
    acc[c] = {
      games: sub.length,
      wins: w,
      losses: sub.filter((r) => r.outcome === "loss").length,
      draws: sub.filter((r) => r.outcome === "draw").length,
      win_rate: sub.length ? Math.round((1000 * w) / sub.length) / 10 : 0.0,
      avg_accuracy: avg(
        sub.map((r) => (c === "white" ? r.g.white_accuracy : r.g.black_accuracy)).filter((x): x is number => typeof x === "number")
      ),
      avg_acpl: avg(
        sub.map((r) => (c === "white" ? r.g.white_acpl : r.g.black_acpl)).filter((x): x is number => typeof x === "number")
      ),
    };
    return acc;
  }, {} as Record<string, any>);

  const tcMap = new Map<string, typeof filteredRecords>();
  for (const r of filteredRecords) {
    const arr = tcMap.get(r.g.time_class) || [];
    arr.push(r);
    tcMap.set(r.g.time_class, arr);
  }
  const byTimeClass = Array.from(tcMap.entries()).map(([tc, sub]) => {
    const w = sub.filter((r) => r.outcome === "win").length;
    return {
      time_class: tc,
      games: sub.length,
      wins: w,
      losses: sub.filter((r) => r.outcome === "loss").length,
      draws: sub.filter((r) => r.outcome === "draw").length,
      win_rate: sub.length ? Math.round((1000 * w) / sub.length) / 10 : 0.0,
      avg_accuracy: avg(
        sub
          .map((r) => (r.myColor === "white" ? r.g.white_accuracy : r.g.black_accuracy))
          .filter((x): x is number => typeof x === "number")
      ),
    };
  });

  const opMap = new Map<string, { eco: string; opening_name: string; games: number; wins: number; draws: number; losses: number; accs: number[] }>();
  for (const r of filteredRecords) {
    const key = `${r.g.eco || ""}|${r.g.opening_name || "Unknown"}`;
    const cur = opMap.get(key) || {
      eco: r.g.eco || "—",
      opening_name: r.g.opening_name || "Unknown",
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      accs: [],
    };
    cur.games++;
    cur[r.outcome === "win" ? "wins" : r.outcome === "loss" ? "losses" : "draws"]++;
    const a = r.myColor === "white" ? r.g.white_accuracy : r.g.black_accuracy;
    if (typeof a === "number") cur.accs.push(a);
    opMap.set(key, cur);
  }

  const sortedForHistory = [...filteredRecords].sort((a, b) =>
    (a.g.date_played || a.g.created_at || "").localeCompare(b.g.date_played || b.g.created_at || "")
  );
  const ratingHistory = sortedForHistory
    .map((r) => {
      const elo = r.myColor === "white" ? r.g.white_elo : r.g.black_elo;
      return elo
        ? {
            date: r.g.date_played,
            timestamp_label: r.g.date_played,
            rating: elo,
            elo,
            time_class: r.g.time_class,
          }
        : null;
    })
    .filter(Boolean) as Array<{
    date: string;
    timestamp_label: string;
    rating: number;
    elo: number;
    time_class: string;
  }>;

  const ratingHistoryByTc: Record<string, typeof ratingHistory> = {};
  const ratingSummary: Record<string, { latest: number; delta: number; peak: number; count: number }> = {};
  for (const pt of ratingHistory) {
    if (!ratingHistoryByTc[pt.time_class]) ratingHistoryByTc[pt.time_class] = [];
    ratingHistoryByTc[pt.time_class].push(pt);
  }
  for (const [tc, pts] of Object.entries(ratingHistoryByTc)) {
    const first = pts[0].elo;
    const latest = pts[pts.length - 1].elo;
    const peak = Math.max(...pts.map((x) => x.elo));
    ratingSummary[tc] = { latest, delta: latest - first, peak, count: pts.length };
  }

  const splitIdx = Math.floor(sortedForHistory.length / 2);
  const earlierSlice = sortedForHistory.slice(0, splitIdx);
  const recentSlice = sortedForHistory.slice(splitIdx);
  const historicalComparison = {
    earlier: {
      games: earlierSlice.length,
      win_rate: earlierSlice.length
        ? Math.round((1000 * earlierSlice.filter((r) => r.outcome === "win").length) / earlierSlice.length) / 10
        : 0,
      avg_accuracy: avg(
        earlierSlice
          .map((r) => (r.myColor === "white" ? r.g.white_accuracy : r.g.black_accuracy))
          .filter((x): x is number => typeof x === "number")
      ),
    },
    recent: {
      games: recentSlice.length,
      win_rate: recentSlice.length
        ? Math.round((1000 * recentSlice.filter((r) => r.outcome === "win").length) / recentSlice.length) / 10
        : 0,
      avg_accuracy: avg(
        recentSlice
          .map((r) => (r.myColor === "white" ? r.g.white_accuracy : r.g.black_accuracy))
          .filter((x): x is number => typeof x === "number")
      ),
    },
  };

  const accuracyTrend = filteredRecords
    .filter((r) => r.g.is_reviewed)
    .map((r) => ({
      date: r.g.date_played,
      accuracy: (r.myColor === "white" ? r.g.white_accuracy : r.g.black_accuracy) ?? 0,
      acpl: (r.myColor === "white" ? r.g.white_acpl : r.g.black_acpl) ?? 0,
      opponent: r.myColor === "white" ? r.g.black_player : r.g.white_player,
    }));

  const allReviews = await offlineStore.getAllReviews();
  const reviewMap = new Map(allReviews.map((rv) => [rv.game_id, rv]));
  const classTally: Record<string, number> = {};
  const phaseVals: Record<string, number[]> = { opening: [], middlegame: [], endgame: [] };
  const blundersByPhase: Record<string, number> = { opening: 0, middlegame: 0, endgame: 0 };
  for (const r of filteredRecords) {
    const rv = reviewMap.get(r.g.id);
    if (!rv) continue;
    for (const m of rv.moves_analysis || []) {
      if (m.color !== r.myColor) continue;
      const clsKey = m.classification === "missed_opportunity" ? "missed_win" : m.classification;
      classTally[clsKey] = (classTally[clsKey] || 0) + 1;
      if (phaseVals[m.phase]) phaseVals[m.phase].push(m.accuracy);
      if (m.classification === "blunder" && blundersByPhase[m.phase] !== undefined) {
        blundersByPhase[m.phase]++;
      }
    }
  }

  const weaknesses: Array<{ area: string; metric: string; recommendation: string }> = [];
  if (phaseVals.opening.length >= 5 && avg(phaseVals.opening) < 70) {
    weaknesses.push({
      area: "Opening",
      metric: `${avg(phaseVals.opening)}% avg accuracy`,
      recommendation: "Practice core opening plans in the Opening Learner to reduce early inaccuracies.",
    });
  }
  if (phaseVals.endgame.length >= 5 && avg(phaseVals.endgame) < 70) {
    weaknesses.push({
      area: "Endgame",
      metric: `${avg(phaseVals.endgame)}% avg accuracy`,
      recommendation: "Drill king opposition and rook endgames inside Tools → Drills Library.",
    });
  }
  if ((classTally.blunder || 0) >= 3) {
    weaknesses.push({
      area: "Blunder Rate",
      metric: `${classTally.blunder} blunder(s)`,
      recommendation: "Review your critical moments and solve My Mistakes puzzles to spot tactical threats sooner.",
    });
  }

  return {
    totals,
    win_rate: totals.games ? Math.round((1000 * totals.wins) / totals.games) / 10 : 0.0,
    by_color: byColor,
    by_time_class: byTimeClass,
    opening_performance: Array.from(opMap.values())
      .sort((a, b) => b.games - a.games)
      .slice(0, 25)
      .map((o) => ({
        ...o,
        win_rate: o.games ? Math.round((1000 * o.wins) / o.games) / 10 : 0.0,
        avg_accuracy: avg(o.accs),
      })),
    rating_history: ratingHistory,
    rating_history_by_time_class: ratingHistoryByTc,
    rating_summary: ratingSummary,
    accuracy_trend: accuracyTrend,
    blunder_stats: {
      reviewed_games: totals.reviewed_games,
      total_blunders: classTally.blunder || 0,
      total_mistakes: classTally.mistake || 0,
      total_inaccuracies: classTally.inaccuracy || 0,
      by_phase: blundersByPhase,
    },
    classification_tally: classTally,
    phase_averages: {
      opening: avg(phaseVals.opening),
      middlegame: avg(phaseVals.middlegame),
      endgame: avg(phaseVals.endgame),
    },
    weaknesses,
    historical_comparison: historicalComparison,
    unreviewed_count: filteredRecords.filter((r) => !r.g.is_reviewed).length,
    available_players: availablePlayers,
    excluded_count: excludedCount,
    engine_vs_engine_excluded: engineVsEngineCount,
    analytics_games: analyticsCatalog.slice(0, 300),
    bot_analytics: {
      totals: botTotals,
      win_rate: botTotals.games ? Math.round((1000 * botTotals.wins) / botTotals.games) / 10 : 0.0,
      reviewed_games: botReviewed,
      avg_accuracy: avg(botAccs),
      avg_acpl: avg(botAcpls),
      by_color: {
        white: {
          ...botByColor.white,
          win_rate: botByColor.white.games ? Math.round((1000 * botByColor.white.wins) / botByColor.white.games) / 10 : 0.0,
          avg_accuracy: avg(botByColor.white.accs),
        },
        black: {
          ...botByColor.black,
          win_rate: botByColor.black.games ? Math.round((1000 * botByColor.black.wins) / botByColor.black.games) / 10 : 0.0,
          avg_accuracy: avg(botByColor.black.accs),
        },
      },
      by_bot: Array.from(byBotMap.values())
        .map((b) => ({
          ...b,
          win_rate: b.games ? Math.round((1000 * b.wins) / b.games) / 10 : 0.0,
          avg_accuracy: avg(b.accs),
        }))
        .sort((a, b) => b.games - a.games),
      recent_games: botRecent.reverse().slice(0, 25),
      engine_vs_engine_count: engineVsEngineCount,
    },
  };
}

function loadLichessCache(): Record<string, any> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.LICHESS_CACHE) || "{}");
  } catch {
    return {};
  }
}

function saveLichessCache(cache: Record<string, any>) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > 120) {
      for (const k of keys.slice(0, keys.length - 100)) delete cache[k];
    }
    localStorage.setItem(STORAGE_KEYS.LICHESS_CACHE, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

const POPULAR_FIRST_MOVES: Record<string, number> = {
  e4: 1000, d4: 950, Nf3: 850, c4: 800, g3: 600, b3: 500, f4: 480, Nc3: 450, e3: 400, d3: 380,
};

function sortContinuationsByPopularity(
  cont: string[],
  fen: string,
  ecoByEpd: Record<string, { eco: string; name: string; ply: number }>
): string[] {
  const counts = new Map<string, number>();
  const isStart = fen.startsWith("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w ");
  for (const san of cont) {
    let score = isStart ? POPULAR_FIRST_MOVES[san] || 0 : 0;
    try {
      const c = new Chess(fen);
      const m = c.move(san);
      if (m) {
        const nextEpd = fenToEpd(c.fen());
        if (ecoByEpd[nextEpd]) score += 100;
        // Bonus for ECO entries that follow this position
        const nextPrefix = nextEpd.split(" ")[0];
        if (nextPrefix) {
          let hits = 0;
          for (const k of Object.keys(ecoByEpd)) {
            if (k === nextEpd) hits += 5;
          }
          score += hits;
        }
      }
    } catch {
      // ignore
    }
    counts.set(san, score);
  }
  return [...cont].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b));
}

export function pickDailyPuzzleForDate(catalog: any[], dateStr: string): any | null {
  if (!catalog || catalog.length === 0) return null;
  // Deterministic FNV-1a seeded hash over the local date string
  let h = 2166136261;
  const seed = `chesslab-daily::${dateStr}`;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = (h >>> 0) % catalog.length;
  return catalog[idx];
}

function getLocalDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function fetchLichessExplorerWithFallback(fen: string, source: string, movesLimit: number) {
  const openings = await getOpeningsBundle();
  const epd = fenToEpd(fen);
  const cacheKey = `${source}:${epd}:${movesLimit}`;
  const cache = loadLichessCache();

  if (typeof navigator === "undefined" || navigator.onLine !== false) {
    try {
      const endpoint = source === "lichess" ? "https://explorer.lichess.org/lichess" : "https://explorer.lichess.org/masters";
      const qs = new URLSearchParams({ fen, moves: String(movesLimit) });
      const resp = await fetch(`${endpoint}?${qs.toString()}`);
      if (resp.ok) {
        const data = await resp.json();
        const total = (data.white || 0) + (data.draws || 0) + (data.black || 0);
        const wPct = total ? Math.round((1000 * (data.white || 0)) / total) / 10 : 0;
        const dPct = total ? Math.round((1000 * (data.draws || 0)) / total) / 10 : 0;
        const bPct = total ? Math.round((1000 * (data.black || 0)) / total) / 10 : 0;
        const openingMeta = data.opening || openings.eco_by_epd[epd] || null;
        const out = {
          source,
          cached: false,
          offline_fallback: false,
          fallback_used: false,
          status_note: `Lichess ${source === "masters" ? "Masters" : "DB"} (live)`,
          fen,
          eco: openingMeta?.eco || null,
          opening_name: openingMeta?.name || null,
          white: data.white || 0,
          white_wins: data.white || 0,
          draws: data.draws || 0,
          black: data.black || 0,
          black_wins: data.black || 0,
          white_pct: wPct,
          draw_pct: dPct,
          black_pct: bPct,
          total_games: total,
          opening: openingMeta,
          moves: (data.moves || []).slice(0, movesLimit).map((m: any) => {
            const mt = (m.white || 0) + (m.draws || 0) + (m.black || 0);
            return {
              uci: m.uci,
              san: m.san,
              white: m.white || 0,
              draws: m.draws || 0,
              black: m.black || 0,
              total: mt,
              average_rating: m.averageRating || m.average_rating || null,
              white_pct: mt ? Math.round((1000 * (m.white || 0)) / mt) / 10 : 0,
              draw_pct: mt ? Math.round((1000 * (m.draws || 0)) / mt) / 10 : 0,
              black_pct: mt ? Math.round((1000 * (m.black || 0)) / mt) / 10 : 0,
              opening: m.opening || null,
              is_book: true,
            };
          }),
          top_games: data.topGames || [],
        };
        cache[cacheKey] = out;
        saveLichessCache(cache);
        return out;
      }
    } catch {
      // fall through to cache / local TSV continuations
    }
  }

  if (cache[cacheKey]) {
    return { ...cache[cacheKey], cached: true };
  }

  const rawCont = openings.book_continuations[epd] || [];
  const cont = sortContinuationsByPopularity(rawCont, fen, openings.eco_by_epd);
  const chess = new Chess(fen);
  const effectiveLimit = movesLimit > 0 ? Math.max(movesLimit, cont.length) : cont.length;
  const moves = cont.slice(0, effectiveLimit).map((san) => {
    let uci = "";
    try {
      const m = chess.move(san);
      if (m) {
        uci = `${m.from}${m.to}${m.promotion || ""}`;
        chess.undo();
      }
    } catch {
      // ignore
    }
    return {
      uci,
      san,
      white: 0,
      draws: 0,
      black: 0,
      total: 0,
      average_rating: null,
      white_pct: 33.3,
      draw_pct: 33.4,
      black_pct: 33.3,
      opening: null,
      is_book: true,
    };
  });

  const openingMeta = openings.eco_by_epd[epd] || null;
  return {
    source,
    cached: false,
    offline_fallback: true,
    fallback_used: true,
    status_note: "Offline ECO book",
    fen,
    eco: openingMeta?.eco || null,
    opening_name: openingMeta?.name || null,
    white: 0,
    white_wins: 0,
    draws: 0,
    black: 0,
    black_wins: 0,
    white_pct: 33.3,
    draw_pct: 33.4,
    black_pct: 33.3,
    total_games: 0,
    opening: openingMeta,
    moves,
    top_games: [],
  };
}

function filterGeneralPuzzlesLocal(items: any[], params: URLSearchParams) {
  const tier = params.get("tier");
  const theme = params.get("theme");
  const mateIn = params.get("mate_in");
  const side = (params.get("side") || params.get("side_to_move") || "").trim().toLowerCase();
  const minRating = params.get("min_rating") ? Number(params.get("min_rating")) : null;
  const maxRating = params.get("max_rating") ? Number(params.get("max_rating")) : null;

  const tierBounds: Record<string, [number, number]> = {
    beginner: [0, 1099],
    easy: [800, 1099],
    rookie: [1100, 1299],
    intermediate: [1100, 1499],
    advanced: [1500, 1899],
    hard: [1900, 2199],
    master: [2200, 9999],
  };

  return items.filter((it) => {
    if ((side === "white" || side === "black") && it.side_to_move !== side) return false;
    if (tier && tier !== "all" && tierBounds[tier]) {
      const [lo, hi] = tierBounds[tier];
      if (it.rating < lo || it.rating > hi) return false;
    }
    if (minRating !== null && it.rating < minRating) return false;
    if (maxRating !== null && it.rating > maxRating) return false;
    if (mateIn && mateIn !== "all") {
      if (mateIn === "2_plus") {
        if (!it.mate_in || it.mate_in < 2) return false;
      } else if (mateIn === "5_plus") {
        if (!it.mate_in || it.mate_in < 5) return false;
      } else if (it.mate_in !== Number(mateIn)) {
        return false;
      }
    }
    if (theme && theme !== "all") {
      if (theme === "mate_2_plus") {
        if (!it.mate_in || it.mate_in < 2) return false;
      } else if (theme === "mate") {
        if (!it.mate_in && !String(it.theme || "").startsWith("mate")) return false;
      } else {
        const themes: string[] = it.themes || [];
        if (it.theme !== theme && !themes.includes(theme)) return false;
      }
    }
    return true;
  });
}

async function importParsedGamesLocally(
  pgnChunks: string[],
  opts: {
    source: string;
    collectionId?: string | null;
    userColor?: "white" | "black" | null;
    tags?: string[];
    skipDuplicates?: boolean;
    targetUsername?: string | null;
    includeInAnalytics?: boolean;
    maxNewGames?: number;
    existingHashes?: Set<string>;
    onProgress?: (info: { processed: number; imported: number; skipped: number; invalid?: number }) => void;
  }
) {
  const openings = await getOpeningsBundle();
  let existingHashes = opts.existingHashes;
  if (!existingHashes) {
    const existing = await offlineStore.getAllGames();
    existingHashes = new Set(existing.map((g) => g.dedup_hash));
  }
  let importedCount = 0;
  let duplicatesSkipped = 0;
  let invalidSkipped = 0;
  let processed = 0;
  const importedGames: GameSummary[] = [];
  const skipDup = opts.skipDuplicates !== false;
  const tu = opts.targetUsername?.trim().toLowerCase() || null;
  const maxNew = opts.maxNewGames ?? 10000;
  const batch: StoredOfflineGame[] = [];

  const flushBatch = async () => {
    if (!batch.length) return;
    await offlineStore.putGamesBatch(batch.splice(0, batch.length));
    // Yield briefly so mobile WebView stays responsive on 1,000-5,000 game imports
    await new Promise((r) => setTimeout(r, 0));
  };

  for (const chunk of pgnChunks) {
    if (importedCount >= maxNew) break;
    processed++;
    const parsed = parseSinglePgn(chunk, openings.eco_by_epd);
    if (!parsed) {
      invalidSkipped++;
      continue;
    }
    // A parsed game with no moves and no result is likely not a valid chess game
    if (parsed.ply_count === 0 && !parsed.result) {
      invalidSkipped++;
      continue;
    }
    if (skipDup && existingHashes.has(parsed.dedup_hash)) {
      duplicatesSkipped++;
      continue;
    }
    existingHashes.add(parsed.dedup_hash);
    let inferredColor = opts.userColor || null;
    if (!inferredColor && tu) {
      if (parsed.white_player.toLowerCase() === tu) inferredColor = "white";
      else if (parsed.black_player.toLowerCase() === tu) inferredColor = "black";
    }
    const stored: StoredOfflineGame = {
      ...parsed,
      id: makeId("gm"),
      source: opts.source,
      collection_id: opts.collectionId || null,
      user_color: inferredColor,
      tags: opts.tags || [],
      is_reviewed: false,
      is_public: false,
      include_in_analytics:
        opts.includeInAnalytics !== undefined
          ? opts.includeInAnalytics
          : !["engine_vs_engine", "bot", "vs_engine", "opening_bot"].includes(opts.source),
      created_at: new Date().toISOString(),
    };
    batch.push(stored);
    importedCount++;
    if (importedGames.length < 25) importedGames.push(toSummary(stored));

    if (batch.length >= 60) {
      await flushBatch();
      opts.onProgress?.({ processed, imported: importedCount, skipped: duplicatesSkipped + invalidSkipped });
    }
  }
  await flushBatch();
  opts.onProgress?.({ processed, imported: importedCount, skipped: duplicatesSkipped + invalidSkipped });
  return { imported_count: importedCount, duplicates_skipped: duplicatesSkipped, invalid_skipped: invalidSkipped, games: importedGames };
}

export async function handleOfflineApiRequest<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const [pathname, rawQuery = ""] = path.split("?");
  const params = new URLSearchParams(rawQuery);
  const body =
    typeof options.body === "string" && options.body
      ? JSON.parse(options.body)
      : {};

  // --- AUTH & PREFERENCES ---
  if (pathname === "/api/auth/me") {
    return getDefaultOfflineUser() as T;
  }
  if (pathname === "/api/auth/preferences" && method === "PATCH") {
    const user = getDefaultOfflineUser();
    const patch = body.preferences && typeof body.preferences === "object" ? body.preferences : body;
    user.preferences = { ...user.preferences, ...patch };
    saveOfflineUser(user);
    return user as T;
  }
  if (pathname === "/api/auth/login" || pathname === "/api/auth/register" || pathname === "/api/auth/verify") {
    const user = getDefaultOfflineUser();
    if (body.username) user.username = String(body.username);
    saveOfflineUser(user);
    return { access_token: "offline-local-token", verified: true, user } as T;
  }

  // --- COLLECTIONS ---
  if (pathname === "/api/collections" && method === "GET") {
    const [cols, games] = await Promise.all([
      offlineStore.getAllCollections(),
      offlineStore.getAllGames(),
    ]);
    const counts = new Map<string, number>();
    for (const g of games) {
      if (g.collection_id) counts.set(g.collection_id, (counts.get(g.collection_id) || 0) + 1);
    }
    return cols.map((c) => ({ ...c, game_count: counts.get(c.id) || 0 })) as T;
  }
  if (pathname === "/api/collections" && method === "POST") {
    const col: Collection = {
      id: makeId("col"),
      user_id: "local-player",
      parent_id: body.parent_id || null,
      name: String(body.name || "New Collection").trim(),
      description: body.description || null,
      color: body.color || "#3B74A6",
      created_at: new Date().toISOString(),
      game_count: 0,
    };
    await offlineStore.putCollection(col);
    return col as T;
  }
  if (pathname.startsWith("/api/collections/") && method === "DELETE") {
    const colId = pathname.split("/")[3];
    await offlineStore.deleteCollection(colId);
    const games = await offlineStore.getAllGames();
    for (const g of games) {
      if (g.collection_id === colId) {
        await offlineStore.putGame({ ...g, collection_id: null });
      }
    }
    return undefined as T;
  }

  // --- GAMES ---
  if (pathname === "/api/games" && method === "GET") {
    const games = await offlineStore.getAllGames();
    const colId = params.get("collection_id");
    const search = (params.get("q") || params.get("search") || "").trim().toLowerCase();
    const sortBy = params.get("sort_by") || "date_played";
    const sortDir = params.get("sort_dir") === "asc" ? 1 : -1;
    const colorF = params.get("color");
    const resultF = params.get("result");
    const tcF = params.get("time_class");
    const revOnly = params.get("reviewed_only") === "true";
    const sourceF = params.get("source")?.toLowerCase();
    const ecoF = params.get("eco")?.toLowerCase();
    const tagF = params.get("tag")?.toLowerCase();
    const limit = Number(params.get("limit") || 10000);

    const filtered = games
      .filter((g) => {
        if (colId && g.collection_id !== colId) return false;
        if (colorF && g.user_color !== colorF) return false;
        if (resultF && g.result !== resultF) return false;
        if (tcF && g.time_class !== tcF) return false;
        if (sourceF && sourceF !== "all") {
          if (sourceF === "bot") {
            const isBot =
              ["bot", "vs_engine", "engine_vs_engine", "opening_bot"].includes(g.source) ||
              (g.tags || []).some((t) => t.toLowerCase() === "bot");
            if (!isBot) return false;
          } else if (g.source !== sourceF) {
            return false;
          }
        }
        if (revOnly && !g.is_reviewed) return false;
        if (ecoF && !(g.eco || "").toLowerCase().includes(ecoF)) return false;
        if (tagF && !(g.tags || []).some((t) => t.toLowerCase() === tagF)) return false;
        if (search) {
          const hay = `${g.white_player} ${g.black_player} ${g.opening_name || ""} ${g.event} ${g.eco || ""}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const av = String((a as any)[sortBy] || a.created_at || "");
        const bv = String((b as any)[sortBy] || b.created_at || "");
        return av.localeCompare(bv) * sortDir;
      })
      .slice(0, limit);
    return filtered.map(toSummary) as T;
  }

  if (pathname === "/api/games/analytics-bulk" && method === "POST") {
    const ids = new Set<string>(body.game_ids || []);
    const inc = Boolean(body.include_in_analytics);
    const games = await offlineStore.getAllGames();
    for (const g of games) {
      if (ids.has(g.id)) {
        await offlineStore.putGame({ ...g, include_in_analytics: inc });
      }
    }
    return { updated: ids.size } as T;
  }

  if (pathname === "/api/games/import/pgn-paste" && method === "POST") {
    const chunks = splitPgnGames(String(body.pgn || ""));
    if (!chunks.length) throw new Error("No valid PGN games found.");
    return (await importParsedGamesLocally(chunks, {
      source: body.source || "pgn_paste",
      collectionId: (body.collection_id && String(body.collection_id).trim()) || null,
      userColor: body.user_color || null,
      tags: body.tags || [],
      skipDuplicates: body.skip_duplicates,
      includeInAnalytics: body.include_in_analytics,
    })) as T;
  }

  if (pathname === "/api/games/import/fen" && method === "POST") {
    const fen = String(body.fen || "").trim();
    const chess = new Chess(fen);
    const stored: StoredOfflineGame = {
      id: makeId("gm"),
      collection_id: (body.collection_id && String(body.collection_id).trim()) || null,
      source: body.source || "fen_import",
      white_player: body.white_player || "White",
      black_player: body.black_player || "Black",
      white_elo: null,
      black_elo: null,
      result: "*",
      event: body.event || "FEN Import",
      site: "Offline",
      date_played: new Date().toISOString().slice(0, 10).replace(/-/g, "."),
      time_control: "-",
      time_class: "unknown",
      eco: null,
      opening_name: body.event || "Custom Position",
      user_color: chess.turn() === "w" ? "white" : "black",
      ply_count: 0,
      is_reviewed: false,
      white_accuracy: null,
      black_accuracy: null,
      white_acpl: null,
      black_acpl: null,
      tags: body.tags || [],
      is_public: false,
      include_in_analytics: false,
      share_slug: null,
      created_at: new Date().toISOString(),
      initial_fen: chess.fen(),
      pgn: `[Event "${body.event || "Custom Position"}"]\n[FEN "${chess.fen()}"]\n[SetUp "1"]\n\n*`,
      moves_json: [],
      headers_json: { Event: body.event || "Custom Position", FEN: chess.fen() },
      notes: null,
      dedup_hash: hashString(chess.fen() + Date.now()),
      epds: [fenToEpd(chess.fen())],
    };
    await offlineStore.putGame(stored);
    return { imported_count: 1, duplicates_skipped: 0, games: [toSummary(stored)] } as T;
  }

  const gameMatch = pathname.match(/^\/api\/games\/([^/]+)$/);
  if (gameMatch) {
    const gid = gameMatch[1];
    if (method === "GET") {
      const g = await offlineStore.getGame(gid);
      if (!g) throw new Error("Game not found");
      return g as T;
    }
    if (method === "PATCH") {
      const g = await offlineStore.getGame(gid);
      if (!g) throw new Error("Game not found");
      const patch = { ...body };
      if ("collection_id" in patch) {
        patch.collection_id = patch.collection_id && String(patch.collection_id).trim() ? String(patch.collection_id).trim() : null;
      }
      const updated = { ...g, ...patch };
      await offlineStore.putGame(updated);
      return toSummary(updated) as T;
    }
    if (method === "DELETE") {
      await offlineStore.deleteGame(gid);
      await offlineStore.deleteReview(gid);
      return undefined as T;
    }
  }

  // --- REVIEWS ---
  const reviewMatch = pathname.match(/^\/api\/reviews\/([^/]+)$/);
  if (reviewMatch) {
    const gid = reviewMatch[1];
    if (method === "GET") {
      const rv = await offlineStore.getReview(gid);
      return (rv ? { exists: true, review: rv } : { exists: false, review: null }) as T;
    }
    if (method === "POST") {
      const g = await offlineStore.getGame(gid);
      if (!g) throw new Error("Game not found");
      const openings = await getOpeningsBundle();
      const { summary, moves_analysis } = analyzeGameReviewLocal(
        g.moves_json,
        body.evaluations || [],
        openings.eco_by_epd,
        {
          engineName: body.engine_name,
          depth: body.depth,
          whiteElo: g.white_elo,
          blackElo: g.black_elo,
          result: g.result,
        }
      );
      const rv: StoredOfflineReview = {
        id: makeId("rev"),
        game_id: g.id,
        engine_name: body.engine_name || "Stockfish 19 WASM",
        depth: body.depth || 14,
        summary,
        moves_analysis,
        updated_at: new Date().toISOString(),
      };
      await offlineStore.putReview(rv);
      await offlineStore.putGame({
        ...g,
        is_reviewed: true,
        white_accuracy: summary.white_accuracy,
        black_accuracy: summary.black_accuracy,
        white_acpl: summary.white_acpl,
        black_acpl: summary.black_acpl,
        eco: g.eco || summary.eco,
        opening_name: g.opening_name || summary.opening_name,
      });

      let puzzlesCreated = 0;
      if (body.generate_puzzles) {
        const existingPuzzles = await offlineStore.getAllUserPuzzles();
        const seenPlies = new Set(
          existingPuzzles.filter((p) => p.game_id === g.id).map((p) => p.ply)
        );
        for (const m of moves_analysis) {
          if (g.user_color && m.color !== g.user_color) continue;
          if (!["blunder", "mistake", "missed_win"].includes(m.classification)) continue;
          if (!m.best_move_uci || !m.best_move_san || m.win_loss < 10) continue;
          if (seenPlies.has(m.ply)) continue;
          seenPlies.add(m.ply);
          const puz: TrainingPuzzle = {
            id: makeId("puz"),
            game_id: g.id,
            ply: m.ply,
            fen: m.fen_before,
            side_to_move: m.color,
            played_move_san: m.san,
            best_move_uci: m.best_move_uci,
            best_move_san: m.best_move_san,
            pv_uci: (m.pv_uci || []).slice(0, 6),
            eval_before_cp: m.eval_before_cp,
            eval_after_played_cp: m.eval_after_cp,
            cp_loss: m.cp_loss,
            theme: m.classification === "missed_win" ? "missed_win" : `${m.phase}_${m.classification}`,
            difficulty: m.cp_loss >= 350 ? 1 : m.cp_loss >= 200 ? 2 : 3,
            source_type: m.classification.startsWith("missed") ? "missed_opportunity" : "personal_mistake",
            repetitions: 0,
            interval_days: 0,
            ease_factor: 2.5,
            next_review_at: new Date().toISOString(),
            attempts: 0,
            solved_count: 0,
            last_result: null,
          };
          await offlineStore.putUserPuzzle(puz);
          puzzlesCreated++;
        }
      }
      return { review: rv, puzzles_created: puzzlesCreated } as T;
    }
  }

  // --- VARIATIONS ---
  const varMatch = pathname.match(/^\/api\/variations\/([^/]+)(?:\/([^/]+))?$/);
  if (varMatch) {
    const gid = varMatch[1];
    const vid = varMatch[2];
    const allVars = await offlineStore.getAllVariations();
    if (method === "GET") {
      return allVars
        .filter((v) => v.game_id === gid)
        .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || "")) as T;
    }
    if (method === "POST") {
      const now = new Date().toISOString();
      const v: SavedVariation = {
        id: makeId("var"),
        game_id: gid,
        name: String(body.name || "Analysis Line").trim(),
        tree_json: body.tree_json,
        notes: body.notes || null,
        created_at: now,
        updated_at: now,
      };
      await offlineStore.putVariation(v);
      return v as T;
    }
    if (method === "PUT" && vid) {
      const existing = allVars.find((v) => v.id === vid && v.game_id === gid);
      const now = new Date().toISOString();
      const v: SavedVariation = {
        id: vid,
        game_id: gid,
        name: String(body.name || existing?.name || "Analysis Line").trim(),
        tree_json: body.tree_json,
        notes: body.notes ?? existing?.notes ?? null,
        created_at: existing?.created_at || now,
        updated_at: now,
      };
      await offlineStore.putVariation(v);
      return v as T;
    }
    if (method === "DELETE" && vid) {
      await offlineStore.deleteVariation(vid);
      return undefined as T;
    }
  }

  // --- ANALYTICS ---
  if (pathname === "/api/analytics/player") {
    return (await buildOfflineAnalytics(params)) as T;
  }
  if (pathname === "/api/analytics/unreviewed-games") {
    const limit = Number(params.get("limit") || 50);
    const games = await offlineStore.getAllGames();
    return games
      .filter((g) => !g.is_reviewed && g.ply_count > 0)
      .slice(0, limit)
      .map((g) => ({
        id: g.id,
        white_player: g.white_player,
        black_player: g.black_player,
        ply_count: g.ply_count,
      })) as T;
  }

  // --- TRAINING ---
  if (pathname === "/api/training/puzzles" && method === "GET") {
    const all = await offlineStore.getAllUserPuzzles();
    const theme = params.get("theme");
    const src = params.get("source_type");
    const dueOnly = params.get("due_only") === "true";
    const now = Date.now();
    return all.filter((p) => {
      if (theme && theme !== "all" && p.theme !== theme) return false;
      if (src && src !== "all" && p.source_type !== src) return false;
      if (dueOnly && new Date(p.next_review_at).getTime() > now) return false;
      return true;
    }) as T;
  }

  const userPuzAttempt = pathname.match(/^\/api\/training\/puzzles\/([^/]+)\/attempt$/);
  if (userPuzAttempt && method === "POST") {
    const puz = await offlineStore.getUserPuzzle(userPuzAttempt[1]);
    if (!puz) throw new Error("Puzzle not found");
    const board = new Chess(puz.fen);
    const uci = String(body.move_uci || "").trim();
    const mv = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    const solved = uci === puz.best_move_uci || board.isCheckmate();
    const nextAttempts = puz.attempts + 1;
    const nextSolved = puz.solved_count + (solved ? 1 : 0);
    const updated: TrainingPuzzle = {
      ...puz,
      attempts: nextAttempts,
      solved_count: nextSolved,
      last_result: solved ? "solved" : "failed",
      repetitions: solved ? puz.repetitions + 1 : 0,
      interval_days: solved ? Math.max(1, puz.repetitions === 0 ? 1 : puz.repetitions === 1 ? 6 : Math.round(puz.interval_days * puz.ease_factor)) : 1,
      next_review_at: new Date(Date.now() + (solved ? 86400000 : 14400000)).toISOString(),
    };
    await offlineStore.putUserPuzzle(updated);
    return {
      solved,
      attempted_uci: uci,
      attempted_san: mv?.san || uci,
      best_move_uci: puz.best_move_uci,
      best_move_san: puz.best_move_san,
      played_in_game_san: puz.played_move_san,
      puzzle: updated,
    } as T;
  }

  if (pathname === "/api/training/stats") {
    const puzzles = await offlineStore.getAllUserPuzzles();
    const now = Date.now();
    let due = 0;
    let totalAttempts = 0;
    let totalSolved = 0;
    const byTheme = new Map<string, { theme: string; count: number; attempts: number; solved: number }>();
    for (const p of puzzles) {
      if (new Date(p.next_review_at).getTime() <= now) due++;
      totalAttempts += p.attempts;
      totalSolved += p.solved_count;
      const tb = byTheme.get(p.theme) || { theme: p.theme, count: 0, attempts: 0, solved: 0 };
      tb.count++;
      tb.attempts += p.attempts;
      tb.solved += p.solved_count;
      byTheme.set(p.theme, tb);
    }
    return {
      total_puzzles: puzzles.length,
      due_now: due,
      total_attempts: totalAttempts,
      total_solved: totalSolved,
      solve_rate: totalAttempts ? Math.round((1000 * totalSolved) / totalAttempts) / 10 : 0,
      by_theme: Array.from(byTheme.values()).sort((a, b) => b.count - a.count),
    } as T;
  }

  if (pathname.startsWith("/api/training/")) {
    const tb = await getTrainingBundle();

    if (pathname === "/api/training/puzzles-meta") return tb.puzzles_meta as T;
    if (pathname === "/api/training/patterns") return tb.patterns as T;
    if (pathname === "/api/training/curated-games") return tb.curated_games as T;

    if (pathname === "/api/training/drills") {
      const cat = params.get("category");
      return (cat && cat !== "all" ? tb.drills.filter((d) => d.category === cat) : tb.drills) as T;
    }

    if (pathname === "/api/training/daily") {
      const todayKey = getLocalDateKey();
      const catalog = tb.general_puzzles || [];
      const pick = pickDailyPuzzleForDate(catalog, todayKey) || tb.daily_puzzle;
      const dailyKey = `daily-${todayKey}`;
      const prog =
        (await offlineStore.getPuzzleProgress(dailyKey)) ||
        (pick?.puzzle_key ? await offlineStore.getPuzzleProgress(pick.puzzle_key) : null);
      return {
        ...pick,
        date: todayKey,
        puzzle_key: dailyKey,
        user_solved: Boolean(prog && prog.solved_count > 0),
        user_attempts: prog?.attempts || 0,
        best_stars: prog?.best_stars || 0,
      } as T;
    }

    if (pathname === "/api/training/daily-history") {
      const allProg = await offlineStore.getAllPuzzleProgress();
      const byKey = new Map(allProg.map((p) => [p.puzzle_key, p]));
      const catalog = tb.general_puzzles || [];
      const start = new Date(2026, 11, 1); // December 1, 2026 (local)
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const endDate = today < start ? start : today;
      const out: any[] = [];
      for (let d = new Date(endDate.getTime()); d >= start; d.setDate(d.getDate() - 1)) {
        const dateStr = getLocalDateKey(d);
        const pick = pickDailyPuzzleForDate(catalog, dateStr);
        if (pick) {
          const key = `daily-${dateStr}`;
          const pr = byKey.get(key) || byKey.get(pick.puzzle_key);
          out.push({
            ...pick,
            date: dateStr,
            puzzle_key: key,
            user_solved: Boolean(pr && pr.solved_count > 0),
            user_attempts: pr?.attempts || 0,
            best_stars: pr?.best_stars || 0,
          });
        }
      }
      return out as T;
    }

    if (pathname === "/api/training/general-puzzles") {
      const items = filterGeneralPuzzlesLocal(tb.general_puzzles, params);
      const allProg = await offlineStore.getAllPuzzleProgress();
      const byKey = new Map(allProg.map((p) => [p.puzzle_key, p]));
      return items.map((it) => {
        const pr = byKey.get(it.puzzle_key);
        return {
          ...it,
          attempts: pr?.attempts || 0,
          solved_count: pr?.solved_count || 0,
          best_stars: pr?.best_stars || 0,
          last_result: pr?.last_result || null,
        };
      }) as T;
    }

    const genAttempt = pathname.match(/^\/api\/training\/general-puzzles\/([^/]+)\/attempt$/);
    if (genAttempt && method === "POST") {
      const key = decodeURIComponent(genAttempt[1]);
      const item = tb.general_puzzles.find((p) => p.puzzle_key === key);
      if (!item) throw new Error("Puzzle not found");
      const line: string[] = item.solution_line_uci?.length ? item.solution_line_uci : [item.best_move_uci];
      const stepIdx = Math.max(0, Math.min(Number(body.step_idx || 0), line.length - 1));
      const board = new Chess(item.fen);
      for (const prevUci of line.slice(0, stepIdx)) {
        try {
          board.move({ from: prevUci.slice(0, 2), to: prevUci.slice(2, 4), promotion: prevUci[4] });
        } catch {
          break;
        }
      }
      const uci = String(body.move_uci || "").trim();
      const mv = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (!mv) throw new Error("Illegal move for puzzle position");
      const expected = line[stepIdx];
      const stepCorrect = uci === expected || board.isCheckmate();
      const isFinal = stepIdx + 1 >= line.length || board.isCheckmate() || Boolean(body.completed_line);
      const solved = stepCorrect && isFinal;

      const cur: PuzzleProgressRecord = (await offlineStore.getPuzzleProgress(key)) || {
        puzzle_key: key,
        attempts: 0,
        solved_count: 0,
        last_result: null,
        repetitions: 0,
        interval_days: 0,
        ease_factor: 2.5,
        next_review_at: new Date().toISOString(),
      };
      if (solved || !stepCorrect) {
        cur.attempts += 1;
        cur.last_result = solved ? "solved" : "failed";
        if (solved) {
          cur.solved_count += 1;
          cur.repetitions += 1;
          const incomingStars = Number(body?.stars || 0);
          if (incomingStars >= 1 && incomingStars <= 3) {
            cur.best_stars = Math.max(cur.best_stars || 0, Math.round(incomingStars));
          }
          cur.interval_days = cur.repetitions === 1 ? 1 : cur.repetitions === 2 ? 6 : Math.round(cur.interval_days * cur.ease_factor);
          cur.next_review_at = new Date(Date.now() + Math.max(1, cur.interval_days) * 86400000).toISOString();
        } else {
          cur.repetitions = 0;
          cur.interval_days = 1;
          cur.next_review_at = new Date(Date.now() + 14400000).toISOString();
        }
        await offlineStore.putPuzzleProgress(cur);
      }
      return {
        solved,
        step_correct: stepCorrect,
        attempted_uci: uci,
        attempted_san: mv.san,
        best_move_uci: item.best_move_uci,
        best_move_san: item.best_move_san,
        explanation: item.explanation,
        attempts: cur.attempts,
        solved_count: cur.solved_count,
      } as T;
    }

    const curatedGtm = pathname.match(/^\/api\/training\/guess-the-move\/curated\/([^/]+)$/);
    if (curatedGtm) {
      const slug = decodeURIComponent(curatedGtm[1]);
      const side = (params.get("side") === "black" ? "black" : "white") as "white" | "black";
      const sess = tb.curated_sessions[slug]?.[side];
      if (!sess) throw new Error("Curated game not found");
      return sess as T;
    }

    const userGtm = pathname.match(/^\/api\/training\/guess-the-move\/([^/]+)$/);
    if (userGtm) {
      const gid = decodeURIComponent(userGtm[1]);
      const side = params.get("side") === "black" ? "black" : "white";
      const g = await offlineStore.getGame(gid);
      if (!g) throw new Error("Game not found");
      const rv = await offlineStore.getReview(gid);
      const byPly = new Map((rv?.moves_analysis || []).map((m) => [m.ply, m]));
      const prompts = g.moves_json
        .filter((m) => m.color === side)
        .map((m) => {
          const rev = byPly.get(m.ply);
          return {
            ply: m.ply,
            move_number: m.move_number,
            fen_before: m.fen_before,
            played_uci: m.uci,
            played_san: m.san,
            best_uci: rev?.best_move_uci || m.uci,
            best_san: rev?.best_move_san || m.san,
            classification: rev?.classification || null,
          };
        });
      return {
        game_id: g.id,
        white_player: g.white_player,
        black_player: g.black_player,
        side,
        initial_fen: g.initial_fen,
        moves: g.moves_json,
        prompts,
      } as T;
    }

    if (pathname === "/api/training/live-broadcasts") {
      try {
        const resp = await fetch("https://lichess.org/api/broadcast?nb=16", {
          headers: { Accept: "application/x-ndjson, application/json" },
        });
        if (resp.ok) {
          const text = await resp.text();
          const broadcasts = text
            .split("\n")
            .filter(Boolean)
            .map((line) => {
              try {
                const obj = JSON.parse(line);
                const tour = obj.tour || {};
                const rounds = obj.rounds || [];
                const active = rounds.find((r: any) => r.ongoing) || rounds[rounds.length - 1] || {};
                return {
                  id: tour.id || obj.id,
                  name: tour.name || obj.name || "Lichess Broadcast",
                  description: tour.description || "",
                  url: tour.url || "",
                  ongoing: Boolean(active.ongoing),
                  round_id: active.id || null,
                  round_name: active.name || "Latest Round",
                };
              } catch {
                return null;
              }
            })
            .filter(Boolean);
          return { source: "lichess", broadcasts } as T;
        }
      } catch {
        // offline fallback
      }
      return { source: "offline", broadcasts: [] } as T;
    }

    const roundMatch = pathname.match(/^\/api\/training\/live-broadcasts\/round\/([^/]+)$/);
    if (roundMatch) {
      try {
        const rid = encodeURIComponent(roundMatch[1]);
        const resp = await fetch(`https://lichess.org/api/broadcast/round/${rid}.pgn`);
        if (resp.ok) {
          const pgnText = await resp.text();
          const openings = await getOpeningsBundle();
          const chunks = splitPgnGames(pgnText).slice(0, 20);
          const games = chunks
            .map((c) => parseSinglePgn(c, openings.eco_by_epd))
            .filter(Boolean)
            .map((g, i) => ({
              id: `bc_${i}`,
              white_player: g!.white_player,
              black_player: g!.black_player,
              white_elo: g!.white_elo,
              black_elo: g!.black_elo,
              result: g!.result,
              pgn: g!.pgn,
            }));
          return { games } as T;
        }
      } catch {
        // ignore
      }
      return { games: [] } as T;
    }
  }

  // --- EXPLORER & TOOLS ---
  if (pathname.startsWith("/api/explorer/")) {
    const openings = await getOpeningsBundle();

    if (pathname === "/api/explorer/families") {
      const q = normalizeSearchText(params.get("q") || "");
      return (q
        ? openings.families.filter(
            (f) =>
              normalizeSearchText(f.name).includes(q) ||
              normalizeSearchText(f.slug).includes(q) ||
              normalizeSearchText(f.eco_min).includes(q) ||
              normalizeSearchText(f.eco_max).includes(q) ||
              normalizeSearchText(f.sample_moves).includes(q)
          )
        : openings.families) as T;
    }
    const treeMatch = pathname.match(/^\/api\/explorer\/families\/([^/]+)\/tree$/);
    if (treeMatch) {
      const tree = openings.trees[decodeURIComponent(treeMatch[1])];
      if (!tree) throw new Error("Opening family not found");
      return tree as T;
    }
    if (pathname === "/api/explorer/repertoire") return openings.repertoire as T;

    if (pathname === "/api/explorer/opening") {
      const fen = params.get("fen") || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
      const epd = fenToEpd(fen);
      const games = await offlineStore.getAllGames();
      const moveStats = new Map<string, any>();
      const matchedGames: any[] = [];
      let totalReached = 0;
      let whiteWins = 0;
      let draws = 0;
      let blackWins = 0;

      for (const g of games) {
        const idx = g.epds.indexOf(epd);
        if (idx === -1) continue;
        totalReached++;
        if (g.result === "1-0") whiteWins++;
        else if (g.result === "0-1") blackWins++;
        else if (g.result === "1/2-1/2") draws++;
        const nextSan = g.moves_json[idx]?.san || null;
        matchedGames.push({
          id: g.id,
          white_player: g.white_player,
          black_player: g.black_player,
          result: g.result,
          date_played: g.date_played,
          eco: g.eco,
          opening_name: g.opening_name,
          ply: idx,
          next_san: nextSan,
        });
        if (nextSan) {
          const b = moveStats.get(nextSan) || {
            san: nextSan,
            games: 0,
            white_wins: 0,
            draws: 0,
            black_wins: 0,
            is_book: false,
          };
          b.games++;
          if (g.result === "1-0") b.white_wins++;
          else if (g.result === "0-1") b.black_wins++;
          else if (g.result === "1/2-1/2") b.draws++;
          moveStats.set(nextSan, b);
        }
      }
      const bookMoves = openings.book_continuations[epd] || [];
      for (const san of bookMoves) {
        const existing = moveStats.get(san);
        if (existing) existing.is_book = true;
        else {
          moveStats.set(san, { san, games: 0, white_wins: 0, draws: 0, black_wins: 0, is_book: true });
        }
      }
      const detected = openings.eco_by_epd[epd] || null;
      return {
        fen,
        epd,
        eco: detected?.eco || null,
        opening_name: detected?.name || null,
        detected_opening: detected,
        total_games: totalReached,
        white_wins: whiteWins,
        draws,
        black_wins: blackWins,
        stats: { total_games: totalReached, white_wins: whiteWins, draws, black_wins: blackWins },
        continuations: Array.from(moveStats.values()).sort((a, b) => b.games - a.games || (b.is_book ? 1 : 0) - (a.is_book ? 1 : 0)),
        matching_games: matchedGames.slice(0, 20),
        eco_catalog: [],
      } as T;
    }

    if (pathname === "/api/explorer/lichess") {
      const fen = params.get("fen") || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
      const source = params.get("source") || "masters";
      const moves = Number(params.get("moves") || 12);
      return (await fetchLichessExplorerWithFallback(fen, source, moves)) as T;
    }

    if (pathname === "/api/explorer/lichess/deep-line") {
      let curFen = params.get("fen") || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
      const source = params.get("source") || "masters";
      const stepsLimit = Math.min(16, Math.max(1, Number(params.get("steps") || 10)));
      const steps: any[] = [];
      let fallbackUsed = false;
      const board = new Chess(curFen);
      for (let i = 0; i < stepsLimit; i++) {
        const data = await fetchLichessExplorerWithFallback(curFen, source, 4);
        if (data.fallback_used) fallbackUsed = true;
        const top = data.moves?.[0];
        if (!top?.san) break;
        const fenBefore = board.fen();
        const mv = board.move(top.san);
        if (!mv) break;
        curFen = board.fen();
        const epd = fenToEpd(curFen);
        const ecoMeta = openings.eco_by_epd[epd];
        steps.push({
          san: mv.san,
          uci: `${mv.from}${mv.to}${mv.promotion || ""}`,
          fen_before: fenBefore,
          fen: curFen,
          epd,
          total: top.total || 0,
          white_pct: top.white_pct ?? 33.3,
          draw_pct: top.draw_pct ?? 33.4,
          black_pct: top.black_pct ?? 33.3,
          eco: ecoMeta?.eco || null,
          opening_name: ecoMeta?.name || null,
        });
      }
      return { source, fallback_used: fallbackUsed, steps, line: steps } as T;
    }

    if (pathname === "/api/explorer/positions/compare" && method === "POST") {
      const fa = extractPositionFactsLocal(body.fen_a);
      const fb = extractPositionFactsLocal(body.fen_b);
      return {
        position_a: fa,
        position_b: fb,
        delta: {
          material_cp_diff: fb.material.balance_cp_white_perspective - fa.material.balance_cp_white_perspective,
          center_control_diff:
            fb.center_control.white_attacks - fb.center_control.black_attacks -
            (fa.center_control.white_attacks - fa.center_control.black_attacks),
          legal_moves_diff: fb.legal_moves_count - fa.legal_moves_count,
          same_epd: fa.epd === fb.epd,
        },
      } as T;
    }

    if (pathname === "/api/explorer/positions/search") {
      const fen = params.get("fen") || "";
      const epd = fenToEpd(fen);
      const games = await offlineStore.getAllGames();
      const matches: any[] = [];
      for (const g of games) {
        const idx = g.epds.indexOf(epd);
        if (idx === -1) continue;
        matches.push({
          game_id: g.id,
          white_player: g.white_player,
          black_player: g.black_player,
          result: g.result,
          date_played: g.date_played,
          eco: g.eco,
          opening_name: g.opening_name,
          ply: idx,
          played_san: g.moves_json[idx - 1]?.san || null,
          next_san: g.moves_json[idx]?.san || null,
        });
      }
      return { epd, total_matches: matches.length, matches } as T;
    }

    const simMatch = pathname.match(/^\/api\/explorer\/games\/([^/]+)\/similar$/);
    if (simMatch) {
      const gid = simMatch[1];
      const all = await offlineStore.getAllGames();
      const target = all.find((g) => g.id === gid);
      if (!target) return [] as T;
      const targetSet = new Set(target.epds);
      const scored = all
        .filter((g) => g.id !== gid)
        .map((g) => {
          const gSet = new Set(g.epds);
          let inter = 0;
          for (const e of gSet) if (targetSet.has(e)) inter++;
          const union = targetSet.size + gSet.size - inter;
          const jaccard = union ? inter / union : 0;
          const bonus = target.eco && g.eco === target.eco ? 0.1 : 0;
          return {
            id: g.id,
            white_player: g.white_player,
            black_player: g.black_player,
            result: g.result,
            eco: g.eco,
            opening_name: g.opening_name,
            date_played: g.date_played,
            shared_positions: inter,
            similarity_score: Math.round(Math.min(1, jaccard + bonus) * 1000) / 1000,
          };
        })
        .filter((x) => x.shared_positions > 1)
        .sort((a, b) => b.similarity_score - a.similarity_score);
      return scored.slice(0, 10) as T;
    }

    if (pathname === "/api/explorer/validate-pgn-fen" && method === "POST") {
      const kind = body.kind || "fen";
      const text = String(body.text || "").trim();
      if (kind === "fen") {
        try {
          const b = new Chess(text);
          return {
            valid: true,
            kind: "fen",
            canonical: b.fen(),
            epd: fenToEpd(b.fen()),
            turn: b.turn() === "w" ? "white" : "black",
            legal_moves: b.moves().length,
            is_check: b.inCheck(),
            is_game_over: b.isGameOver(),
          } as T;
        } catch (err: any) {
          return { valid: false, kind: "fen", error: err?.message || "Invalid FEN" } as T;
        }
      }
      try {
        const b = new Chess();
        b.loadPgn(text);
        return {
          valid: true,
          kind: "pgn",
          canonical: b.pgn(),
          final_fen: b.fen(),
          ply_count: b.history().length,
          headers: b.getHeaders(),
          errors: [],
        } as T;
      } catch (err: any) {
        return { valid: false, kind: "pgn", error: err?.message || "Invalid PGN", errors: [String(err)] } as T;
      }
    }
  }

  // --- COACH ---
  if (pathname === "/api/coach/status") {
    const localConfigured = hasLocalGeminiApiKey();
    return {
      gemini_configured: localConfigured,
      model: localConfigured ? "gemini-2.0-flash" : "offline-coach",
      setup_hint: localConfigured
        ? null
        : "Add an optional Gemini API key in Settings → API Key to enable AI Q&A coaching.",
    } as T;
  }
  if (pathname === "/api/coach/facts" && method === "POST") {
    return extractPositionFactsLocal(body.fen) as T;
  }
  if (pathname === "/api/coach/ask" && method === "POST") {
    const facts = extractPositionFactsLocal(body.fen);
    const bal = facts.material.balance_cp_white_perspective;
    const matNote =
      bal === 0
        ? "Material is currently equal."
        : bal > 0
        ? `White is ahead by about ${(bal / 100).toFixed(1)} pawns.`
        : `Black is ahead by about ${(Math.abs(bal) / 100).toFixed(1)} pawns.`;
    let moveNote = "";
    if (body.selected_move?.san) {
      const exp = explainMoveLocally({
        fenBefore: body.selected_move.fen_before || body.fen,
        moveUci: body.selected_move.uci || "",
        moveSan: body.selected_move.san,
        bestMoveUci: body.selected_move.best_move_uci,
      });
      moveNote = `\n\n${exp.headline}: ${exp.explanation}`;
    }
    return {
      reply: `Offline Position Summary (${facts.turn} to move): ${matNote} ${facts.legal_moves_count} legal moves available (samples: ${facts.sample_legal_moves.slice(0, 5).join(", ")}).${moveNote}`,
      verified_facts: facts,
    } as T;
  }

  throw new Error(`Offline endpoint not supported: ${method} ${pathname}`);
}

export async function handleOfflineNdjsonImport(
  path: string,
  fetchInit: RequestInit,
  onEvent: (ev: any) => void
): Promise<void> {
  const pathname = path.split("?")[0];

  if (pathname === "/api/games/import/pgn-upload-stream") {
    const fd = fetchInit.body as FormData;
    const file = fd?.get("file") as File | null;
    if (!file) throw new Error("Choose a .pgn file first");
    const collectionId = ((fd.get("collection_id") as string) || "").trim() || null;
    const skipDuplicates = fd.get("skip_duplicates") !== "false";
    onEvent({ type: "status", message: "Reading PGN file locally (up to 10,000 games)..." });
    const text = await file.text();
    const chunks = splitPgnGames(text).slice(0, 10000);
    const res = await importParsedGamesLocally(chunks, {
      source: "pgn_upload",
      collectionId,
      skipDuplicates,
      maxNewGames: 10000,
      onProgress: (info) =>
        onEvent({
          type: "progress",
          processed: info.processed,
          imported: info.imported,
          skipped: info.skipped,
          target: chunks.length,
        }),
    });
    onEvent({ type: "done", ...res });
    return;
  }

  const body =
    typeof fetchInit.body === "string" && fetchInit.body ? JSON.parse(fetchInit.body) : {};

  if (pathname === "/api/games/import/chesscom-stream") {
    const username = String(body.username || "").trim().toLowerCase();
    if (!username) throw new Error("Enter a Chess.com username");
    const targetCount = Math.min(10000, Math.max(1, Number(body.max_games || 100)));
    const skipDup = body.skip_duplicates !== false;
    onEvent({ type: "status", message: `Fetching Chess.com archives for ${username}...` });
    const archResp = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`);
    if (!archResp.ok) throw new Error(`Chess.com lookup failed (${archResp.status})`);
    const archData = await archResp.json();
    let archives: string[] = (archData.archives || []).reverse();
    if (body.year && body.month) {
      const mm = String(body.month).padStart(2, "0");
      archives = archives.filter((u) => u.endsWith(`/${body.year}/${mm}`));
    } else if (body.months_back) {
      archives = archives.slice(0, Number(body.months_back));
    }

    const existing = await offlineStore.getAllGames();
    const existingHashes = new Set(existing.map((g) => g.dedup_hash));
    const openings = await getOpeningsBundle();
    const tu = username;
    let totalImported = 0;
    let totalSkipped = 0;
    let totalProcessed = 0;
    const sampleGames: GameSummary[] = [];
    const batch: StoredOfflineGame[] = [];

    for (let aIdx = 0; aIdx < archives.length; aIdx++) {
      if (totalImported >= targetCount) break;
      const url = archives[aIdx];
      onEvent({
        type: "status",
        message:
          aIdx === 0
            ? `Scanning Chess.com games for ${username}…`
            : `Scanning older archive (${aIdx + 1}/${archives.length})…`,
        target: targetCount,
      });
      const mResp = await fetch(url);
      if (!mResp.ok) continue;
      const mData = await mResp.json();
      const gamesArr = (mData.games || []).reverse();

      for (const item of gamesArr) {
        if (totalImported >= targetCount) break;
        totalProcessed++;
        // Skip non-standard chess variants or missing PGN
        if (!item.pgn || (item.rules && item.rules !== "chess")) {
          totalSkipped++;
          continue;
        }
        // Strict unique game URL/UUID key so continuous rematches vs same opponent never collide
        const extRef = String(item.url || item.uuid || "").trim().toLowerCase();
        const extHash = extRef ? hashString(`ref|${extRef}`) : "";
        if (skipDup && extHash && existingHashes.has(extHash)) {
          totalSkipped++;
          continue;
        }
        const parsed = parseSinglePgn(item.pgn, openings.eco_by_epd);
        if (!parsed) {
          totalSkipped++;
          continue;
        }
        const finalHash = extHash || parsed.dedup_hash;
        if (skipDup && existingHashes.has(finalHash)) {
          totalSkipped++;
          continue;
        }
        existingHashes.add(finalHash);
        let inferredColor: "white" | "black" | null = null;
        if (parsed.white_player.toLowerCase() === tu) inferredColor = "white";
        else if (parsed.black_player.toLowerCase() === tu) inferredColor = "black";

        const stored: StoredOfflineGame = {
          ...parsed,
          dedup_hash: finalHash,
          time_class: item.time_class || parsed.time_class,
          id: makeId("gm"),
          source: "chesscom",
          collection_id: (body.collection_id && String(body.collection_id).trim()) || null,
          user_color: inferredColor,
          tags: [],
          is_reviewed: false,
          is_public: false,
          include_in_analytics: true,
          created_at: new Date().toISOString(),
        };
        batch.push(stored);
        totalImported++;
        if (sampleGames.length < 25) sampleGames.push(toSummary(stored));

        if (batch.length >= 60) {
          await offlineStore.putGamesBatch(batch.splice(0, batch.length));
          onEvent({
            type: "progress",
            processed: totalProcessed,
            imported: totalImported,
            skipped: totalSkipped,
            target: targetCount,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (batch.length > 0) {
        await offlineStore.putGamesBatch(batch.splice(0, batch.length));
      }
      onEvent({
        type: "progress",
        processed: totalProcessed,
        imported: totalImported,
        skipped: totalSkipped,
        target: targetCount,
      });
    }

    const user = getDefaultOfflineUser();
    user.chesscom_username = username;
    saveOfflineUser(user);
    setSavedChesscomUsername(username);
    onEvent({
      type: "done",
      imported_count: totalImported,
      duplicates_skipped: totalSkipped,
      games: sampleGames,
    });
    return;
  }

  if (pathname === "/api/games/import/lichess-stream") {
    const username = String(body.username || "").trim();
    if (!username) throw new Error("Enter a Lichess username");
    const targetCount = Math.min(10000, Math.max(1, Number(body.max_games || 100)));
    const skipDup = body.skip_duplicates !== false;

    const existing = await offlineStore.getAllGames();
    const existingHashes = new Set(existing.map((g) => g.dedup_hash));
    const openings = await getOpeningsBundle();
    const tu = username.toLowerCase();

    let totalImported = 0;
    let totalSkipped = 0;
    let totalProcessed = 0;
    let untilMs: number | null = null;
    const sampleGames: GameSummary[] = [];
    const batch: StoredOfflineGame[] = [];
    const maxPages = 15;

    for (let page = 0; page < maxPages; page++) {
      if (totalImported >= targetCount) break;
      const remaining = targetCount - totalImported;
      const fetchMax = Math.min(10000, Math.max(remaining, 100));
      onEvent({
        type: "status",
        message:
          page === 0
            ? `Downloading Lichess games for ${username}…`
            : `Scanning older Lichess games (page ${page + 1})…`,
        target: targetCount,
      });

      const qs = new URLSearchParams({
        max: String(fetchMax),
        pgnInJson: "true",
        opening: "true",
        clocks: "false",
      });
      if (untilMs !== null) qs.set("until", String(untilMs));
      if (body.perf_type) qs.set("perfType", body.perf_type);
      if (body.rated !== null && body.rated !== undefined) qs.set("rated", String(body.rated));
      if (body.color) qs.set("color", body.color);

      const resp = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(username)}?${qs.toString()}`, {
        headers: { Accept: "application/x-ndjson" },
      });
      if (!resp.ok) throw new Error(`Lichess lookup failed (${resp.status})`);
      const text = await resp.text();
      const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) break;

      let oldestTs: number | null = null;
      for (const line of lines) {
        if (totalImported >= targetCount) break;
        let item: any = null;
        try {
          item = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof item.createdAt === "number" && (oldestTs === null || item.createdAt < oldestTs)) {
          oldestTs = item.createdAt;
        }
        totalProcessed++;
        if (!item.pgn || (item.variant && item.variant !== "standard")) {
          totalSkipped++;
          continue;
        }
        const extRef = item.id ? `https://lichess.org/${item.id}`.toLowerCase() : "";
        const extHash = extRef ? hashString(`ref|${extRef}`) : "";
        if (skipDup && extHash && existingHashes.has(extHash)) {
          totalSkipped++;
          continue;
        }
        const parsed = parseSinglePgn(item.pgn, openings.eco_by_epd);
        if (!parsed) {
          totalSkipped++;
          continue;
        }
        const finalHash = extHash || parsed.dedup_hash;
        if (skipDup && existingHashes.has(finalHash)) {
          totalSkipped++;
          continue;
        }
        existingHashes.add(finalHash);
        let inferredColor: "white" | "black" | null = null;
        if (parsed.white_player.toLowerCase() === tu) inferredColor = "white";
        else if (parsed.black_player.toLowerCase() === tu) inferredColor = "black";

        const stored: StoredOfflineGame = {
          ...parsed,
          dedup_hash: finalHash,
          time_class: item.speed || parsed.time_class,
          id: makeId("gm"),
          source: "lichess",
          collection_id: (body.collection_id && String(body.collection_id).trim()) || null,
          user_color: inferredColor,
          tags: [],
          is_reviewed: false,
          is_public: false,
          include_in_analytics: true,
          created_at: new Date().toISOString(),
        };
        batch.push(stored);
        totalImported++;
        if (sampleGames.length < 25) sampleGames.push(toSummary(stored));

        if (batch.length >= 60) {
          await offlineStore.putGamesBatch(batch.splice(0, batch.length));
          onEvent({
            type: "progress",
            processed: totalProcessed,
            imported: totalImported,
            skipped: totalSkipped,
            target: targetCount,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (batch.length > 0) {
        await offlineStore.putGamesBatch(batch.splice(0, batch.length));
      }
      onEvent({
        type: "progress",
        processed: totalProcessed,
        imported: totalImported,
        skipped: totalSkipped,
        target: targetCount,
      });

      if (oldestTs === null || lines.length < fetchMax) break;
      untilMs = oldestTs - 1;
    }

    const user = getDefaultOfflineUser();
    user.lichess_username = username;
    saveOfflineUser(user);
    setSavedLichessUsername(username);
    onEvent({
      type: "done",
      imported_count: totalImported,
      duplicates_skipped: totalSkipped,
      games: sampleGames,
    });
    return;
  }

  throw new Error(`Unsupported offline stream import: ${pathname}`);
}

export async function handleOfflineDownload(path: string, filename: string): Promise<void> {
  const [pathname, rawQuery = ""] = path.split("?");
  const params = new URLSearchParams(rawQuery);
  let content = "";
  const pgnMatch = pathname.match(/^\/api\/games\/([^/]+)\/export\/pgn$/);
  const reportMatch = pathname.match(/^\/api\/reviews\/([^/]+)\/report(?:\.md)?$/);
  if (pgnMatch) {
    const g = await offlineStore.getGame(pgnMatch[1]);
    if (!g) throw new Error("Game not found");
    content = g.pgn;
  } else if (reportMatch) {
    const g = await offlineStore.getGame(reportMatch[1]);
    if (!g) throw new Error("Game not found");
    const rv = await offlineStore.getReview(reportMatch[1]);
    const fmt = params.get("format") || "markdown";
    content = fmt === "json" ? JSON.stringify({ game: g, review: rv }, null, 2) : buildMarkdownReportLocal(g, rv as any);
  } else {
    throw new Error("Offline export unavailable for this endpoint");
  }
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
