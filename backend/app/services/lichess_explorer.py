"""Lichess Opening Explorer API Client with SQLite Caching & Local TSV Fallback.

Uses https://explorer.lichess.org/masters and https://explorer.lichess.org/lichess
to fetch deep opening continuations (10-20+ moves deep) with real game counts
and win/draw/loss percentages. Falls back gracefully on 401/429/offline.
"""
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
import chess
import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.explorer_cache import OpeningExplorerCache
from app.services.opening_book import (
    get_book_continuations,
    get_opening_by_epd,
    get_ranked_book_continuations,
)

CACHE_TTL_DAYS = 7


def _normalize_pct(white: int, draws: int, black: int) -> tuple[float, float, float]:
    total = white + draws + black
    if total <= 0:
        return 0.0, 0.0, 0.0
    return (
        round(100.0 * white / total, 1),
        round(100.0 * draws / total, 1),
        round(100.0 * black / total, 1),
    )


def _local_tsv_fallback(
    board: chess.Board,
    source: str,
    reason: str,
) -> Dict[str, Any]:
    epd = board.epd()
    entry = get_opening_by_epd(epd)
    ranked_book = get_ranked_book_continuations(board.fen())
    moves: List[Dict[str, Any]] = []
    for item in ranked_book:
        san = str(item["san"])
        try:
            mv = board.parse_san(san)
        except ValueError:
            continue
        next_board = board.copy()
        next_board.push(mv)
        next_entry = get_opening_by_epd(next_board.epd())
        moves.append({
            "uci": mv.uci(),
            "san": san,
            "white": 0,
            "draws": 0,
            "black": 0,
            "total": 0,
            "white_pct": 0.0,
            "draw_pct": 0.0,
            "black_pct": 0.0,
            "popularity_pct": item["popularity_pct"],
            "is_book_estimate": True,
            "average_rating": None,
            "opening": (
                {"eco": next_entry.eco, "name": next_entry.name}
                if next_entry
                else None
            ),
            "is_book": True,
        })

    return {
        "source": "local_tsv_fallback",
        "requested_source": source,
        "fallback_used": True,
        "cached": False,
        "status_note": f"{reason} · book estimate",
        "fen": board.fen(),
        "epd": epd,
        "eco": entry.eco if entry else None,
        "opening_name": entry.name if entry else None,
        "total_games": 0,
        "white_wins": 0,
        "draws": 0,
        "black_wins": 0,
        "white_pct": 0.0,
        "draw_pct": 0.0,
        "black_pct": 0.0,
        "moves": moves,
        "top_games": [],
    }


def _normalize_lichess_payload(
    board: chess.Board,
    raw: Dict[str, Any],
    source: str,
    cached: bool,
    status_note: str,
) -> Dict[str, Any]:
    epd = board.epd()
    local_entry = get_opening_by_epd(epd)
    lich_opening = raw.get("opening") or {}
    eco = lich_opening.get("eco") or (local_entry.eco if local_entry else None)
    opening_name = lich_opening.get("name") or (local_entry.name if local_entry else None)

    white_wins = int(raw.get("white") or 0)
    draws = int(raw.get("draws") or 0)
    black_wins = int(raw.get("black") or 0)
    total_games = white_wins + draws + black_wins
    w_pct, d_pct, b_pct = _normalize_pct(white_wins, draws, black_wins)

    book_set = set(get_book_continuations(epd))
    moves: List[Dict[str, Any]] = []
    for m in raw.get("moves") or []:
        san = m.get("san")
        uci = m.get("uci")
        if not san and uci:
            try:
                mv = chess.Move.from_uci(uci)
                if mv in board.legal_moves:
                    san = board.san(mv)
            except ValueError:
                continue
        if not san:
            continue
        mw = int(m.get("white") or 0)
        md = int(m.get("draws") or 0)
        mb = int(m.get("black") or 0)
        mtotal = mw + md + mb
        mw_pct, md_pct, mb_pct = _normalize_pct(mw, md, mb)
        moves.append({
            "uci": uci or "",
            "san": san,
            "white": mw,
            "draws": md,
            "black": mb,
            "total": mtotal,
            "white_pct": mw_pct,
            "draw_pct": md_pct,
            "black_pct": mb_pct,
            "average_rating": m.get("averageRating"),
            "opening": m.get("opening"),
            "is_book": san in book_set,
        })

    # Merge any local TSV book moves not returned in Lichess top-N
    seen_sans = {m["san"] for m in moves}
    for b_san in sorted(book_set):
        if b_san not in seen_sans:
            try:
                mv = board.parse_san(b_san)
                moves.append({
                    "uci": mv.uci(),
                    "san": b_san,
                    "white": 0,
                    "draws": 0,
                    "black": 0,
                    "total": 0,
                    "white_pct": 0.0,
                    "draw_pct": 0.0,
                    "black_pct": 0.0,
                    "average_rating": None,
                    "opening": None,
                    "is_book": True,
                })
            except ValueError:
                continue

    top_games = []
    for g in (raw.get("topGames") or raw.get("recentGames") or [])[:5]:
        top_games.append({
            "id": g.get("id"),
            "white": (g.get("white") or {}).get("name"),
            "white_rating": (g.get("white") or {}).get("rating"),
            "black": (g.get("black") or {}).get("name"),
            "black_rating": (g.get("black") or {}).get("rating"),
            "winner": g.get("winner"),
            "year": g.get("year"),
        })

    return {
        "source": f"lichess_{source}",
        "requested_source": source,
        "fallback_used": False,
        "cached": cached,
        "status_note": status_note,
        "fen": board.fen(),
        "epd": epd,
        "eco": eco,
        "opening_name": opening_name,
        "total_games": total_games,
        "white_wins": white_wins,
        "draws": draws,
        "black_wins": black_wins,
        "white_pct": w_pct,
        "draw_pct": d_pct,
        "black_pct": b_pct,
        "moves": moves,
        "top_games": top_games,
    }


async def fetch_lichess_explorer(
    db: AsyncSession,
    fen: str,
    source: str = "masters",
    ratings: Optional[str] = None,
    speeds: Optional[str] = None,
    moves_limit: int = 12,
) -> Dict[str, Any]:
    """Query Lichess Opening Explorer (/masters or /lichess) with SQLite cache + fallback."""
    board = chess.Board(fen)
    epd = board.epd()
    clean_source = "lichess" if source == "lichess" else "masters"
    ratings_key = ratings or ("1800,2000,2200,2500" if clean_source == "lichess" else "")
    speeds_key = speeds or ("blitz,rapid,classical" if clean_source == "lichess" else "")
    cache_key = f"{clean_source}:{epd}:{ratings_key}:{speeds_key}"

    now = datetime.now(timezone.utc)
    cached_row = (
        await db.execute(
            select(OpeningExplorerCache).where(OpeningExplorerCache.cache_key == cache_key)
        )
    ).scalar_one_or_none()

    if cached_row and cached_row.updated_at:
        updated = cached_row.updated_at
        if updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        if now - updated < timedelta(days=CACHE_TTL_DAYS):
            return _normalize_lichess_payload(
                board=board,
                raw=cached_row.payload_json,
                source=clean_source,
                cached=True,
                status_note=f"Cached Lichess {clean_source.title()} data",
            )

    settings = get_settings()
    base = settings.lichess_explorer_url.rstrip("/")
    url = f"{base}/{clean_source}"
    params: Dict[str, Any] = {
        "fen": board.fen(),
        "moves": moves_limit,
        "topGames": 4 if clean_source == "masters" else 0,
        "recentGames": 4 if clean_source == "lichess" else 0,
    }
    if clean_source == "lichess":
        params["ratings"] = ratings_key
        params["speeds"] = speeds_key

    headers = {
        "Accept": "application/json",
        "User-Agent": settings.chesscom_user_agent,
    }

    error_reason: Optional[str] = None
    try:
        async with httpx.AsyncClient(timeout=6.0, follow_redirects=True) as client:
            resp = await client.get(url, params=params, headers=headers)
            if resp.status_code == 200:
                payload = resp.json()
                if cached_row:
                    cached_row.payload_json = payload
                    cached_row.fen = board.fen()
                    cached_row.updated_at = now
                else:
                    db.add(
                        OpeningExplorerCache(
                            cache_key=cache_key,
                            source=clean_source,
                            epd=epd,
                            fen=board.fen(),
                            payload_json=payload,
                        )
                    )
                await db.commit()
                return _normalize_lichess_payload(
                    board=board,
                    raw=payload,
                    source=clean_source,
                    cached=False,
                    status_note=f"Live Lichess {clean_source.title()} Explorer",
                )
            elif resp.status_code in (401, 403):
                error_reason = f"Lichess Explorer returned HTTP {resp.status_code} — using local ECO tree fallback."
            elif resp.status_code == 429:
                error_reason = "Lichess Explorer rate-limited (HTTP 429) — using local ECO tree fallback."
            else:
                error_reason = f"Lichess Explorer unavailable (HTTP {resp.status_code}) — using local ECO tree fallback."
    except Exception:
        error_reason = "Offline or Lichess Explorer unreachable — using local ECO tree fallback."

    if cached_row:
        return _normalize_lichess_payload(
            board=board,
            raw=cached_row.payload_json,
            source=clean_source,
            cached=True,
            status_note=f"{error_reason} (served stale cache)",
        )

    return _local_tsv_fallback(board=board, source=clean_source, reason=error_reason or "Local ECO tree fallback")


async def fetch_lichess_deep_line(
    db: AsyncSession,
    fen: str,
    source: str = "masters",
    steps: int = 10,
) -> Dict[str, Any]:
    """Walk top continuations from `fen` up to `steps` plies deep (10-20+ moves total)."""
    board = chess.Board(fen)
    nodes: List[Dict[str, Any]] = []
    source_used = f"lichess_{source}"
    fallback_used = False

    for _ in range(max(1, min(steps, 16))):
        if board.is_game_over():
            break
        res = await fetch_lichess_explorer(db=db, fen=board.fen(), source=source, moves_limit=6)
        if res.get("fallback_used"):
            fallback_used = True
            source_used = res.get("source", "local_tsv_fallback")
        candidates = res.get("moves") or []
        if not candidates:
            break
        top = candidates[0]
        san = top["san"]
        try:
            mv = board.parse_san(san)
        except ValueError:
            break
        fen_before = board.fen()
        board.push(mv)
        entry = get_opening_by_epd(board.epd())
        nodes.append({
            "san": san,
            "uci": mv.uci(),
            "fen_before": fen_before,
            "fen": board.fen(),
            "epd": board.epd(),
            "total": top.get("total", 0),
            "white_pct": top.get("white_pct", 0.0),
            "draw_pct": top.get("draw_pct", 0.0),
            "black_pct": top.get("black_pct", 0.0),
            "eco": (top.get("opening") or {}).get("eco") or (entry.eco if entry else None),
            "opening_name": (top.get("opening") or {}).get("name") or (entry.name if entry else None),
            "alternatives": candidates[1:5],
        })

    return {
        "start_fen": fen,
        "source": source_used,
        "fallback_used": fallback_used,
        "steps": nodes,
    }
