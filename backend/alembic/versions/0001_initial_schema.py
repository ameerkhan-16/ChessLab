"""Initial ChessLab schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-17 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSON_TYPE = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("username", sa.String(length=64), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("chesscom_username", sa.String(length=64), nullable=True),
        sa.Column("lichess_username", sa.String(length=64), nullable=True),
        sa.Column("preferences", JSON_TYPE, nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)
    op.create_index("ix_users_username", "users", ["username"], unique=True)

    op.create_table(
        "collections",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("parent_id", sa.String(length=36), sa.ForeignKey("collections.id", ondelete="SET NULL"), nullable=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("color", sa.String(length=24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_collections_user_id", "collections", ["user_id"])

    op.create_table(
        "games",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("collection_id", sa.String(length=36), sa.ForeignKey("collections.id", ondelete="SET NULL"), nullable=True),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("external_id", sa.String(length=255), nullable=True),
        sa.Column("dedup_hash", sa.String(length=64), nullable=False),
        sa.Column("white_player", sa.String(length=128), nullable=False),
        sa.Column("black_player", sa.String(length=128), nullable=False),
        sa.Column("white_elo", sa.Integer(), nullable=True),
        sa.Column("black_elo", sa.Integer(), nullable=True),
        sa.Column("result", sa.String(length=16), nullable=False),
        sa.Column("event", sa.String(length=255), nullable=False),
        sa.Column("site", sa.String(length=255), nullable=False),
        sa.Column("date_played", sa.String(length=32), nullable=False),
        sa.Column("time_control", sa.String(length=64), nullable=False),
        sa.Column("time_class", sa.String(length=32), nullable=False),
        sa.Column("eco", sa.String(length=16), nullable=True),
        sa.Column("opening_name", sa.String(length=255), nullable=True),
        sa.Column("user_color", sa.String(length=8), nullable=True),
        sa.Column("initial_fen", sa.String(length=128), nullable=False),
        sa.Column("pgn", sa.Text(), nullable=False),
        sa.Column("moves_json", JSON_TYPE, nullable=False),
        sa.Column("headers_json", JSON_TYPE, nullable=False),
        sa.Column("tags", JSON_TYPE, nullable=False),
        sa.Column("ply_count", sa.Integer(), nullable=False),
        sa.Column("is_reviewed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("white_accuracy", sa.Float(), nullable=True),
        sa.Column("black_accuracy", sa.Float(), nullable=True),
        sa.Column("white_acpl", sa.Float(), nullable=True),
        sa.Column("black_acpl", sa.Float(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("is_public", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("share_slug", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_games_user_id", "games", ["user_id"])
    op.create_index("ix_games_collection_id", "games", ["collection_id"])
    op.create_index("ix_games_dedup_hash", "games", ["dedup_hash"])
    op.create_index("ix_games_time_class", "games", ["time_class"])
    op.create_index("ix_games_eco", "games", ["eco"])
    op.create_index("ix_games_share_slug", "games", ["share_slug"], unique=True)

    op.create_table(
        "game_positions",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("game_id", sa.String(length=36), sa.ForeignKey("games.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("ply", sa.Integer(), nullable=False),
        sa.Column("epd", sa.String(length=128), nullable=False),
        sa.Column("san", sa.String(length=32), nullable=True),
        sa.Column("next_san", sa.String(length=32), nullable=True),
        sa.Column("result", sa.String(length=16), nullable=False),
    )
    op.create_index("ix_game_positions_game_id", "game_positions", ["game_id"])
    op.create_index("ix_game_positions_user_id", "game_positions", ["user_id"])
    op.create_index("ix_game_positions_epd", "game_positions", ["epd"])
    op.create_index("ix_game_positions_user_epd", "game_positions", ["user_id", "epd"])

    op.create_table(
        "game_reviews",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("game_id", sa.String(length=36), sa.ForeignKey("games.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("engine_name", sa.String(length=128), nullable=False),
        sa.Column("depth", sa.Integer(), nullable=False),
        sa.Column("summary_json", JSON_TYPE, nullable=False),
        sa.Column("moves_analysis_json", JSON_TYPE, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "game_variations",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("game_id", sa.String(length=36), sa.ForeignKey("games.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("tree_json", JSON_TYPE, nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_game_variations_game_id", "game_variations", ["game_id"])
    op.create_index("ix_game_variations_user_id", "game_variations", ["user_id"])

    op.create_table(
        "training_puzzles",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("game_id", sa.String(length=36), sa.ForeignKey("games.id", ondelete="SET NULL"), nullable=True),
        sa.Column("ply", sa.Integer(), nullable=True),
        sa.Column("fen", sa.String(length=128), nullable=False),
        sa.Column("side_to_move", sa.String(length=8), nullable=False),
        sa.Column("played_move_san", sa.String(length=32), nullable=True),
        sa.Column("best_move_uci", sa.String(length=16), nullable=False),
        sa.Column("best_move_san", sa.String(length=32), nullable=False),
        sa.Column("pv_uci", JSON_TYPE, nullable=False),
        sa.Column("eval_before_cp", sa.Integer(), nullable=True),
        sa.Column("eval_after_played_cp", sa.Integer(), nullable=True),
        sa.Column("cp_loss", sa.Integer(), nullable=False),
        sa.Column("theme", sa.String(length=64), nullable=False),
        sa.Column("difficulty", sa.Integer(), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("repetitions", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("interval_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ease_factor", sa.Float(), nullable=False, server_default="2.5"),
        sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("solved_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_result", sa.String(length=16), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_training_puzzles_user_id", "training_puzzles", ["user_id"])
    op.create_index("ix_training_puzzles_game_id", "training_puzzles", ["game_id"])
    op.create_index("ix_training_puzzles_theme", "training_puzzles", ["theme"])
    op.create_index("ix_training_puzzles_next_review_at", "training_puzzles", ["next_review_at"])

    op.create_table(
        "coach_conversations",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("game_id", sa.String(length=36), sa.ForeignKey("games.id", ondelete="SET NULL"), nullable=True),
        sa.Column("fen", sa.String(length=128), nullable=False),
        sa.Column("skill_level", sa.String(length=24), nullable=False),
        sa.Column("messages_json", JSON_TYPE, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_coach_conversations_user_id", "coach_conversations", ["user_id"])
    op.create_index("ix_coach_conversations_game_id", "coach_conversations", ["game_id"])


def downgrade() -> None:
    op.drop_table("coach_conversations")
    op.drop_table("training_puzzles")
    op.drop_table("game_variations")
    op.drop_table("game_reviews")
    op.drop_table("game_positions")
    op.drop_table("games")
    op.drop_table("collections")
    op.drop_table("users")
