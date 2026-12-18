import io
from typing import Optional
import chess
import chess.pgn
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.game import Game, GamePosition
from app.models.user import User
from app.schemas.schemas import PositionCompareRequest
from app.services.analytics_service import (
    compare_positions,
    explore_opening_position,
    find_similar_games,
)
from app.services.lichess_explorer import (
    fetch_lichess_deep_line,
    fetch_lichess_explorer,
)
from app.services.opening_book import (
    get_opening_family_tree,
    get_opening_family_variations,
    get_repertoire_courses,
    list_eco_catalog,
    list_opening_families,
)

router = APIRouter(prefix="/api/explorer", tags=["explorer"])


@router.get("/opening")
async def opening_explorer(
    fen: str = Query(default=chess.STARTING_FEN),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await explore_opening_position(db=db, user_id=current_user.id, fen=fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")


@router.get("/eco")
async def eco_catalog(
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=120, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
):
    return list_eco_catalog(q=q, limit=limit, offset=offset)


@router.get("/families")
async def opening_families(q: Optional[str] = Query(default=None)):
    return list_opening_families(q=q)


@router.get("/families/{family_slug}")
async def opening_family_detail(family_slug: str):
    res = get_opening_family_variations(family_slug)
    if not res:
        raise HTTPException(status_code=404, detail="Opening family not found")
    return res


@router.get("/families/{family_slug}/tree")
async def opening_family_tree(family_slug: str):
    res = get_opening_family_tree(family_slug)
    if not res:
        raise HTTPException(status_code=404, detail="Opening family not found")
    return res


@router.get("/lichess")
async def lichess_opening_explorer(
    fen: str = Query(default=chess.STARTING_FEN),
    source: str = Query(default="masters", pattern="^(masters|lichess)$"),
    ratings: Optional[str] = Query(default=None),
    speeds: Optional[str] = Query(default=None),
    moves: int = Query(default=12, ge=1, le=24),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await fetch_lichess_explorer(
            db=db,
            fen=fen,
            source=source,
            ratings=ratings,
            speeds=speeds,
            moves_limit=moves,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")


@router.get("/lichess/deep-line")
async def lichess_deep_line(
    fen: str = Query(default=chess.STARTING_FEN),
    source: str = Query(default="masters", pattern="^(masters|lichess)$"),
    steps: int = Query(default=10, ge=1, le=16),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await fetch_lichess_deep_line(db=db, fen=fen, source=source, steps=steps)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")


@router.get("/repertoire")
async def opening_repertoire():
    return get_repertoire_courses()


@router.get("/positions/search")
async def search_recurring_position(
    fen: str = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")

    epd = board.epd()
    stmt = (
        select(GamePosition, Game)
        .join(Game, Game.id == GamePosition.game_id)
        .where(GamePosition.user_id == current_user.id, GamePosition.epd == epd)
        .order_by(Game.date_played.desc())
    )
    rows = (await db.execute(stmt)).all()
    matches = []
    for pos, g in rows:
        matches.append({
            "game_id": g.id,
            "white_player": g.white_player,
            "black_player": g.black_player,
            "result": g.result,
            "date_played": g.date_played,
            "eco": g.eco,
            "opening_name": g.opening_name,
            "ply": pos.ply,
            "played_san": pos.san,
            "next_san": pos.next_san,
        })
    return {"epd": epd, "total_matches": len(matches), "matches": matches}


@router.post("/positions/compare")
async def compare_two_positions(
    payload: PositionCompareRequest,
    current_user: User = Depends(get_current_user),
):
    try:
        return compare_positions(payload.fen_a, payload.fen_b)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")


@router.get("/games/{game_id}/similar")
async def similar_games(
    game_id: str,
    limit: int = Query(default=10, ge=1, le=30),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await find_similar_games(db=db, user_id=current_user.id, game_id=game_id, limit=limit)


@router.post("/validate-pgn-fen")
async def validate_and_clean_pgn_or_fen(
    payload: dict = Body(...),
    current_user: User = Depends(get_current_user),
):
    kind = payload.get("kind", "fen")
    text = (payload.get("text") or "").strip()
    strip_comments = bool(payload.get("strip_comments", True))
    if not text:
        raise HTTPException(status_code=400, detail="Input text is required")

    if kind == "fen":
        try:
            board = chess.Board(text)
            return {
                "valid": True,
                "kind": "fen",
                "canonical": board.fen(),
                "epd": board.epd(),
                "turn": "white" if board.turn == chess.WHITE else "black",
                "legal_moves": len(list(board.legal_moves)),
                "is_check": board.is_check(),
                "is_game_over": board.is_game_over(),
            }
        except ValueError as exc:
            return {"valid": False, "kind": "fen", "error": str(exc)}

    game = chess.pgn.read_game(io.StringIO(text))
    if not game:
        return {"valid": False, "kind": "pgn", "error": "Could not parse any valid PGN game"}

    exporter = chess.pgn.StringExporter(
        headers=True,
        variations=not strip_comments,
        comments=not strip_comments,
    )
    cleaned_pgn = game.accept(exporter)
    board = game.board()
    plies = 0
    errors = list(game.errors)
    for move in game.mainline_moves():
        if move in board.legal_moves:
            board.push(move)
            plies += 1
        else:
            errors.append(f"Illegal move at ply {plies + 1}")
            break

    return {
        "valid": len(errors) == 0,
        "kind": "pgn",
        "canonical": cleaned_pgn,
        "final_fen": board.fen(),
        "ply_count": plies,
        "headers": dict(game.headers),
        "errors": [str(e) for e in errors],
    }
