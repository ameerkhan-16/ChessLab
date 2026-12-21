from functools import lru_cache
from typing import List, Optional
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "ChessLab"
    environment: str = "development"
    debug: bool = False

    # PostgreSQL primary URL (e.g. postgresql+asyncpg://chesslab:chesslab@localhost:5432/chesslab).
    # Falls back to local SQLite async only if DATABASE_URL is not supplied in .env.
    database_url: str = "sqlite+aiosqlite:///./chesslab.db"

    secret_key: str = "chesslab-dev-secret-key-change-in-production"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 24 * 7

    gemini_api_key: Optional[str] = None
    gemini_model: str = "gemini-2.5-flash"

    # Optional SMTP / SMS configuration (when unset, local dev verification codes are logged & surfaced)
    smtp_host: Optional[str] = None
    smtp_port: int = 587
    smtp_user: Optional[str] = None
    smtp_password: Optional[str] = None
    smtp_from: Optional[str] = None
    sms_webhook_url: Optional[str] = None

    cors_origins: List[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
    ]

    chesscom_base_url: str = "https://api.chess.com/pub"
    chesscom_user_agent: str = "ChessLab/1.0 (personal-chess-platform)"
    lichess_base_url: str = "https://lichess.org"
    lichess_explorer_url: str = "https://explorer.lichess.org"

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        if value.startswith("postgresql://"):
            return value.replace("postgresql://", "postgresql+asyncpg://", 1)
        if value.startswith("postgres://"):
            return value.replace("postgres://", "postgresql+asyncpg://", 1)
        return value

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value):
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    def validate_production_security(self) -> None:
        if (
            self.environment.lower() == "production"
            and self.secret_key == "chesslab-dev-secret-key-change-in-production"
        ):
            raise RuntimeError(
                "SECRET_KEY must be set to a strong non-default value when ENVIRONMENT=production."
            )

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")


@lru_cache
def get_settings() -> Settings:
    cfg = Settings()
    cfg.validate_production_security()
    return cfg
