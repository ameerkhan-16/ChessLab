"""Analytics, Opening Explorer, Position Comparison, Similarity, and Report Services."""
from collections import defaultdict
from typing import Any, Dict, List, Optional
import chess
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.game import Game, GamePosition
from app.models.review import GameReview
from app.services.chess_parser import extract_position_facts
from app.services.opening_book import get_book_continuations, get_opening_by_epd, list_eco_catalog


ALL_CLASSIFICATIONS = (
    "brilliant",
    "great",
    "best",
    "excellent",
    "good",
    "book",
    "inaccuracy",
    "missed_win",
    "mistake",
    "blunder",
)


def _game_chronological_key(g: Game) -> tuple[str, str, str]:
    headers = g.headers_json or {}
    date_str = (headers.get("UTCDate") or g.date_played or "0000.00.00").strip()
    if "?" in date_str:
        date_str = "0000.00.00"
    time_str = (
        headers.get("UTCTime")
        or headers.get("StartTime")
        or headers.get("EndTime")
        or "00:00:00"
    ).strip()
    created_iso = g.created_at.isoformat() if g.created_at else ""
    return (date_str, time_str, created_iso)


def _infer_user_side(game: Game, usernames: set[str]) -> Optional[str]:
    if game.user_color in ("white", "black"):
        return game.user_color
    w = game.white_player.strip().lower()
    b = game.black_player.strip().lower()
    if w in usernames and b not in usernames:
        return "white"
    if b in usernames and w not in usernames:
        return "black"
    if w in usernames:
        return "white"
    return None


def _outcome_for_side(result: str, side: Optional[str]) -> str:
    if result == "1/2-1/2":
        return "draw"
    if side == "white":
        return "win" if result == "1-0" else "loss" if result == "0-1" else "unknown"
    if side == "black":
        return "win" if result == "0-1" else "loss" if result == "1-0" else "unknown"
    return "unknown"


def _normalize_player_name(name: Optional[str]) -> str:
    return (name or "").strip().lower()


def _find_primary_player(
    all_user_games: List["Game"],
    known_usernames: List[str],
    all_player_counts: Dict[str, Dict[str, Any]],
) -> Optional[str]:
    """Detect the primary player's normalized name.

    First check known usernames (profile/signed-in account) in order;
    if one matches a player in the games, use it. Otherwise use the most frequent player.
    """
    # 1) Known username matching a player name in any game (preserve order)
    seen = set()
    for u in known_usernames:
        u_clean = (u or "").strip().lower()
        if not u_clean or u_clean in seen:
            continue
        seen.add(u_clean)
        for g in all_user_games:
            if u_clean in (_normalize_player_name(g.white_player), _normalize_player_name(g.black_player)):
                return u_clean
    # 2) Most frequent player across games
    if not all_player_counts:
        return None
    max_count = max(v["count"] for v in all_player_counts.values())
    candidates = [k for k, v in all_player_counts.items() if v["count"] == max_count]
    if not candidates:
        return None
    return sorted(candidates)[0]


async def compute_player_analytics(
    db: AsyncSession,
    user_id: str,
    known_usernames: List[str],
    time_class: Optional[str] = None,
    color_filter: Optional[str] = None,
    player_filter: Optional[str] = None,
) -> Dict[str, Any]:
    usernames = {u.strip().lower() for u in known_usernames if u and u.strip()}
    target_player = player_filter.strip().lower() if player_filter and player_filter.strip() else None
    if target_player:
        usernames = {target_player}

    all_user_games = list(
        (await db.execute(select(Game).where(Game.user_id == user_id))).scalars().all()
    )
    all_user_games.sort(key=_game_chronological_key)

    # Collect primary account frequency (do NOT clutter dropdown with random opponents)
    base_usernames = {u.strip().lower() for u in known_usernames if u and u.strip()}
    all_player_counts: Dict[str, Dict[str, Any]] = {}
    primary_player_counts: Dict[str, Dict[str, Any]] = {}
    human_games_count = 0
    excluded_count = 0
    engine_vs_engine_excluded = 0
    analytics_games_catalog: List[Dict[str, Any]] = []

    for g in reversed(all_user_games):
        is_eve = g.source == "engine_vs_engine"
        is_bot = g.source in ("bot", "vs_engine", "opening_bot")
        if is_eve:
            engine_vs_engine_excluded += 1
        elif not g.include_in_analytics:
            excluded_count += 1
        if not is_eve:
            if not is_bot:
                human_games_count += 1
                for color_key, pname in (("white", g.white_player), ("black", g.black_player)):
                    clean = (pname or "").strip()
                    if not clean or clean in ("White", "Black", "?", "-"):
                        continue
                    low = clean.lower()
                    if low not in all_player_counts:
                        all_player_counts[low] = {"name": clean, "count": 0}
                    all_player_counts[low]["count"] += 1

                    is_primary_match = (low in base_usernames) or (g.user_color == color_key)
                    if is_primary_match:
                        if low not in primary_player_counts:
                            primary_player_counts[low] = {"name": clean, "count": 0}
                        primary_player_counts[low]["count"] += 1

            analytics_games_catalog.append({
                "id": g.id,
                "white_player": g.white_player,
                "black_player": g.black_player,
                "date_played": g.date_played,
                "result": g.result,
                "source": g.source,
                "time_class": g.time_class,
                "include_in_analytics": bool(g.include_in_analytics),
                "is_reviewed": bool(g.is_reviewed),
            })

    if primary_player_counts:
        available_players = sorted(
            primary_player_counts.values(),
            key=lambda x: (-x["count"], x["name"].lower()),
        )[:10]
    else:
        threshold = max(2, int(human_games_count * 0.25)) if human_games_count else 1
        dominant = [v for v in all_player_counts.values() if v["count"] >= threshold]
        available_players = sorted(
            dominant or list(all_player_counts.values())[:2],
            key=lambda x: (-x["count"], x["name"].lower()),
        )[:3]

    # Auto mode: detect the primary player so only games where that player
    # is playing are counted (same rules as manually selecting that player).
    if target_player is None:
        main_player = _find_primary_player(all_user_games, known_usernames, all_player_counts)
        if main_player:
            target_player = main_player
            usernames = {target_player}

    games = [
        g
        for g in all_user_games
        if g.source != "engine_vs_engine"
        and g.include_in_analytics
        and (not time_class or time_class == "all" or g.time_class == time_class)
    ]

    reviews_stmt = select(GameReview).join(Game, Game.id == GameReview.game_id).where(Game.user_id == user_id)
    reviews_by_game = {r.game_id: r for r in (await db.execute(reviews_stmt)).scalars().all()}

    totals = {"games": 0, "wins": 0, "losses": 0, "draws": 0, "unknown": 0}
    by_color = {
        "white": {"games": 0, "wins": 0, "losses": 0, "draws": 0, "accuracies": [], "acpls": []},
        "black": {"games": 0, "wins": 0, "losses": 0, "draws": 0, "accuracies": [], "acpls": []},
    }
    by_time_class: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"games": 0, "wins": 0, "losses": 0, "draws": 0, "accuracies": []}
    )
    by_opening: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"eco": "", "opening_name": "", "games": 0, "wins": 0, "losses": 0, "draws": 0, "accuracies": []}
    )

    rating_history: List[Dict[str, Any]] = []
    rating_history_by_time_class: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    accuracy_trend: List[Dict[str, Any]] = []
    blunder_stats = {"blunders": 0, "mistakes": 0, "inaccuracies": 0, "missed_wins": 0, "reviewed_games": 0}
    classification_tally: Dict[str, int] = {k: 0 for k in ALL_CLASSIFICATIONS}
    phase_acc_totals = {"opening": [], "middlegame": [], "endgame": []}

    filtered_records = []
    for g in games:
        if target_player:
            w_low = g.white_player.strip().lower()
            b_low = g.black_player.strip().lower()
            if w_low != target_player and b_low != target_player:
                continue
            side = "white" if w_low == target_player else "black"
        else:
            side = _infer_user_side(g, usernames)
        if color_filter in ("white", "black") and side != color_filter:
            continue
        effective_side = side or "white"
        outcome = _outcome_for_side(g.result, effective_side)
        filtered_records.append((g, effective_side, outcome, side is not None))

    for idx, (g, side, outcome, side_confident) in enumerate(filtered_records):
        totals["games"] += 1
        if outcome == "win":
            totals["wins"] += 1
        elif outcome == "loss":
            totals["losses"] += 1
        elif outcome == "draw":
            totals["draws"] += 1
        else:
            totals["unknown"] += 1

        c_bucket = by_color[side]
        c_bucket["games"] += 1
        if outcome in ("win", "loss", "draw"):
            key = "wins" if outcome == "win" else "losses" if outcome == "loss" else "draws"
            c_bucket[key] += 1
            by_time_class[g.time_class][key] += 1
        by_time_class[g.time_class]["games"] += 1

        op_key = f"{g.eco or '???'}|{g.opening_name or 'Unknown Opening'}"
        op_bucket = by_opening[op_key]
        op_bucket["eco"] = g.eco or "—"
        op_bucket["opening_name"] = g.opening_name or "Unknown Opening"
        op_bucket["games"] += 1
        if outcome in ("win", "loss", "draw"):
            op_bucket["wins" if outcome == "win" else "losses" if outcome == "loss" else "draws"] += 1

        elo = (g.white_elo if side == "white" else g.black_elo) if side_confident else None
        if elo:
            headers = g.headers_json or {}
            date_label = (headers.get("UTCDate") or g.date_played or "").strip()
            time_label = (headers.get("UTCTime") or headers.get("StartTime") or "").strip()
            opponent = g.black_player if side == "white" else g.white_player
            pt = {
                "index": len(rating_history) + 1,
                "date": date_label or g.date_played,
                "time": time_label,
                "timestamp_label": f"{date_label} {time_label[:5]}".strip() if time_label else date_label,
                "elo": elo,
                "time_class": g.time_class,
                "source": g.source,
                "color": side,
                "opponent": opponent,
                "result": g.result,
                "outcome": outcome,
                "game_id": g.id,
            }
            rating_history.append(pt)
            tc_list = rating_history_by_time_class[g.time_class]
            tc_list.append({**pt, "index": len(tc_list) + 1})

        acc = g.white_accuracy if side == "white" else g.black_accuracy
        acpl = g.white_acpl if side == "white" else g.black_acpl
        if acc is not None:
            c_bucket["accuracies"].append(acc)
            by_time_class[g.time_class]["accuracies"].append(acc)
            op_bucket["accuracies"].append(acc)
            accuracy_trend.append({
                "index": len(accuracy_trend) + 1,
                "date": g.date_played,
                "accuracy": round(acc, 2),
                "acpl": round(acpl, 2) if acpl is not None else None,
                "color": side,
                "game_id": g.id,
            })
        if acpl is not None:
            c_bucket["acpls"].append(acpl)

        rev = reviews_by_game.get(g.id)
        if rev and rev.summary_json:
            blunder_stats["reviewed_games"] += 1
            cls_map = (rev.summary_json.get("classifications") or {}).get(side, {})
            blunder_stats["blunders"] += cls_map.get("blunder", 0)
            blunder_stats["mistakes"] += cls_map.get("mistake", 0)
            blunder_stats["inaccuracies"] += cls_map.get("inaccuracy", 0)
            blunder_stats["missed_wins"] += cls_map.get("missed_win", 0) + cls_map.get("missed_opportunity", 0)
            for cls_name in ALL_CLASSIFICATIONS:
                val = int(cls_map.get(cls_name, 0) or 0)
                if cls_name == "missed_win":
                    val += int(cls_map.get("missed_opportunity", 0) or 0)
                classification_tally[cls_name] += val

            p_map = (rev.summary_json.get("phase_breakdown") or {}).get(side, {})
            for ph in ("opening", "middlegame", "endgame"):
                ph_info = p_map.get(ph)
                if ph_info and ph_info.get("moves", 0) > 0:
                    phase_acc_totals[ph].append(ph_info["accuracy"])

    def _avg(lst: List[float]) -> Optional[float]:
        return round(sum(lst) / len(lst), 2) if lst else None

    # Historical comparison: recent half vs earlier half
    mid = len(filtered_records) // 2
    def _slice_stats(slice_items):
        if not slice_items:
            return {"games": 0, "win_rate": 0.0, "avg_accuracy": None}
        w = sum(1 for _, _, o, _ in slice_items if o == "win")
        accs = []
        for g, s, _, _ in slice_items:
            val = g.white_accuracy if s == "white" else g.black_accuracy
            if val is not None:
                accs.append(val)
        return {
            "games": len(slice_items),
            "win_rate": round(100.0 * w / len(slice_items), 1),
            "avg_accuracy": _avg(accs),
        }

    historical_comparison = {
        "earlier": _slice_stats(filtered_records[:mid]) if mid > 0 else _slice_stats([]),
        "recent": _slice_stats(filtered_records[mid:]) if mid > 0 else _slice_stats(filtered_records),
    }

    # Weakness detection
    weaknesses: List[Dict[str, Any]] = []
    phase_avgs = {ph: _avg(vals) for ph, vals in phase_acc_totals.items()}
    valid_phases = {k: v for k, v in phase_avgs.items() if v is not None}
    if valid_phases:
        weakest_ph = min(valid_phases, key=lambda k: valid_phases[k])
        if valid_phases[weakest_ph] < 78.0:
            weaknesses.append({
                "area": f"{weakest_ph.title()} Play",
                "metric": f"{valid_phases[weakest_ph]}% avg accuracy",
                "recommendation": f"Focus training on {weakest_ph} positions and review critical moments in that phase.",
            })

    if blunder_stats["reviewed_games"] > 0:
        b_per_game = blunder_stats["blunders"] / blunder_stats["reviewed_games"]
        if b_per_game >= 1.2:
            weaknesses.append({
                "area": "Blunder Prevention",
                "metric": f"{b_per_game:.2f} blunders / reviewed game",
                "recommendation": "Use a pre-move blunder check (checks, captures, threats) and practice personal mistake puzzles.",
            })

    for tc, stats in by_time_class.items():
        if stats["games"] >= 3:
            wr = 100.0 * stats["wins"] / stats["games"]
            if wr < 40.0:
                weaknesses.append({
                    "area": f"{tc.title()} Time Control",
                    "metric": f"{wr:.1f}% win rate over {stats['games']} games",
                    "recommendation": f"Consider slower time controls or time-management drills for {tc}.",
                })

    if by_color["white"]["games"] >= 3 and by_color["black"]["games"] >= 3:
        w_wr = 100.0 * by_color["white"]["wins"] / by_color["white"]["games"]
        b_wr = 100.0 * by_color["black"]["wins"] / by_color["black"]["games"]
        if abs(w_wr - b_wr) >= 15.0:
            weaker = "Black" if b_wr < w_wr else "White"
            weaknesses.append({
                "area": f"Playing as {weaker}",
                "metric": f"White {w_wr:.1f}% vs Black {b_wr:.1f}% win rate",
                "recommendation": f"Build a sharper, more reliable repertoire with {weaker}.",
            })

    opening_rows = sorted(
        [
            {
                "eco": v["eco"],
                "opening_name": v["opening_name"],
                "games": v["games"],
                "wins": v["wins"],
                "losses": v["losses"],
                "draws": v["draws"],
                "win_rate": round(100.0 * v["wins"] / v["games"], 1) if v["games"] else 0.0,
                "avg_accuracy": _avg(v["accuracies"]),
            }
            for v in by_opening.values()
        ],
        key=lambda x: x["games"],
        reverse=True,
    )

    rating_summary = {}
    for tc, pts in rating_history_by_time_class.items():
        if pts:
            elos = [p["elo"] for p in pts]
            rating_summary[tc] = {
                "latest": elos[-1],
                "start": elos[0],
                "peak": max(elos),
                "low": min(elos),
                "delta": elos[-1] - elos[0],
                "games": len(pts),
            }

    # Separate Bot / Engine Games Analytics (never mixed into online human rating/stats)
    bot_games = [g for g in all_user_games if g.source in ("bot", "vs_engine", "opening_bot")]
    bot_totals = {"games": 0, "wins": 0, "draws": 0, "losses": 0, "unknown": 0}
    bot_accs: List[float] = []
    bot_acpls: List[float] = []
    bot_reviewed = 0
    bot_by_color = {
        "white": {"games": 0, "wins": 0, "draws": 0, "losses": 0, "accuracies": []},
        "black": {"games": 0, "wins": 0, "draws": 0, "losses": 0, "accuracies": []},
    }
    by_bot_map: Dict[str, Dict[str, Any]] = {}
    bot_recent: List[Dict[str, Any]] = []

    for bg in bot_games:
        if color_filter in ("white", "black"):
            b_side_raw = _infer_user_side(bg, usernames) or "white"
            if b_side_raw != color_filter:
                continue
        b_side = _infer_user_side(bg, usernames) or "white"
        b_outcome = _outcome_for_side(bg.result, b_side)
        opp_name = (bg.black_player if b_side == "white" else bg.white_player) or "Engine"
        opp_elo = bg.black_elo if b_side == "white" else bg.white_elo

        bot_totals["games"] += 1
        if b_outcome == "win":
            bot_totals["wins"] += 1
        elif b_outcome == "loss":
            bot_totals["losses"] += 1
        elif b_outcome == "draw":
            bot_totals["draws"] += 1
        else:
            bot_totals["unknown"] += 1

        cb = bot_by_color[b_side]
        cb["games"] += 1
        if b_outcome in ("win", "draw", "loss"):
            cb["wins" if b_outcome == "win" else "draws" if b_outcome == "draw" else "losses"] += 1

        b_acc = bg.white_accuracy if b_side == "white" else bg.black_accuracy
        b_acpl = bg.white_acpl if b_side == "white" else bg.black_acpl
        if b_acc is not None:
            bot_accs.append(b_acc)
            cb["accuracies"].append(b_acc)
        if b_acpl is not None:
            bot_acpls.append(b_acpl)
        if bg.is_reviewed:
            bot_reviewed += 1

        entry = by_bot_map.setdefault(
            opp_name,
            {
                "bot_name": opp_name,
                "bot_elo": opp_elo,
                "source": bg.source,
                "games": 0,
                "wins": 0,
                "draws": 0,
                "losses": 0,
                "accuracies": [],
            },
        )
        entry["games"] += 1
        if opp_elo and not entry["bot_elo"]:
            entry["bot_elo"] = opp_elo
        if b_outcome in ("win", "draw", "loss"):
            entry["wins" if b_outcome == "win" else "draws" if b_outcome == "draw" else "losses"] += 1
        if b_acc is not None:
            entry["accuracies"].append(b_acc)

        bot_recent.append({
            "id": bg.id,
            "bot_name": opp_name,
            "bot_elo": opp_elo,
            "source": bg.source,
            "user_color": b_side,
            "result": bg.result,
            "outcome": b_outcome,
            "date_played": bg.date_played,
            "accuracy": round(b_acc, 1) if b_acc is not None else None,
            "eco": bg.eco,
            "opening_name": bg.opening_name,
            "is_reviewed": bool(bg.is_reviewed),
        })

    bot_rows = sorted(
        [
            {
                "bot_name": v["bot_name"],
                "bot_elo": v["bot_elo"],
                "source": v["source"],
                "games": v["games"],
                "wins": v["wins"],
                "draws": v["draws"],
                "losses": v["losses"],
                "win_rate": round(100.0 * v["wins"] / v["games"], 1) if v["games"] else 0.0,
                "avg_accuracy": _avg(v["accuracies"]),
            }
            for v in by_bot_map.values()
        ],
        key=lambda x: (-x["games"], x["bot_name"]),
    )

    bot_analytics = {
        "totals": bot_totals,
        "win_rate": round(100.0 * bot_totals["wins"] / bot_totals["games"], 1) if bot_totals["games"] else 0.0,
        "reviewed_games": bot_reviewed,
        "avg_accuracy": _avg(bot_accs),
        "avg_acpl": _avg(bot_acpls),
        "by_color": {
            c: {
                "games": d["games"],
                "wins": d["wins"],
                "draws": d["draws"],
                "losses": d["losses"],
                "win_rate": round(100.0 * d["wins"] / d["games"], 1) if d["games"] else 0.0,
                "avg_accuracy": _avg(d["accuracies"]),
            }
            for c, d in bot_by_color.items()
        },
        "by_bot": bot_rows,
        "recent_games": list(reversed(bot_recent))[:25],
        "engine_vs_engine_count": engine_vs_engine_excluded,
    }

    return {
        "totals": totals,
        "win_rate": round(100.0 * totals["wins"] / totals["games"], 1) if totals["games"] else 0.0,
        "by_color": {
            c: {
                "games": d["games"],
                "wins": d["wins"],
                "losses": d["losses"],
                "draws": d["draws"],
                "win_rate": round(100.0 * d["wins"] / d["games"], 1) if d["games"] else 0.0,
                "avg_accuracy": _avg(d["accuracies"]),
                "avg_acpl": _avg(d["acpls"]),
            }
            for c, d in by_color.items()
        },
        "by_time_class": [
            {
                "time_class": tc,
                "games": d["games"],
                "wins": d["wins"],
                "losses": d["losses"],
                "draws": d["draws"],
                "win_rate": round(100.0 * d["wins"] / d["games"], 1) if d["games"] else 0.0,
                "avg_accuracy": _avg(d["accuracies"]),
            }
            for tc, d in by_time_class.items()
        ],
        "opening_performance": opening_rows[:25],
        "rating_history": rating_history,
        "rating_history_by_time_class": dict(rating_history_by_time_class),
        "rating_summary": rating_summary,
        "accuracy_trend": accuracy_trend,
        "blunder_stats": blunder_stats,
        "classification_tally": classification_tally,
        "phase_averages": phase_avgs,
        "weaknesses": weaknesses,
        "historical_comparison": historical_comparison,
        "unreviewed_count": sum(1 for g, _, _, _ in filtered_records if not g.is_reviewed),
        "available_players": available_players,
        "excluded_count": excluded_count,
        "engine_vs_engine_excluded": engine_vs_engine_excluded,
        "analytics_games": analytics_games_catalog[:300],
        "bot_analytics": bot_analytics,
        "primary_account": target_player,
    }


async def explore_opening_position(
    db: AsyncSession,
    user_id: str,
    fen: str,
) -> Dict[str, Any]:
    board = chess.Board(fen)
    epd = board.epd()

    stmt = (
        select(GamePosition, Game)
        .join(Game, Game.id == GamePosition.game_id)
        .where(GamePosition.user_id == user_id, GamePosition.epd == epd)
    )
    rows = (await db.execute(stmt)).all()

    move_stats: Dict[str, Dict[str, Any]] = {}
    matched_games: List[Dict[str, Any]] = []
    seen_game_ids = set()

    total_reached = 0
    white_wins = 0
    draws = 0
    black_wins = 0

    for pos, game in rows:
        if game.id not in seen_game_ids:
            seen_game_ids.add(game.id)
            total_reached += 1
            if game.result == "1-0":
                white_wins += 1
            elif game.result == "0-1":
                black_wins += 1
            elif game.result == "1/2-1/2":
                draws += 1
            matched_games.append({
                "id": game.id,
                "white_player": game.white_player,
                "black_player": game.black_player,
                "result": game.result,
                "date_played": game.date_played,
                "eco": game.eco,
                "opening_name": game.opening_name,
                "ply": pos.ply,
                "next_san": pos.next_san,
            })

        if pos.next_san:
            bucket = move_stats.setdefault(
                pos.next_san,
                {"san": pos.next_san, "games": 0, "white_wins": 0, "draws": 0, "black_wins": 0, "is_book": False},
            )
            bucket["games"] += 1
            if game.result == "1-0":
                bucket["white_wins"] += 1
            elif game.result == "0-1":
                bucket["black_wins"] += 1
            elif game.result == "1/2-1/2":
                bucket["draws"] += 1

    book_moves = get_book_continuations(epd)
    for b_san in book_moves:
        if b_san not in move_stats:
            move_stats[b_san] = {
                "san": b_san,
                "games": 0,
                "white_wins": 0,
                "draws": 0,
                "black_wins": 0,
                "is_book": True,
            }
        else:
            move_stats[b_san]["is_book"] = True

    entry = get_opening_by_epd(epd)
    moves_list = sorted(move_stats.values(), key=lambda x: (x["games"], x["is_book"]), reverse=True)

    return {
        "fen": board.fen(),
        "epd": epd,
        "eco": entry.eco if entry else None,
        "opening_name": entry.name if entry else None,
        "total_games": total_reached,
        "white_wins": white_wins,
        "draws": draws,
        "black_wins": black_wins,
        "continuations": moves_list,
        "matching_games": matched_games[:20],
        "eco_catalog": list_eco_catalog()[:40],
    }


def compare_positions(fen_a: str, fen_b: str) -> Dict[str, Any]:
    facts_a = extract_position_facts(fen_a)
    facts_b = extract_position_facts(fen_b)

    mat_a = facts_a["material"]["balance_cp_white_perspective"]
    mat_b = facts_b["material"]["balance_cp_white_perspective"]
    center_a = facts_a["center_control"]["white_attacks"] - facts_a["center_control"]["black_attacks"]
    center_b = facts_b["center_control"]["white_attacks"] - facts_b["center_control"]["black_attacks"]

    return {
        "position_a": facts_a,
        "position_b": facts_b,
        "delta": {
            "material_cp_diff": mat_b - mat_a,
            "center_control_diff": center_b - center_a,
            "legal_moves_diff": facts_b["legal_moves_count"] - facts_a["legal_moves_count"],
            "same_epd": facts_a["epd"] == facts_b["epd"],
        },
    }


async def find_similar_games(
    db: AsyncSession,
    user_id: str,
    game_id: str,
    limit: int = 10,
) -> List[Dict[str, Any]]:
    target = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == user_id))
    ).scalar_one_or_none()
    if not target:
        return []

    target_epds = {
        row[0]
        for row in (
            await db.execute(select(GamePosition.epd).where(GamePosition.game_id == game_id))
        ).all()
    }
    if not target_epds:
        return []

    other_games = (
        await db.execute(select(Game).where(Game.user_id == user_id, Game.id != game_id))
    ).scalars().all()
    if not other_games:
        return []

    other_ids = [g.id for g in other_games]
    pos_rows = (
        await db.execute(
            select(GamePosition.game_id, GamePosition.epd).where(GamePosition.game_id.in_(other_ids))
        )
    ).all()

    epds_by_game: Dict[str, set[str]] = defaultdict(set)
    for gid, epd in pos_rows:
        epds_by_game[gid].add(epd)

    scored = []
    for g in other_games:
        g_epds = epds_by_game.get(g.id, set())
        if not g_epds:
            continue
        inter = len(target_epds & g_epds)
        union = len(target_epds | g_epds)
        jaccard = inter / union if union else 0.0
        eco_bonus = 0.1 if (target.eco and g.eco == target.eco) else 0.0
        score = round(min(1.0, jaccard + eco_bonus), 3)
        if inter > 1:
            scored.append({
                "id": g.id,
                "white_player": g.white_player,
                "black_player": g.black_player,
                "result": g.result,
                "eco": g.eco,
                "opening_name": g.opening_name,
                "date_played": g.date_played,
                "shared_positions": inter,
                "similarity_score": score,
            })

    scored.sort(key=lambda x: (x["similarity_score"], x["shared_positions"]), reverse=True)
    return scored[:limit]


def build_markdown_report(game: Game, review: Optional[GameReview]) -> str:
    lines = [
        f"# ChessLab Analysis Report: {game.white_player} vs {game.black_player}",
        "",
        f"- **Event**: {game.event}",
        f"- **Date**: {game.date_played}",
        f"- **Result**: {game.result}",
        f"- **Time Control**: {game.time_control} ({game.time_class})",
        f"- **Opening**: {game.eco or 'N/A'} — {game.opening_name or 'Unknown'}",
        f"- **Total Plies**: {game.ply_count}",
        "",
    ]
    if review and review.summary_json:
        s = review.summary_json
        lines.extend([
            "## Game Review Summary",
            f"- **Engine**: {review.engine_name} (Depth {review.depth})",
            f"- **White Accuracy**: {s.get('white_accuracy')}% (ACPL: {s.get('white_acpl')})",
            f"- **Black Accuracy**: {s.get('black_accuracy')}% (ACPL: {s.get('black_acpl')})",
            "",
            "### Critical Moments",
        ])
        for cm in s.get("critical_moments", []):
            lines.append(
                f"- Move {cm['move_number']} ({cm['color']}): **{cm['san']}** "
                f"[{cm['classification']}] — Win% loss: {cm['win_loss']}%, "
                f"Best: {cm.get('best_move_san') or 'N/A'}"
            )
        lines.append("")
    lines.extend(["## PGN", "```pgn", game.pgn, "```"])
    return "\n".join(lines)
