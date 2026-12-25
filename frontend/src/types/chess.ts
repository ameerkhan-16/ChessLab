export type MoveClassification =
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "tricky"
  | "book"
  | "inaccuracy"
  | "mistake"
  | "blunder"
  | "missed_win"
  | "missed_opportunity";

export type AppThemeId =
  | "midnight"
  | "emerald-club"
  | "royal-indigo"
  | "ocean-steel"
  | "daylight"
  | "warm-parchment";

export type EngineId =
  | "stockfish-19-lite"
  | "stockfish-19-mt"
  | "fairy-stockfish"
  | "stockfish-19-asm";

export type EngineProfile = "balanced" | "aggressive" | "solid" | "max_strength";

export interface UserPreferences {
  theme: "dark" | "light";
  app_theme?: AppThemeId;
  board_theme: string;
  piece_theme: string;
  coach_level: "beginner" | "intermediate" | "advanced";
  engine_id?: EngineId;
  engine_profile?: EngineProfile;
  engine_depth: number;
  engine_multipv: number;
  engine_threads: number;
}

export interface User {
  id: string;
  email?: string | null;
  phone?: string | null;
  username: string;
  is_verified?: boolean;
  chesscom_username?: string | null;
  lichess_username?: string | null;
  preferences: UserPreferences;
  created_at: string;
}

export interface Collection {
  id: string;
  user_id: string;
  parent_id?: string | null;
  name: string;
  description?: string | null;
  color: string;
  created_at: string;
  game_count: number;
}

export interface MoveRecord {
  ply: number;
  move_number: number;
  color: "white" | "black";
  san: string;
  uci: string;
  fen_before: string;
  fen_after: string;
  epd_before: string;
  epd_after: string;
  clock?: string | null;
  comment?: string;
  nags?: number[];
}

export interface GameSummary {
  id: string;
  collection_id?: string | null;
  source: string;
  white_player: string;
  black_player: string;
  white_elo?: number | null;
  black_elo?: number | null;
  result: string;
  event: string;
  site: string;
  date_played: string;
  time_control: string;
  time_class: string;
  eco?: string | null;
  opening_name?: string | null;
  user_color?: "white" | "black" | null;
  ply_count: number;
  is_reviewed: boolean;
  white_accuracy?: number | null;
  black_accuracy?: number | null;
  tags: string[];
  is_public: boolean;
  include_in_analytics?: boolean;
  share_slug?: string | null;
  created_at: string;
}

export interface GameDetail extends GameSummary {
  initial_fen: string;
  pgn: string;
  moves_json: MoveRecord[];
  headers_json: Record<string, string>;
  white_acpl?: number | null;
  black_acpl?: number | null;
  notes?: string | null;
}

export interface EngineLine {
  multipv: number;
  depth: number;
  eval_cp: number | null;
  mate: number | null;
  pv_uci: string[];
  nps?: number;
  nodes?: number;
  whiteWinPct?: number | null;   // Win percentage for White from WDL
  drawPct?: number | null;      // Draw percentage from WDL
}

export interface EngineEvalResult {
  fen: string;
  depth: number;
  eval_cp: number | null;
  mate: number | null;
  best_move_uci: string | null;
  pv_uci: string[];
  multipv: EngineLine[];
  whiteWinPct?: number | null;   // Win percentage for White from WDL
  drawPct?: number | null;      // Draw percentage from WDL
}

export interface MoveAnalysis {
  ply: number;
  move_number: number;
  color: "white" | "black";
  san: string;
  uci: string;
  fen_before: string;
  fen_after: string;
  phase: "opening" | "middlegame" | "endgame";
  classification: MoveClassification;
  accuracy: number;
  cp_loss: number;
  win_loss: number;
  win_prob_before: number;
  win_prob_after: number;
  eval_before_cp: number;
  eval_after_cp: number;
  mate_before?: number | null;
  mate_after?: number | null;
  best_move_uci?: string | null;
  best_move_san?: string | null;
  pv_uci: string[];
  multipv: Array<{ eval_cp?: number | null; mate?: number | null; pv_uci?: string[] }>;
}

export interface GameReviewSummary {
  engine_name: string;
  depth: number;
  eco?: string | null;
  opening_name?: string | null;
  book_depth: number;
  white_accuracy: number;
  black_accuracy: number;
  white_acpl: number;
  black_acpl: number;
  white_estimated_rating?: number | null;
  black_estimated_rating?: number | null;
  white_rating_estimated?: boolean;
  black_rating_estimated?: boolean;
  classifications: {
    white: Record<MoveClassification, number>;
    black: Record<MoveClassification, number>;
  };
  phase_breakdown: {
    white: Record<"opening" | "middlegame" | "endgame", { accuracy: number; moves: number }>;
    black: Record<"opening" | "middlegame" | "endgame", { accuracy: number; moves: number }>;
  };
  critical_moments: Array<{
    ply: number;
    move_number: number;
    color: "white" | "black";
    san: string;
    classification: MoveClassification;
    win_loss: number;
    cp_loss: number;
    best_move_san?: string | null;
  }>;
  strongest_moves: { white: MoveAnalysis[]; black: MoveAnalysis[] };
  weakest_moves: { white: MoveAnalysis[]; black: MoveAnalysis[] };
  eval_series: Array<{
    ply: number;
    label: string;
    eval_cp: number | null;
    raw_cp: number | null;
    mate?: number | null;
    win_prob_white: number;
    classification?: MoveClassification;
  }>;
  algorithm_notes?: string;
  review_speed_preset?: ReviewSpeedPreset;
  review_stats?: {
    totalMs: number;
    quickSearched: number;
    deepSearched: number;
    cacheHits: number;
    skipped: number;
    workerCount: number;
    msPerPos: number;
  };
  is_refining?: boolean;
}

export interface GameReview {
  id: string;
  game_id: string;
  engine_name: string;
  depth: number;
  summary: GameReviewSummary;
  moves_analysis: MoveAnalysis[];
  updated_at?: string;
}

export interface VariationNode {
  id: string;
  ply: number;
  move_number: number;
  color: "white" | "black";
  san: string;
  uci: string;
  fen: string;
  comment?: string;
  nag?: string;
  eval_cp?: number | null;
  mate?: number | null;
  source?: "mainline" | "custom" | "engine";
  children: VariationNode[];
}

export interface SavedVariation {
  id: string;
  game_id: string;
  name: string;
  tree_json: VariationNode;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CoachMessage {
  role: "user" | "assistant";
  content: string;
  verified_facts?: Record<string, any>;
  created_at?: string;
}

export interface TrainingPuzzle {
  id: string;
  game_id?: string | null;
  ply?: number | null;
  fen: string;
  side_to_move: "white" | "black";
  played_move_san?: string | null;
  best_move_uci: string;
  best_move_san: string;
  pv_uci: string[];
  eval_before_cp?: number | null;
  eval_after_played_cp?: number | null;
  cp_loss: number;
  theme: string;
  difficulty: number;
  source_type: string;
  repetitions: number;
  interval_days: number;
  ease_factor: number;
  next_review_at: string;
  attempts: number;
  solved_count: number;
  last_result?: string | null;
}

export type ReviewSpeedPreset = "fast" | "balanced" | "deep";

export interface EngineSettings {
  engineId: EngineId;
  profile: EngineProfile;
  depth: number;
  highDepthUnlocked: boolean;
  movetimeMs: number;
  multiPv: number;
  useMultiThread: boolean;
  autoAnalyze: boolean;
  reviewSpeedPreset?: ReviewSpeedPreset;
  reviewMovetimeMs?: number;
}

export interface OfflineCoachExplanation {
  headline: string;
  explanation: string;
  tags: string[];
  opening_name?: string | null;
  best_move_san?: string | null;
}
