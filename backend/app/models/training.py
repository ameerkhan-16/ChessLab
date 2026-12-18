from datetime import datetime
from typing import Optional
from sqlalchemy import DateTime, Float, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.types import JSONType, new_uuid, utcnow


class TrainingPuzzle(Base):
    __tablename__ = "training_puzzles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    game_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("games.id", ondelete="SET NULL"), index=True, nullable=True
    )
    ply: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    fen: Mapped[str] = mapped_column(String(128), nullable=False)
    side_to_move: Mapped[str] = mapped_column(String(8), nullable=False)
    played_move_san: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    best_move_uci: Mapped[str] = mapped_column(String(16), nullable=False)
    best_move_san: Mapped[str] = mapped_column(String(32), nullable=False)
    pv_uci: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)

    eval_before_cp: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    eval_after_played_cp: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cp_loss: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    theme: Mapped[str] = mapped_column(String(64), default="tactical_blunder", index=True, nullable=False)
    difficulty: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    rating: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    puzzle_key: Mapped[Optional[str]] = mapped_column(String(64), index=True, nullable=True)
    source_type: Mapped[str] = mapped_column(String(32), default="personal_mistake", nullable=False)

    repetitions: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    interval_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ease_factor: Mapped[float] = mapped_column(Float, default=2.5, nullable=False)
    next_review_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    solved_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_result: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
