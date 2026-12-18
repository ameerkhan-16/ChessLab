from datetime import datetime
from sqlalchemy import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.types import JSONType, new_uuid, utcnow


class OpeningExplorerCache(Base):
    __tablename__ = "opening_explorer_cache"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    cache_key: Mapped[str] = mapped_column(String(220), unique=True, index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    epd: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    fen: Mapped[str] = mapped_column(String(128), nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
