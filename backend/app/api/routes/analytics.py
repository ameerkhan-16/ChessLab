from typing import Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.game import Game
from app.models.user import User
from app.services.analytics_service import compute_player_analytics

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/player")
async def player_analytics(
    time_class: Optional[str] = Query(default="all"),
    color: Optional[str] = Query(default="all"),
    player: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    known = [
        current_user.username,
        current_user.chesscom_username or "",
        current_user.lichess_username or "",
    ]
    return await compute_player_analytics(
        db=db,
        user_id=current_user.id,
        known_usernames=known,
        time_class=time_class,
        color_filter=None if color == "all" else color,
        player_filter=None if not player or player == "all" else player,
    )


@router.get("/unreviewed-games")
async def list_unreviewed_games_for_batch(
    limit: int = Query(default=100, ge=1, le=500),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Game)
        .where(Game.user_id == current_user.id, Game.is_reviewed.is_(False))
        .order_by(Game.date_played.desc(), Game.created_at.desc())
        .limit(limit)
    )
    rows = list((await db.execute(stmt)).scalars().all())
    return [
        {
            "id": g.id,
            "white_player": g.white_player,
            "black_player": g.black_player,
            "date_played": g.date_played,
            "time_class": g.time_class,
            "ply_count": g.ply_count,
        }
        for g in rows
        if g.ply_count > 0
    ]
