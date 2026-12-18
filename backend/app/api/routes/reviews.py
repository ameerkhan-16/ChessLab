from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.game import Game
from app.models.review import GameReview
from app.models.training import TrainingPuzzle
from app.models.user import User
from app.schemas.schemas import GameReviewSubmit
from app.services.analytics_service import build_markdown_report
from app.services.review_engine import analyze_game_review, extract_puzzles_from_review

router = APIRouter(prefix="/api/reviews", tags=["reviews"])


@router.get("/{game_id}")
async def get_game_review(
    game_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    review = (
        await db.execute(select(GameReview).where(GameReview.game_id == game_id))
    ).scalar_one_or_none()
    if not review:
        return {"exists": False, "review": None}

    return {
        "exists": True,
        "review": {
            "id": review.id,
            "game_id": review.game_id,
            "engine_name": review.engine_name,
            "depth": review.depth,
            "summary": review.summary_json,
            "moves_analysis": review.moves_analysis_json,
            "updated_at": review.updated_at,
        },
    }


@router.post("/{game_id}", status_code=status.HTTP_201_CREATED)
async def submit_game_review(
    game_id: str,
    payload: GameReviewSubmit,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    eval_dicts = [e.model_dump() for e in payload.evaluations]
    result = analyze_game_review(
        moves=game.moves_json,
        evaluations=eval_dicts,
        initial_fen=game.initial_fen,
        engine_name=payload.engine_name,
        depth=payload.depth,
        white_elo=game.white_elo,
        black_elo=game.black_elo,
        result=game.result,
    )
    summary = result["summary"]
    moves_analysis = result["moves_analysis"]

    existing = (
        await db.execute(select(GameReview).where(GameReview.game_id == game_id))
    ).scalar_one_or_none()
    if existing:
        existing.engine_name = payload.engine_name
        existing.depth = payload.depth
        existing.summary_json = summary
        existing.moves_analysis_json = moves_analysis
        review = existing
    else:
        review = GameReview(
            game_id=game.id,
            engine_name=payload.engine_name,
            depth=payload.depth,
            summary_json=summary,
            moves_analysis_json=moves_analysis,
        )
        db.add(review)

    game.is_reviewed = True
    game.white_accuracy = summary.get("white_accuracy")
    game.black_accuracy = summary.get("black_accuracy")
    game.white_acpl = summary.get("white_acpl")
    game.black_acpl = summary.get("black_acpl")
    if not game.eco and summary.get("eco"):
        game.eco = summary["eco"]
    if not game.opening_name and summary.get("opening_name"):
        game.opening_name = summary["opening_name"]

    puzzles_created = 0
    if payload.generate_puzzles:
        existing_plies = set(
            (
                await db.execute(
                    select(TrainingPuzzle.ply).where(
                        TrainingPuzzle.user_id == current_user.id,
                        TrainingPuzzle.game_id == game.id,
                    )
                )
            ).scalars().all()
        )
        generated = extract_puzzles_from_review(moves_analysis, user_color=game.user_color)
        for p in generated:
            if p["ply"] in existing_plies:
                continue
            db.add(
                TrainingPuzzle(
                    user_id=current_user.id,
                    game_id=game.id,
                    **p,
                )
            )
            puzzles_created += 1

    await db.commit()
    await db.refresh(review)

    return {
        "review": {
            "id": review.id,
            "game_id": review.game_id,
            "engine_name": review.engine_name,
            "depth": review.depth,
            "summary": review.summary_json,
            "moves_analysis": review.moves_analysis_json,
            "updated_at": review.updated_at,
        },
        "puzzles_created": puzzles_created,
    }


@router.get("/{game_id}/report")
async def export_analysis_report(
    game_id: str,
    format: str = "markdown",
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    review = (
        await db.execute(select(GameReview).where(GameReview.game_id == game.id))
    ).scalar_one_or_none()

    if format == "json":
        return {
            "game_id": game.id,
            "white": game.white_player,
            "black": game.black_player,
            "result": game.result,
            "eco": game.eco,
            "opening": game.opening_name,
            "review": review.summary_json if review else None,
            "moves": review.moves_analysis_json if review else game.moves_json,
        }

    md = build_markdown_report(game, review)
    return Response(
        content=md,
        media_type="text/markdown",
        headers={
            "Content-Disposition": f'attachment; filename="chesslab-report-{game.id[:8]}.md"'
        },
    )
