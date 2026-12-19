from datetime import datetime, timedelta, timezone
from typing import Optional
import chess
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.game import Game
from app.models.review import GameReview
from app.models.training import TrainingPuzzle
from app.models.user import User
from app.schemas.schemas import PuzzleAttemptRequest
from app.services.review_engine import extract_puzzles_from_review
from app.services.training_library import (
    PATTERNS_AND_POSITIONS,
    fetch_broadcast_round_games,
    fetch_live_broadcasts,
    get_curated_gtm_session,
    get_daily_puzzle,
    get_general_puzzle_by_key,
    get_puzzle_catalog_meta,
    list_curated_famous_games,
    list_drills,
    list_general_puzzles,
)

router = APIRouter(prefix="/api/training", tags=["training"])


def _serialize_puzzle(p: TrainingPuzzle) -> dict:
    return {
        "id": p.id,
        "game_id": p.game_id,
        "ply": p.ply,
        "fen": p.fen,
        "side_to_move": p.side_to_move,
        "played_move_san": p.played_move_san,
        "best_move_uci": p.best_move_uci,
        "best_move_san": p.best_move_san,
        "pv_uci": p.pv_uci,
        "eval_before_cp": p.eval_before_cp,
        "eval_after_played_cp": p.eval_after_played_cp,
        "cp_loss": p.cp_loss,
        "theme": p.theme,
        "difficulty": p.difficulty,
        "source_type": p.source_type,
        "repetitions": p.repetitions,
        "interval_days": p.interval_days,
        "ease_factor": p.ease_factor,
        "next_review_at": p.next_review_at,
        "attempts": p.attempts,
        "solved_count": p.solved_count,
        "last_result": p.last_result,
    }


@router.get("/puzzles")
async def list_puzzles(
    theme: Optional[str] = Query(default=None),
    source_type: Optional[str] = Query(default=None),
    due_only: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    conditions = [TrainingPuzzle.user_id == current_user.id]
    if theme and theme != "all":
        conditions.append(TrainingPuzzle.theme == theme)
    if source_type and source_type != "all":
        conditions.append(TrainingPuzzle.source_type == source_type)
    if due_only:
        conditions.append(TrainingPuzzle.next_review_at <= datetime.now(timezone.utc))

    stmt = (
        select(TrainingPuzzle)
        .where(and_(*conditions))
        .order_by(TrainingPuzzle.next_review_at.asc(), TrainingPuzzle.cp_loss.desc())
        .limit(limit)
    )
    rows = (await db.execute(stmt)).scalars().all()
    return [_serialize_puzzle(p) for p in rows]


@router.post("/puzzles/generate/{game_id}")
async def generate_puzzles_from_game(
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
        await db.execute(select(GameReview).where(GameReview.game_id == game.id))
    ).scalar_one_or_none()
    if not review:
        raise HTTPException(
            status_code=400,
            detail="Run Game Review on this game first before generating puzzles.",
        )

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
    generated = extract_puzzles_from_review(
        review.moves_analysis_json, user_color=game.user_color
    )
    created = []
    for p in generated:
        if p["ply"] in existing_plies:
            continue
        puzzle = TrainingPuzzle(user_id=current_user.id, game_id=game.id, **p)
        db.add(puzzle)
        created.append(puzzle)

    await db.commit()
    for p in created:
        await db.refresh(p)
    return {"created_count": len(created), "puzzles": [_serialize_puzzle(p) for p in created]}


@router.post("/puzzles/{puzzle_id}/attempt")
async def attempt_puzzle(
    puzzle_id: str,
    payload: PuzzleAttemptRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    puzzle = (
        await db.execute(
            select(TrainingPuzzle).where(
                TrainingPuzzle.id == puzzle_id,
                TrainingPuzzle.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not puzzle:
        raise HTTPException(status_code=404, detail="Puzzle not found")

    board = chess.Board(puzzle.fen)
    try:
        attempted_move = chess.Move.from_uci(payload.move_uci.strip())
        if attempted_move not in board.legal_moves:
            raise HTTPException(status_code=400, detail="Illegal move for puzzle position")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid UCI move format")

    attempted_san = board.san(attempted_move)
    is_checkmate_move = False
    board.push(attempted_move)
    is_checkmate_move = board.is_checkmate()

    solved = (attempted_move.uci() == puzzle.best_move_uci) or is_checkmate_move
    puzzle.attempts += 1

    # SM-2 Spaced Repetition scheduling
    now = datetime.now(timezone.utc)
    if solved:
        puzzle.solved_count += 1
        puzzle.last_result = "solved"
        quality = 5 if (payload.time_spent_ms or 0) < 12000 else 4
        if puzzle.repetitions == 0:
            puzzle.interval_days = 1
        elif puzzle.repetitions == 1:
            puzzle.interval_days = 6
        else:
            puzzle.interval_days = max(1, round(puzzle.interval_days * puzzle.ease_factor))
        puzzle.repetitions += 1
        puzzle.ease_factor = max(
            1.3,
            puzzle.ease_factor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)),
        )
        puzzle.next_review_at = now + timedelta(days=puzzle.interval_days)
    else:
        puzzle.last_result = "failed"
        puzzle.repetitions = 0
        puzzle.interval_days = 1
        puzzle.next_review_at = now + timedelta(hours=4)

    await db.commit()
    await db.refresh(puzzle)

    return {
        "solved": solved,
        "attempted_uci": attempted_move.uci(),
        "attempted_san": attempted_san,
        "best_move_uci": puzzle.best_move_uci,
        "best_move_san": puzzle.best_move_san,
        "played_in_game_san": puzzle.played_move_san,
        "puzzle": _serialize_puzzle(puzzle),
    }


@router.get("/stats")
async def training_stats(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    puzzles = (
        await db.execute(
            select(TrainingPuzzle).where(TrainingPuzzle.user_id == current_user.id)
        )
    ).scalars().all()

    now = datetime.now(timezone.utc)
    total = len(puzzles)
    due_count = 0
    total_attempts = 0
    total_solved = 0
    by_theme: dict[str, dict] = {}

    for p in puzzles:
        review_dt = p.next_review_at
        if review_dt.tzinfo is None:
            review_dt = review_dt.replace(tzinfo=timezone.utc)
        if review_dt <= now:
            due_count += 1
        total_attempts += p.attempts
        total_solved += p.solved_count
        tb = by_theme.setdefault(p.theme, {"theme": p.theme, "count": 0, "attempts": 0, "solved": 0})
        tb["count"] += 1
        tb["attempts"] += p.attempts
        tb["solved"] += p.solved_count

    return {
        "total_puzzles": total,
        "due_now": due_count,
        "total_attempts": total_attempts,
        "total_solved": total_solved,
        "solve_rate": round(100.0 * total_solved / total_attempts, 1) if total_attempts else 0.0,
        "by_theme": sorted(by_theme.values(), key=lambda x: x["count"], reverse=True),
    }


@router.get("/guess-the-move/{game_id}")
async def guess_the_move_session(
    game_id: str,
    side: str = Query(default="white", pattern="^(white|black)$"),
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
    review_by_ply = (
        {m["ply"]: m for m in review.moves_analysis_json} if review else {}
    )

    steps = []
    for m in game.moves_json:
        if m["color"] == side:
            rev = review_by_ply.get(m["ply"], {})
            steps.append({
                "ply": m["ply"],
                "move_number": m["move_number"],
                "fen_before": m["fen_before"],
                "played_uci": m["uci"],
                "played_san": m["san"],
                "best_uci": rev.get("best_move_uci") or m["uci"],
                "best_san": rev.get("best_move_san") or m["san"],
                "classification": rev.get("classification"),
            })

    return {
        "game_id": game.id,
        "white_player": game.white_player,
        "black_player": game.black_player,
        "side": side,
        "initial_fen": game.initial_fen,
        "moves": game.moves_json,
        "prompts": steps,
    }


@router.get("/daily")
async def daily_puzzle(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    puzzle = get_daily_puzzle()
    existing = (
        await db.execute(
            select(TrainingPuzzle).where(
                TrainingPuzzle.user_id == current_user.id,
                TrainingPuzzle.puzzle_key == puzzle["puzzle_key"],
            )
        )
    ).scalar_one_or_none()
    return {
        **puzzle,
        "user_solved": bool(existing and existing.solved_count > 0),
        "user_attempts": existing.attempts if existing else 0,
    }


@router.get("/daily-history")
async def daily_puzzle_history(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return every daily puzzle from December 1, 2026 up to today (newest first)."""
    from datetime import date as _date
    start = _date(2026, 12, 1)
    today = _date.today()
    if today < start:
        today = start
    catalog = list_general_puzzles() or []
    existing_rows = (
        await db.execute(
            select(TrainingPuzzle).where(TrainingPuzzle.user_id == current_user.id)
        )
    ).scalars().all()
    by_key = {r.puzzle_key: r for r in existing_rows if r.puzzle_key}

    items = []
    cur = today
    while cur >= start:
        date_str = cur.isoformat()
        day_offset = (cur - start).days
        if catalog:
            pick = catalog[(day_offset * 17 + 5) % len(catalog)]
            key = f"daily-{date_str}"
            row = by_key.get(key) or by_key.get(pick["puzzle_key"])
            items.append({
                **pick,
                "date": date_str,
                "puzzle_key": key,
                "user_solved": bool(row and row.solved_count > 0),
                "user_attempts": row.attempts if row else 0,
            })
        cur -= timedelta(days=1)
    return items


@router.get("/puzzles-meta")
async def get_puzzles_meta(current_user: User = Depends(get_current_user)):
    return get_puzzle_catalog_meta()


@router.get("/general-puzzles")
async def get_general_puzzles(
    theme: Optional[str] = Query(default=None),
    tier: Optional[str] = Query(default=None),
    mate_in: Optional[str] = Query(default=None),
    side: Optional[str] = Query(default=None),
    min_rating: Optional[int] = Query(default=None),
    max_rating: Optional[int] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    items = list_general_puzzles(
        theme=theme,
        tier=tier,
        mate_in=mate_in,
        side=side,
        min_rating=min_rating,
        max_rating=max_rating,
    )
    user_rows = (
        await db.execute(
            select(TrainingPuzzle).where(
                TrainingPuzzle.user_id == current_user.id,
                TrainingPuzzle.puzzle_key.is_not(None),
            )
        )
    ).scalars().all()
    by_key = {r.puzzle_key: r for r in user_rows}
    return [
        {
            **it,
            "attempts": by_key[it["puzzle_key"]].attempts if it["puzzle_key"] in by_key else 0,
            "solved_count": by_key[it["puzzle_key"]].solved_count if it["puzzle_key"] in by_key else 0,
            "last_result": by_key[it["puzzle_key"]].last_result if it["puzzle_key"] in by_key else None,
        }
        for it in items
    ]


@router.post("/general-puzzles/{puzzle_key}/attempt")
async def attempt_general_puzzle(
    puzzle_key: str,
    payload: PuzzleAttemptRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = get_general_puzzle_by_key(puzzle_key)
    if not item:
        raise HTTPException(status_code=404, detail="General puzzle not found")

    line = item.get("solution_line_uci") or [item["best_move_uci"]]
    step_idx = max(0, min(payload.step_idx, len(line) - 1))

    board = chess.Board(item["fen"])
    for prev_uci in line[:step_idx]:
        try:
            board.push(chess.Move.from_uci(prev_uci))
        except ValueError:
            break

    try:
        attempted_move = chess.Move.from_uci(payload.move_uci.strip())
        if attempted_move not in board.legal_moves:
            raise HTTPException(status_code=400, detail="Illegal move for puzzle position")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid UCI move format")

    attempted_san = board.san(attempted_move)
    board.push(attempted_move)
    expected_uci = line[step_idx]
    step_correct = (attempted_move.uci() == expected_uci) or board.is_checkmate()
    is_final_step = (step_idx + 1 >= len(line)) or board.is_checkmate() or payload.completed_line
    solved = step_correct and is_final_step

    rec = (
        await db.execute(
            select(TrainingPuzzle).where(
                TrainingPuzzle.user_id == current_user.id,
                TrainingPuzzle.puzzle_key == puzzle_key,
            )
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if not rec:
        rec = TrainingPuzzle(
            user_id=current_user.id,
            game_id=None,
            puzzle_key=puzzle_key,
            fen=item["fen"],
            side_to_move=item["side_to_move"],
            best_move_uci=item["best_move_uci"],
            best_move_san=item["best_move_san"],
            pv_uci=item["pv_uci"],
            cp_loss=0,
            theme=item["theme"],
            difficulty=1 if item["rating"] < 1000 else 2 if item["rating"] < 1400 else 3,
            rating=item["rating"],
            source_type="general_puzzle",
            attempts=0,
            solved_count=0,
            repetitions=0,
            interval_days=0,
            ease_factor=2.5,
        )
        db.add(rec)

    if solved or not step_correct:
        rec.attempts += 1
        if solved:
            rec.solved_count += 1
            rec.last_result = "solved"
            rec.repetitions += 1
            rec.interval_days = (
                1
                if rec.repetitions == 1
                else 6
                if rec.repetitions == 2
                else round(rec.interval_days * rec.ease_factor)
            )
            rec.next_review_at = now + timedelta(days=max(1, rec.interval_days))
        else:
            rec.last_result = "failed"
            rec.repetitions = 0
            rec.interval_days = 1
            rec.next_review_at = now + timedelta(hours=4)

    await db.commit()
    return {
        "solved": solved,
        "step_correct": step_correct,
        "attempted_uci": attempted_move.uci(),
        "attempted_san": attempted_san,
        "best_move_uci": item["best_move_uci"],
        "best_move_san": item["best_move_san"],
        "explanation": item["explanation"],
        "attempts": rec.attempts,
        "solved_count": rec.solved_count,
    }


@router.get("/curated-games")
async def get_curated_games(current_user: User = Depends(get_current_user)):
    return list_curated_famous_games()


@router.get("/guess-the-move/curated/{slug}")
async def curated_guess_the_move(
    slug: str,
    side: str = Query(default="white", pattern="^(white|black)$"),
    current_user: User = Depends(get_current_user),
):
    session = get_curated_gtm_session(slug, side=side)
    if not session:
        raise HTTPException(status_code=404, detail="Curated game not found")
    return session


@router.get("/patterns")
async def get_patterns_and_positions(current_user: User = Depends(get_current_user)):
    return PATTERNS_AND_POSITIONS


@router.get("/drills")
async def get_training_drills(
    category: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
):
    return list_drills(category=category)


@router.get("/live-broadcasts")
async def get_live_broadcasts(
    limit: int = Query(default=16, ge=1, le=30),
    current_user: User = Depends(get_current_user),
):
    return await fetch_live_broadcasts(limit=limit)


@router.get("/live-broadcasts/round/{round_id}")
async def get_live_broadcast_round(
    round_id: str,
    current_user: User = Depends(get_current_user),
):
    return await fetch_broadcast_round_games(round_id=round_id)
