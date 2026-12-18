from datetime import datetime
from typing import Optional
from sqlalchemy import Boolean, DateTime, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.types import JSONType, new_uuid, utcnow


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    email: Mapped[Optional[str]] = mapped_column(String(255), unique=True, index=True, nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(32), unique=True, index=True, nullable=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    chesscom_username: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    lichess_username: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    preferences: Mapped[dict] = mapped_column(
        JSONType,
        nullable=False,
        default=lambda: {
            "theme": "light",
            "app_theme": "daylight",
            "board_theme": "walnut",
            "piece_theme": "standard",
            "coach_level": "intermediate",
            "engine_id": "stockfish-19-lite",
            "engine_profile": "balanced",
            "engine_depth": 18,
            "engine_multipv": 3,
            "engine_threads": 1,
        },
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    verification_code_hash: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    verification_expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    reset_code_hash: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    reset_expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    collections = relationship("Collection", back_populates="user", cascade="all, delete-orphan")
    games = relationship("Game", back_populates="user", cascade="all, delete-orphan")
