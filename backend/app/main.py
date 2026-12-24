from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import (
    analytics,
    auth,
    coach,
    collections,
    explorer,
    games,
    reviews,
    training,
    variations,
)
from app.core.config import get_settings
from app.core.database import Base, engine
import app.models  # noqa: F401


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="4.9.2",
        description="ChessLab — Full-Stack Chess Analysis, Game Review, Opening Explorer & AI Coaching Platform",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    async def health():
        return {
            "status": "ok",
            "app": settings.app_name,
            "database_backend": "postgresql" if settings.is_postgres else "sqlite",
            "gemini_configured": bool(settings.gemini_api_key),
        }

    app.include_router(auth.router)
    app.include_router(collections.router)
    app.include_router(games.router)
    app.include_router(reviews.router)
    app.include_router(variations.router)
    app.include_router(coach.router)
    app.include_router(explorer.router)
    app.include_router(analytics.router)
    app.include_router(training.router)

    return app


app = create_app()
