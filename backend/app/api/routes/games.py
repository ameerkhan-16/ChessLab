import json
import secrets
from typing import Any, Dict, Iterable, List, Literal, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.collection import Collection
from app.models.game import Game, GamePosition
from app.models.review import GameReview
from app.models.user import User
from app.models.variation import GameVariation
from app.schemas.schemas import (
    AnalyticsBulkUpdate,
    ExternalImportRequest,
    FenImportRequest,
    GameDetailResponse,
    GameSummaryResponse,
    GameUpdate,
    PgnPasteImport,
)
from app.services.chess_parser import (
    build_game_from_fen,
    iter_parse_pgn_games,
    parse_pgn_games,
)
from app.services.importers import ImporterError, fetch_chesscom_games, fetch_lichess_games

router = APIRouter(prefix="/api/games", tags=["games"])


def _time_control_seconds(tc: str) -> int:
    if not tc or tc in ("-", "?", "*"):
        return 999999
    if "/" in tc:
        try:
            parts = tc.split("/")
            return int(parts[1]) * 86400
        except Exception:
            return 86400
    try:
        base_str = tc.split("+")[0]
        inc_str = tc.split("+")[1] if "+" in tc else "0"
        return int(base_str) + 40 * int(inc_str)
    except Exception:
        return 999999


async def _persist_parsed_games(
    db: AsyncSession,
    user: User,
    parsed_items: Iterable[Dict[str, Any]],
    source: str,
    collection_id: Optional[str] = None,
    user_color: Optional[str] = None,
    tags: Optional[List[str]] = None,
    skip_duplicates: bool = True,
    external_ids: Optional[List[Optional[str]]] = None,
    target_username: Optional[str] = None,
    include_in_analytics: Optional[bool] = None,
    chunk_size: int = 100,
) -> Dict[str, Any]:
    if collection_id:
        col = (
            await db.execute(
                select(Collection).where(Collection.id == collection_id, Collection.user_id == user.id)
            )
        ).scalar_one_or_none()
        if not col:
            raise HTTPException(status_code=404, detail="Collection not found")

    existing_hashes = set(
        (
            await db.execute(select(Game.dedup_hash).where(Game.user_id == user.id))
        ).scalars().all()
    )

    sample_games: List[GameSummaryResponse] = []
    imported_count = 0
    duplicates_skipped = 0
    invalid_skipped = 0
    batch_pending = 0
    tu = target_username.strip().lower() if target_username else None

    for idx, item in enumerate(parsed_items):
        dhash = item["dedup_hash"]
        # A game is considered invalid if it has no moves (ply_count == 0)
        is_invalid = item["ply_count"] == 0
        if skip_duplicates and dhash in existing_hashes:
            duplicates_skipped += 1
            continue
        elif is_invalid:
            invalid_skipped += 1
            continue
        existing_hashes.add(dhash)

        inferred_color = user_color
        if not inferred_color and tu:
            if item["white_player"].strip().lower() == tu:
                inferred_color = "white"
            elif item["black_player"].strip().lower() == tu:
                inferred_color = "black"

        ext_id = external_ids[idx] if external_ids and idx < len(external_ids) else None
        effective_inc = (
            include_in_analytics
            if include_in_analytics is not None
            else (source not in ("engine_vs_engine", "bot", "vs_engine", "opening_bot"))
        )
        game = Game(
            user_id=user.id,
            collection_id=(collection_id.strip() if collection_id and collection_id.strip() else None),
            source=source,
            external_id=ext_id,
            dedup_hash=dhash,
            white_player=item["white_player"],
            black_player=item["black_player"],
            white_elo=item["white_elo"],
            black_elo=item["black_elo"],
            result=item["result"],
            event=item["event"],
            site=item["site"],
            date_played=item["date_played"],
            time_control=item["time_control"],
            time_class=item["time_class"],
            eco=item["eco"],
            opening_name=item["opening_name"],
            user_color=inferred_color,
            initial_fen=item["initial_fen"],
            pgn=item["pgn"],
            moves_json=item["moves"],
            headers_json=item["headers"],
            tags=tags or [],
            ply_count=item["ply_count"],
            include_in_analytics=effective_inc,
        )
        db.add(game)
        await db.flush()

        # Index positions for Opening Explorer, Similarity & Recurring Position Search
        moves = item["moves"]
        epds = item["epds"]
        positions_to_add = []
        if epds:
            positions_to_add.append(
                GamePosition(
                    game_id=game.id,
                    user_id=user.id,
                    ply=0,
                    epd=epds[0],
                    san=None,
                    next_san=moves[0]["san"] if moves else None,
                    result=game.result,
                )
            )
        for m_idx, m in enumerate(moves):
            next_san = moves[m_idx + 1]["san"] if m_idx + 1 < len(moves) else None
            positions_to_add.append(
                GamePosition(
                    game_id=game.id,
                    user_id=user.id,
                    ply=m["ply"],
                    epd=m["epd_after"],
                    san=m["san"],
                    next_san=next_san,
                    result=game.result,
                )
            )
        db.add_all(positions_to_add)
        imported_count += 1
        batch_pending += 1

        if len(sample_games) < 50:
            await db.refresh(game)
            sample_games.append(GameSummaryResponse.model_validate(game))

        if batch_pending >= chunk_size:
            await db.commit()
            batch_pending = 0

    await db.commit()

    return {
        "imported_count": imported_count,
        "duplicates_skipped": duplicates_skipped,
        "invalid_skipped": invalid_skipped,
        "games": sample_games,
    }


@router.get("", response_model=List[GameSummaryResponse])
async def list_games(
    response: Response,
    q: Optional[str] = Query(default=None),
    collection_id: Optional[str] = Query(default=None),
    eco: Optional[str] = Query(default=None),
    result: Optional[str] = Query(default=None),
    time_class: Optional[str] = Query(default=None),
    source: Optional[str] = Query(default=None),
    reviewed_only: bool = Query(default=False),
    tag: Optional[str] = Query(default=None),
    sort_by: Literal["created_at", "date_played", "time_control", "white_player", "black_player", "accuracy"] = Query(default="created_at"),
    sort_dir: Literal["asc", "desc"] = Query(default="desc"),
    limit: int = Query(default=10000, ge=1, le=10000),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    conditions = [Game.user_id == current_user.id]
    if collection_id:
        conditions.append(Game.collection_id == collection_id)
    if eco:
        conditions.append(Game.eco.ilike(f"{eco.strip()}%"))
    if result:
        conditions.append(Game.result == result)
    if time_class and time_class != "all":
        conditions.append(Game.time_class == time_class)
    if source and source != "all":
        if source == "bot":
            conditions.append(Game.source.in_(["bot", "vs_engine", "engine_vs_engine", "opening_bot"]))
        else:
            conditions.append(Game.source == source)
    if reviewed_only:
        conditions.append(Game.is_reviewed.is_(True))
    if q:
        pattern = f"%{q.strip()}%"
        conditions.append(
            or_(
                Game.white_player.ilike(pattern),
                Game.black_player.ilike(pattern),
                Game.opening_name.ilike(pattern),
                Game.event.ilike(pattern),
                Game.eco.ilike(pattern),
            )
        )

    order_col = Game.created_at
    if sort_by == "date_played":
        order_col = Game.date_played
    elif sort_by == "white_player":
        order_col = Game.white_player
    elif sort_by == "black_player":
        order_col = Game.black_player
    elif sort_by == "accuracy":
        order_col = Game.white_accuracy

    stmt = select(Game).where(and_(*conditions))
    if sort_by == "time_control":
        games = list((await db.execute(stmt)).scalars().all())
        games.sort(
            key=lambda g: _time_control_seconds(g.time_control),
            reverse=(sort_dir == "desc"),
        )
        if tag:
            games = [g for g in games if tag in (g.tags or [])]
        response.headers["X-Total-Count"] = str(len(games))
        games = games[offset : offset + limit]
    else:
        stmt = stmt.order_by(order_col.asc() if sort_dir == "asc" else order_col.desc(), Game.created_at.desc())
        if not tag:
            stmt = stmt.offset(offset).limit(limit)
        games = list((await db.execute(stmt)).scalars().all())
        if tag:
            games = [g for g in games if tag in (g.tags or [])]
            response.headers["X-Total-Count"] = str(len(games))
            games = games[offset : offset + limit]
        else:
            response.headers["X-Total-Count"] = str(len(games))

    return [GameSummaryResponse.model_validate(g) for g in games]


@router.post("/import/pgn-paste", status_code=status.HTTP_201_CREATED)
async def import_pgn_paste(
    payload: PgnPasteImport,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    parsed = parse_pgn_games(payload.pgn)
    if not parsed:
        raise HTTPException(status_code=400, detail="No valid chess games found in PGN")
    return await _persist_parsed_games(
        db=db,
        user=current_user,
        parsed_items=parsed,
        source=payload.source or "pgn_paste",
        collection_id=payload.collection_id,
        user_color=payload.user_color,
        tags=payload.tags,
        skip_duplicates=payload.skip_duplicates,
        include_in_analytics=payload.include_in_analytics,
    )


@router.post("/import/pgn-upload", status_code=status.HTTP_201_CREATED)
async def import_pgn_upload(
    file: UploadFile = File(...),
    collection_id: Optional[str] = Form(default=None),
    skip_duplicates: bool = Form(default=True),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    raw = await file.read()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("latin-1", errors="ignore")

    parsed = parse_pgn_games(text, max_games=5000)
    if not parsed:
        raise HTTPException(status_code=400, detail="Uploaded PGN file contains no valid games")
    return await _persist_parsed_games(
        db=db,
        user=current_user,
        parsed_items=parsed,
        source="pgn_upload",
        collection_id=collection_id or None,
        skip_duplicates=skip_duplicates,
    )


async def _stream_persist_games(
    db: AsyncSession,
    user: User,
    parsed_iter: Iterable[Dict[str, Any]],
    source: str,
    collection_id: Optional[str] = None,
    skip_duplicates: bool = True,
    target_username: Optional[str] = None,
):
    if collection_id:
        col = (
            await db.execute(
                select(Collection).where(Collection.id == collection_id, Collection.user_id == user.id)
            )
        ).scalar_one_or_none()
        if not col:
            yield json.dumps({"type": "error", "detail": "Collection not found"}) + "\n"
            return

    existing_hashes = set(
        (
            await db.execute(select(Game.dedup_hash).where(Game.user_id == user.id))
        ).scalars().all()
    )

    imported_count = 0
    duplicates_skipped = 0
    invalid_skipped = 0
    processed = 0
    first_game_id: Optional[str] = None
    batch_pending = 0
    tu = target_username.strip().lower() if target_username else None

    for item in parsed_iter:
        processed += 1
        dhash = item["dedup_hash"]
        # A game is considered "invalid" if it has no moves or was truncated
        # due to encountering an illegal move (ply_count == 0 or missing key moves)
        is_invalid = item["ply_count"] == 0 or not item.get("moves")
        if skip_duplicates and dhash in existing_hashes:
            duplicates_skipped += 1
        elif is_invalid:
            invalid_skipped += 1
        else:
            existing_hashes.add(dhash)
            inferred_color = None
            if tu:
                if item["white_player"].strip().lower() == tu:
                    inferred_color = "white"
                elif item["black_player"].strip().lower() == tu:
                    inferred_color = "black"

            game = Game(
                user_id=user.id,
                collection_id=(collection_id.strip() if collection_id and collection_id.strip() else None),
                source=source,
                external_id=item.get("external_id"),
                dedup_hash=dhash,
                white_player=item["white_player"],
                black_player=item["black_player"],
                white_elo=item["white_elo"],
                black_elo=item["black_elo"],
                result=item["result"],
                event=item["event"],
                site=item["site"],
                date_played=item["date_played"],
                time_control=item["time_control"],
                time_class=item["time_class"],
                eco=item["eco"],
                opening_name=item["opening_name"],
                user_color=inferred_color,
                initial_fen=item["initial_fen"],
                pgn=item["pgn"],
                moves_json=item["moves"],
                headers_json=item["headers"],
                tags=[],
                ply_count=item["ply_count"],
            )
            db.add(game)
            await db.flush()
            if not first_game_id:
                first_game_id = game.id

            moves = item["moves"]
            epds = item["epds"]
            positions_to_add = []
            if epds:
                positions_to_add.append(
                    GamePosition(
                        game_id=game.id,
                        user_id=user.id,
                        ply=0,
                        epd=epds[0],
                        san=None,
                        next_san=moves[0]["san"] if moves else None,
                        result=game.result,
                    )
                )
            for m_idx, m in enumerate(moves):
                next_san = moves[m_idx + 1]["san"] if m_idx + 1 < len(moves) else None
                positions_to_add.append(
                    GamePosition(
                        game_id=game.id,
                        user_id=user.id,
                        ply=m["ply"],
                        epd=m["epd_after"],
                        san=m["san"],
                        next_san=next_san,
                        result=game.result,
                    )
                )
            db.add_all(positions_to_add)
            imported_count += 1
            batch_pending += 1

        if batch_pending >= 50 or processed % 50 == 0:
            await db.commit()
            batch_pending = 0
            yield json.dumps({
                "type": "progress",
                "processed": processed,
                "imported": imported_count,
                "skipped": duplicates_skipped,
                "invalid": invalid_skipped,
            }) + "\n"

    await db.commit()
    yield json.dumps({
        "type": "done",
        "processed": processed,
        "imported_count": imported_count,
        "duplicates_skipped": duplicates_skipped,
        "invalid_skipped": invalid_skipped,
        "games": [{"id": first_game_id}] if first_game_id else [],
    }) + "\n"


@router.post("/import/pgn-upload-stream")
async def import_pgn_upload_stream(
    file: UploadFile = File(...),
    collection_id: Optional[str] = Form(default=None),
    skip_duplicates: bool = Form(default=True),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    raw = await file.read()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("latin-1", errors="ignore")

    async def gen():
        yield json.dumps({"type": "status", "message": "Parsing PGN archive (up to 5,000 games)..."}) + "\n"
        async for chunk in _stream_persist_games(
            db=db,
            user=current_user,
            parsed_iter=iter_parse_pgn_games(text, max_games=5000),
            source="pgn_upload",
            collection_id=collection_id or None,
            skip_duplicates=skip_duplicates,
        ):
            yield chunk

    return StreamingResponse(gen(), media_type="application/x-ndjson")


@router.post("/import/fen", status_code=status.HTTP_201_CREATED)
async def import_fen(
    payload: FenImportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        item = build_game_from_fen(
            fen=payload.fen,
            white_player=payload.white_player,
            black_player=payload.black_player,
            event=payload.event,
            moves_san=payload.moves_san,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN or move sequence: {exc}")

    return await _persist_parsed_games(
        db=db,
        user=current_user,
        parsed_items=[item],
        source=payload.source,
        collection_id=payload.collection_id,
        user_color=payload.user_color,
        tags=payload.tags,
        skip_duplicates=False,
    )


@router.post("/import/chesscom", status_code=status.HTTP_201_CREATED)
async def import_chesscom(
    payload: ExternalImportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        raw_games = await fetch_chesscom_games(
            username=payload.username,
            max_games=payload.max_games,
            year=payload.year,
            month=payload.month,
            months_back=payload.months_back,
        )
    except ImporterError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    parsed_items = []
    ext_ids = []
    for rg in raw_games:
        parsed = parse_pgn_games(rg["pgn"], max_games=1)
        if parsed:
            parsed[0]["time_class"] = rg.get("time_class") or parsed[0]["time_class"]
            parsed_items.append(parsed[0])
            ext_ids.append(rg.get("external_id"))

    if not parsed_items:
        return {"imported_count": 0, "duplicates_skipped": 0, "games": []}

    current_user.chesscom_username = payload.username.strip()
    return await _persist_parsed_games(
        db=db,
        user=current_user,
        parsed_items=parsed_items,
        source="chesscom",
        collection_id=payload.collection_id,
        skip_duplicates=payload.skip_duplicates,
        external_ids=ext_ids,
        target_username=payload.username,
    )


@router.post("/import/chesscom-stream")
async def import_chesscom_stream(
    payload: ExternalImportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    async def gen():
        yield json.dumps({"type": "status", "message": f"Fetching Chess.com games for {payload.username}..."}) + "\n"
        existing_ext_ids: set[str] = set()
        if payload.skip_duplicates:
            rows = (
                await db.execute(
                    select(Game.external_id).where(
                        Game.user_id == current_user.id, Game.external_id.is_not(None)
                    )
                )
            ).scalars().all()
            existing_ext_ids = {r for r in rows if r}
        try:
            raw_games = await fetch_chesscom_games(
                username=payload.username,
                max_games=payload.max_games,
                year=payload.year,
                month=payload.month,
                months_back=payload.months_back,
                skip_external_ids=existing_ext_ids,
            )
        except ImporterError as exc:
            yield json.dumps({"type": "error", "detail": str(exc)}) + "\n"
            return

        current_user.chesscom_username = payload.username.strip()

        def _iter():
            for rg in raw_games:
                parsed = parse_pgn_games(rg["pgn"], max_games=1)
                if parsed:
                    parsed[0]["time_class"] = rg.get("time_class") or parsed[0]["time_class"]
                    parsed[0]["external_id"] = rg.get("external_id")
                    yield parsed[0]

        yield json.dumps({"type": "status", "message": f"Fetched {len(raw_games)} games. Importing..."}) + "\n"
        async for chunk in _stream_persist_games(
            db=db,
            user=current_user,
            parsed_iter=_iter(),
            source="chesscom",
            collection_id=payload.collection_id,
            skip_duplicates=payload.skip_duplicates,
            target_username=payload.username,
        ):
            yield chunk

    return StreamingResponse(gen(), media_type="application/x-ndjson")


@router.post("/import/lichess", status_code=status.HTTP_201_CREATED)
async def import_lichess(
    payload: ExternalImportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        raw_games = await fetch_lichess_games(
            username=payload.username,
            max_games=payload.max_games,
            perf_type=payload.perf_type,
            rated=payload.rated,
            color=payload.color,
        )
    except ImporterError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    parsed_items = []
    ext_ids = []
    for rg in raw_games:
        parsed = parse_pgn_games(rg["pgn"], max_games=1)
        if parsed:
            parsed[0]["time_class"] = rg.get("time_class") or parsed[0]["time_class"]
            parsed_items.append(parsed[0])
            ext_ids.append(rg.get("external_id"))

    if not parsed_items:
        return {"imported_count": 0, "duplicates_skipped": 0, "games": []}

    current_user.lichess_username = payload.username.strip()
    return await _persist_parsed_games(
        db=db,
        user=current_user,
        parsed_items=parsed_items,
        source="lichess",
        collection_id=payload.collection_id,
        skip_duplicates=payload.skip_duplicates,
        external_ids=ext_ids,
        target_username=payload.username,
    )


@router.post("/import/lichess-stream")
async def import_lichess_stream(
    payload: ExternalImportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    async def gen():
        yield json.dumps({"type": "status", "message": f"Streaming Lichess games for {payload.username}..."}) + "\n"
        existing_ext_ids: set[str] = set()
        if payload.skip_duplicates:
            rows = (
                await db.execute(
                    select(Game.external_id).where(
                        Game.user_id == current_user.id, Game.external_id.is_not(None)
                    )
                )
            ).scalars().all()
            existing_ext_ids = {r for r in rows if r}
        try:
            raw_games = await fetch_lichess_games(
                username=payload.username,
                max_games=payload.max_games,
                perf_type=payload.perf_type,
                rated=payload.rated,
                color=payload.color,
                skip_external_ids=existing_ext_ids,
            )
        except ImporterError as exc:
            yield json.dumps({"type": "error", "detail": str(exc)}) + "\n"
            return

        current_user.lichess_username = payload.username.strip()

        def _iter():
            for rg in raw_games:
                parsed = parse_pgn_games(rg["pgn"], max_games=1)
                if parsed:
                    parsed[0]["time_class"] = rg.get("time_class") or parsed[0]["time_class"]
                    parsed[0]["external_id"] = rg.get("external_id")
                    yield parsed[0]

        yield json.dumps({"type": "status", "message": f"Fetched {len(raw_games)} games. Importing..."}) + "\n"
        async for chunk in _stream_persist_games(
            db=db,
            user=current_user,
            parsed_iter=_iter(),
            source="lichess",
            collection_id=payload.collection_id,
            skip_duplicates=payload.skip_duplicates,
            target_username=payload.username,
        ):
            yield chunk

    return StreamingResponse(gen(), media_type="application/x-ndjson")


@router.get("/shared/{slug}")
async def get_shared_game(slug: str, db: AsyncSession = Depends(get_db)):
    game = (
        await db.execute(
            select(Game).where(Game.share_slug == slug, Game.is_public.is_(True))
        )
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Shared analysis not found or is private")

    review = (
        await db.execute(select(GameReview).where(GameReview.game_id == game.id))
    ).scalar_one_or_none()
    variations = (
        await db.execute(select(GameVariation).where(GameVariation.game_id == game.id))
    ).scalars().all()

    return {
        "game": GameDetailResponse.model_validate(game),
        "review": {
            "engine_name": review.engine_name,
            "depth": review.depth,
            "summary": review.summary_json,
            "moves_analysis": review.moves_analysis_json,
        } if review else None,
        "variations": [
            {"id": v.id, "name": v.name, "tree_json": v.tree_json, "notes": v.notes}
            for v in variations
        ],
    }


@router.get("/{game_id}", response_model=GameDetailResponse)
async def get_game(
    game_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    return GameDetailResponse.model_validate(game)


@router.get("/{game_id}/export/pgn")
async def export_game_pgn(
    game_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    filename = f"chesslab-{game.id[:8]}.pgn"
    return Response(
        content=game.pgn,
        media_type="application/x-chess-pgn",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.patch("/{game_id}", response_model=GameDetailResponse)
async def update_game(
    game_id: str,
    payload: GameUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if payload.collection_id is not None:
        if payload.collection_id == "":
            game.collection_id = None
        else:
            col = (
                await db.execute(
                    select(Collection).where(
                        Collection.id == payload.collection_id, Collection.user_id == current_user.id
                    )
                )
            ).scalar_one_or_none()
            if not col:
                raise HTTPException(status_code=404, detail="Collection not found")
            game.collection_id = col.id

    for field in ("white_player", "black_player", "event", "result", "user_color", "notes"):
        val = getattr(payload, field)
        if val is not None:
            setattr(game, field, val)
    if payload.tags is not None:
        game.tags = payload.tags
    if payload.pgn is not None:
        parsed = parse_pgn_games(payload.pgn, max_games=1)
        if parsed:
            p = parsed[0]
            game.pgn = p["pgn"]
            game.moves_json = p["moves"]
            game.ply_count = p["ply_count"]
    if payload.is_public is not None:
        game.is_public = payload.is_public
        if payload.is_public and not game.share_slug:
            game.share_slug = secrets.token_urlsafe(10)
    if payload.include_in_analytics is not None:
        game.include_in_analytics = False if game.source == "engine_vs_engine" else payload.include_in_analytics

    await db.commit()
    await db.refresh(game)
    return GameDetailResponse.model_validate(game)


@router.post("/analytics-bulk")
async def bulk_toggle_analytics(
    payload: AnalyticsBulkUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Game).where(Game.user_id == current_user.id, Game.id.in_(payload.game_ids))
    games = list((await db.execute(stmt)).scalars().all())
    updated = 0
    for g in games:
        if g.source == "engine_vs_engine":
            g.include_in_analytics = False
        else:
            g.include_in_analytics = payload.include_in_analytics
        updated += 1
    await db.commit()
    return {"updated": updated}


@router.delete("/{game_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_game(
    game_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    await db.delete(game)
    await db.commit()
