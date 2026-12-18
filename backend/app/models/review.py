from datetime import datetime
from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.types import JSONType, new_uuid, utcnow


class GameReview(Base):
    __tablename__ = "game_reviews"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    game_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("games.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    engine_name: Mapped[str] = mapped_column(String(128), default="Stockfish WASM", nullable=False)
    depth: Mapped[int] = mapped_column(Integer, default=14, nullable=False)
    summary_json: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    moves_analysis_json: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    game = relationship("Game", back_populates="review")
