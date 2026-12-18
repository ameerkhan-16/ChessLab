from datetime import datetime
from typing import Optional
from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.types import JSONType, new_uuid, utcnow

STANDARD_START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


class Game(Base):
    __tablename__ = "games"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    collection_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("collections.id", ondelete="SET NULL"), index=True, nullable=True
    )

    source: Mapped[str] = mapped_column(String(32), default="pgn_paste", nullable=False)
    external_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    dedup_hash: Mapped[str] = mapped_column(String(64), index=True, nullable=False)

    white_player: Mapped[str] = mapped_column(String(128), default="White", nullable=False)
    black_player: Mapped[str] = mapped_column(String(128), default="Black", nullable=False)
    white_elo: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    black_elo: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    result: Mapped[str] = mapped_column(String(16), default="*", nullable=False)

    event: Mapped[str] = mapped_column(String(255), default="Casual Game", nullable=False)
    site: Mapped[str] = mapped_column(String(255), default="ChessLab", nullable=False)
    date_played: Mapped[str] = mapped_column(String(32), default="????.??.??", nullable=False)
    time_control: Mapped[str] = mapped_column(String(64), default="-", nullable=False)
    time_class: Mapped[str] = mapped_column(String(32), default="unknown", index=True, nullable=False)

    eco: Mapped[Optional[str]] = mapped_column(String(16), index=True, nullable=True)
    opening_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    user_color: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)

    initial_fen: Mapped[str] = mapped_column(String(128), default=STANDARD_START_FEN, nullable=False)
    pgn: Mapped[str] = mapped_column(Text, nullable=False)
    moves_json: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    headers_json: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    tags: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    ply_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    is_reviewed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    white_accuracy: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    black_accuracy: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    white_acpl: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    black_acpl: Mapped[Optional[float]] = mapped_column(Float, nullable=True)

    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_public: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    include_in_analytics: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    share_slug: Mapped[Optional[str]] = mapped_column(String(64), unique=True, index=True, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    user = relationship("User", back_populates="games")
    collection = relationship("Collection", back_populates="games")
    positions = relationship("GamePosition", back_populates="game", cascade="all, delete-orphan")
    review = relationship("GameReview", back_populates="game", uselist=False, cascade="all, delete-orphan")
    variations = relationship("GameVariation", back_populates="game", cascade="all, delete-orphan")


class GamePosition(Base):
    __tablename__ = "game_positions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("games.id", ondelete="CASCADE"), index=True, nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    ply: Mapped[int] = mapped_column(Integer, nullable=False)
    epd: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    san: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    next_san: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    result: Mapped[str] = mapped_column(String(16), default="*", nullable=False)

    game = relationship("Game", back_populates="positions")

    __table_args__ = (
        Index("ix_game_positions_user_epd", "user_id", "epd"),
    )
