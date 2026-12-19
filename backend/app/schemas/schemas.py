from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, EmailStr, Field


# --- Auth & User ---
class UserRegister(BaseModel):
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(default=None, max_length=32)
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=6, max_length=128)
    confirm_password: Optional[str] = Field(default=None, max_length=128)


class UserLogin(BaseModel):
    email_or_username: str
    password: str


class VerifyAccountRequest(BaseModel):
    contact_or_username: str
    code: str = Field(min_length=4, max_length=12)


class ResendVerificationRequest(BaseModel):
    contact_or_username: str


class ForgotPasswordRequest(BaseModel):
    contact_or_username: str


class VerifyResetCodeRequest(BaseModel):
    contact_or_username: str
    code: str = Field(min_length=4, max_length=12)


class ResetPasswordRequest(BaseModel):
    contact_or_username: str
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=6, max_length=128)
    confirm_password: str = Field(min_length=6, max_length=128)


class UserPreferencesUpdate(BaseModel):
    chesscom_username: Optional[str] = None
    lichess_username: Optional[str] = None
    preferences: Optional[Dict[str, Any]] = None


class UserResponse(BaseModel):
    id: str
    email: Optional[str] = None
    phone: Optional[str] = None
    username: str
    is_verified: bool = True
    chesscom_username: Optional[str] = None
    lichess_username: Optional[str] = None
    preferences: Dict[str, Any]
    created_at: datetime

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse
    verification_required: bool = False
    delivery_mode: Optional[str] = None
    dev_verification_code: Optional[str] = None


# --- Collections ---
class CollectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = None
    color: str = "#10b981"
    parent_id: Optional[str] = None


class CollectionUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    description: Optional[str] = None
    color: Optional[str] = None
    parent_id: Optional[str] = None


class CollectionResponse(BaseModel):
    id: str
    user_id: str
    parent_id: Optional[str] = None
    name: str
    description: Optional[str] = None
    color: str
    created_at: datetime
    game_count: int = 0

    model_config = {"from_attributes": True}


# --- Games & Importing ---
class PgnPasteImport(BaseModel):
    pgn: str = Field(min_length=1)
    collection_id: Optional[str] = None
    user_color: Optional[Literal["white", "black"]] = None
    tags: List[str] = Field(default_factory=list)
    skip_duplicates: bool = True
    source: Optional[Literal["pgn_paste", "bot", "vs_engine", "engine_vs_engine", "opening_bot"]] = None
    include_in_analytics: Optional[bool] = None


class FenImportRequest(BaseModel):
    fen: str = Field(min_length=10)
    white_player: str = "White"
    black_player: str = "Black"
    event: str = "Custom Position"
    moves_san: List[str] = Field(default_factory=list)
    collection_id: Optional[str] = None
    source: Literal["fen_import", "manual", "vs_engine"] = "fen_import"
    user_color: Optional[Literal["white", "black"]] = None
    tags: List[str] = Field(default_factory=list)


class ExternalImportRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    max_games: int = Field(default=25, ge=1, le=10000)
    collection_id: Optional[str] = None
    year: Optional[int] = None
    month: Optional[int] = None
    months_back: Optional[int] = Field(default=None, ge=1, le=60)
    perf_type: Optional[str] = None
    rated: Optional[bool] = None
    color: Optional[Literal["white", "black"]] = None
    skip_duplicates: bool = True


class GameUpdate(BaseModel):
    collection_id: Optional[str] = None
    white_player: Optional[str] = None
    black_player: Optional[str] = None
    event: Optional[str] = None
    result: Optional[str] = None
    user_color: Optional[Literal["white", "black"]] = None
    tags: Optional[List[str]] = None
    notes: Optional[str] = None
    is_public: Optional[bool] = None
    include_in_analytics: Optional[bool] = None
    pgn: Optional[str] = None


class AnalyticsBulkUpdate(BaseModel):
    game_ids: List[str] = Field(min_length=1, max_length=10000)
    include_in_analytics: bool


class GameSummaryResponse(BaseModel):
    id: str
    collection_id: Optional[str] = None
    source: str
    white_player: str
    black_player: str
    white_elo: Optional[int] = None
    black_elo: Optional[int] = None
    result: str
    event: str
    site: str
    date_played: str
    time_control: str
    time_class: str
    eco: Optional[str] = None
    opening_name: Optional[str] = None
    user_color: Optional[str] = None
    ply_count: int
    is_reviewed: bool
    white_accuracy: Optional[float] = None
    black_accuracy: Optional[float] = None
    tags: List[str]
    is_public: bool
    include_in_analytics: bool = True
    share_slug: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class GameDetailResponse(GameSummaryResponse):
    initial_fen: str
    pgn: str
    moves_json: List[Dict[str, Any]]
    headers_json: Dict[str, Any]
    white_acpl: Optional[float] = None
    black_acpl: Optional[float] = None
    notes: Optional[str] = None


# --- Review ---
class PlyEvaluationInput(BaseModel):
    ply: int
    eval_cp: Optional[int] = None
    mate: Optional[int] = None
    best_move_uci: Optional[str] = None
    pv_uci: List[str] = Field(default_factory=list)
    multipv: List[Dict[str, Any]] = Field(default_factory=list)


class GameReviewSubmit(BaseModel):
    engine_name: str = "Stockfish WASM"
    depth: int = Field(default=14, ge=1, le=60)
    evaluations: List[PlyEvaluationInput]
    generate_puzzles: bool = True


# --- Variations ---
class VariationUpsert(BaseModel):
    name: str = Field(default="Analysis Tree", min_length=1, max_length=120)
    tree_json: Dict[str, Any]
    notes: Optional[str] = None


# --- Gemini Coach ---
class CoachAskRequest(BaseModel):
    fen: str
    question: str = Field(min_length=1, max_length=2000)
    skill_level: Literal["beginner", "intermediate", "advanced"] = "intermediate"
    game_id: Optional[str] = None
    conversation_id: Optional[str] = None
    stockfish_data: Optional[Dict[str, Any]] = None
    selected_move: Optional[Dict[str, Any]] = None
    move_history_san: List[str] = Field(default_factory=list)


class PositionFactsRequest(BaseModel):
    fen: str


class OfflineMoveExplainRequest(BaseModel):
    fen_before: str
    move_uci: Optional[str] = None
    move_san: Optional[str] = None
    classification: Optional[str] = None
    best_move_uci: Optional[str] = None
    best_move_san: Optional[str] = None
    eval_before_cp: Optional[int] = None
    eval_after_cp: Optional[int] = None
    ply: Optional[int] = None
    move_history_san: List[str] = Field(default_factory=list)


# --- Training ---
class PuzzleAttemptRequest(BaseModel):
    move_uci: str
    time_spent_ms: Optional[int] = None
    step_idx: int = 0
    completed_line: bool = False


# --- Position Comparison ---
class PositionCompareRequest(BaseModel):
    fen_a: str
    fen_b: str
