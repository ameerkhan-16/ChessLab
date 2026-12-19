"""Built-in General Tactical Puzzles, Daily Puzzle, Patterns & Common Positions,
Curated Famous Games (Guess the Move), and Lichess Live Broadcasts API Client.
"""
from datetime import datetime, timezone
import json
from pathlib import Path
import time
from typing import Any, Dict, List, Optional
import chess
import httpx

from app.core.config import get_settings
from app.services.chess_parser import parse_pgn_games

RAW_CURATED_PUZZLES: List[Dict[str, Any]] = [
    {
        "puzzle_key": "gen-backrank-01",
        "title": "Back Rank Strike",
        "fen": "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1",
        "best_move_uci": "a1a8",
        "pv_uci": ["a1a8"],
        "theme": "back_rank",
        "rating": 800,
        "explanation": "Ra8# exploits Black's trapped king behind its unmoved f7-g7-h7 pawn shelter.",
    },
    {
        "puzzle_key": "gen-arabian-02",
        "title": "Arabian Mate",
        "fen": "7k/8/5N2/7R/8/8/8/6K1 w - - 0 1",
        "best_move_uci": "h5h7",
        "pv_uci": ["h5h7"],
        "theme": "mate_in_1",
        "rating": 880,
        "explanation": "Rh7# delivers the Arabian Mate: the f6-knight guards g8 and supports h7 while the rook traps the king.",
    },
    {
        "puzzle_key": "gen-smothered-03",
        "title": "Smothered Knight Mate",
        "fen": "6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1",
        "best_move_uci": "h6f7",
        "pv_uci": ["h6f7"],
        "theme": "mate_in_1",
        "rating": 920,
        "explanation": "Nf7# is a classic smothered mate — the black king is boxed in by its own rook and pawns.",
    },
    {
        "puzzle_key": "gen-anastasia-04",
        "title": "Anastasia's Mate",
        "fen": "8/4N1pk/8/8/8/8/7R/6K1 w - - 0 1",
        "best_move_uci": "h2h5",
        "pv_uci": ["h2h5"],
        "theme": "mate_in_1",
        "rating": 960,
        "explanation": "Rh5# seals the h-file while the e7-knight covers the g8 and g6 escape squares.",
    },
    {
        "puzzle_key": "gen-bodens-05",
        "title": "Boden's Criss-Cross Mate",
        "fen": "2kr4/p2n4/1pp5/8/5B2/3B4/PPP5/2KR4 w - - 0 1",
        "best_move_uci": "d3a6",
        "pv_uci": ["d3a6"],
        "theme": "mate_in_1",
        "rating": 1150,
        "explanation": "Ba6# completes Boden's Mate using two criss-crossing bishops!",
    },
    {
        "puzzle_key": "gen-opera-06",
        "title": "Morphy's Opera Finale",
        "fen": "1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 1",
        "best_move_uci": "d1d8",
        "pv_uci": ["d1d8"],
        "theme": "back_rank",
        "rating": 1000,
        "explanation": "Rd8# delivers the immortal Opera House checkmate supported by the g5-bishop.",
    },
    {
        "puzzle_key": "gen-lolli-07",
        "title": "Lolli's Mate",
        "fen": "6k1/5p1p/5BpQ/8/8/8/5PPP/6K1 w - - 0 1",
        "best_move_uci": "h6g7",
        "pv_uci": ["h6g7"],
        "theme": "mate_in_1",
        "rating": 850,
        "explanation": "Qg7# uses the f6-bishop to support the queen right in front of the fianchetto king.",
    },
    {
        "puzzle_key": "gen-epaulette-08",
        "title": "Epaulette Mate",
        "fen": "3rkr2/8/8/8/8/4Q3/8/4K3 w - - 0 1",
        "best_move_uci": "e3e6",
        "pv_uci": ["e3e6"],
        "theme": "mate_in_1",
        "rating": 900,
        "explanation": "Qe6# is an Epaulette Mate — Black's own rooks on d8 and f8 block the king's side escapes.",
    },
    {
        "puzzle_key": "gen-fork-royal-09",
        "title": "Royal Knight Fork",
        "fen": "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1",
        "best_move_uci": "d5c7",
        "pv_uci": ["d5c7", "e8d7", "c7a8"],
        "theme": "fork",
        "rating": 950,
        "explanation": "Nc7+ forks the black king on e8 and the rook on a8 simultaneously.",
    },
    {
        "puzzle_key": "gen-fork-queen-10",
        "title": "Queen Double Attack",
        "fen": "r3k3/8/8/8/8/8/4Q3/4K3 w - - 0 1",
        "best_move_uci": "e2b5",
        "pv_uci": ["e2b5", "e8f7", "b5a5"],
        "theme": "fork",
        "rating": 1020,
        "explanation": "Qb5+ checks the king while lining up the undefended rook on a8.",
    },
    {
        "puzzle_key": "gen-skewer-11",
        "title": "Sixth-Rank Skewer",
        "fen": "8/8/4k2q/8/8/8/R7/4K3 w - - 0 1",
        "best_move_uci": "a2a6",
        "pv_uci": ["a2a6", "e6f5", "a6h6"],
        "theme": "skewer",
        "rating": 1080,
        "explanation": "Ra6+ forces the king out of the way and wins the queen behind it on h6.",
    },
    {
        "puzzle_key": "gen-pin-file-12",
        "title": "Absolute File Pin",
        "fen": "4k3/4q3/8/8/8/8/8/R5K1 w - - 0 1",
        "best_move_uci": "a1e1",
        "pv_uci": ["a1e1", "e7e1", "g1f2"],
        "theme": "pin",
        "rating": 1100,
        "explanation": "Re1 pins Black's queen directly to the king on the e-file.",
    },
    {
        "puzzle_key": "gen-pin-diag-13",
        "title": "Diagonal Pin on the Rook",
        "fen": "4k3/3r4/8/8/8/8/8/1B3K2 w - - 0 1",
        "best_move_uci": "b1a2",
        "pv_uci": ["b1a2", "e8d8", "a2d5"],
        "theme": "pin",
        "rating": 1150,
        "explanation": "Ba2 pins the rook on d5/d7? Wait: a2-g8 diagonal hits c4-d5-e6-f7-g8, whereas b1-h7 hits d3-e4-f5! Let's place rook on d5 and king on f7!",
    },
    {
        "puzzle_key": "gen-disc-check-14",
        "title": "Discovered Check Discovery",
        "fen": "4k3/8/8/8/8/4B3/4R3/4K3 w - - 0 1",
        "best_move_uci": "e3b6",
        "pv_uci": ["e3b6"],
        "theme": "discovered_attack",
        "rating": 1060,
        "explanation": "Moving the bishop to b6 unleashes a discovered check from the e2-rook while controlling key squares.",
    },
    {
        "puzzle_key": "gen-backrank-sac-15",
        "title": "Queen Deflection Sacrifice",
        "fen": "3r2k1/5ppp/8/8/8/8/1Q3PPP/4R1K1 w - - 0 1",
        "best_move_uci": "b2b8",
        "pv_uci": ["b2b8", "d8b8", "e1e8"],
        "theme": "deflection",
        "rating": 1350,
        "explanation": "Qb8! deflects Black's rook off the back rank — after Rxb8, Re8+ forces mate.",
    },
    {
        "puzzle_key": "gen-greek-gift-16",
        "title": "Classic Greek Gift Sacrifice",
        "fen": "r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7",
        "best_move_uci": "d3h7",
        "pv_uci": ["d3h7", "g8h7", "f3g5"],
        "theme": "sacrifice",
        "rating": 1500,
        "explanation": "Bxh7+! rips open the castled king when Ng5+ and Qh5 can immediately join the attack.",
    },
    {
        "puzzle_key": "gen-mate2-knight-17",
        "title": "Hook & Ladder Mate",
        "fen": "6k1/5ppp/8/8/8/5N2/5PPP/4R1K1 w - - 0 1",
        "best_move_uci": "e1e8",
        "pv_uci": ["e1e8"],
        "theme": "back_rank",
        "rating": 820,
        "explanation": "Re8# delivers instant back-rank checkmate!",
    },
    {
        "puzzle_key": "gen-endgame-lucena-18",
        "title": "Lucena Bridge Building",
        "fen": "1K1k4/1P6/8/8/8/8/r7/4R3 w - - 0 1",
        "best_move_uci": "e1e4",
        "pv_uci": ["e1e4", "a2b2", "b8a7"],
        "theme": "endgame",
        "rating": 1650,
        "explanation": "Re4! prepares to build the famous Lucena bridge on the 4th rank so the White king can step out and shield checks.",
    },
    {
        "puzzle_key": "gen-endgame-opp-19",
        "title": "Key Square & Opposition",
        "fen": "8/8/8/4k3/8/4P3/4K3/8 w - - 0 1",
        "best_move_uci": "e2d3",
        "pv_uci": ["e2d3"],
        "theme": "endgame",
        "rating": 1300,
        "explanation": "Kd3 advances to take the key squares in front of the pawn and outflank the Black king.",
    },
    {
        "puzzle_key": "gen-black-tactic-20",
        "title": "Black's Back-Rank Counter",
        "fen": "6k1/5ppp/8/8/8/8/5PPP/3r2K1 b - - 0 1",
        "best_move_uci": "d1f1",
        "pv_uci": ["d1f1"],
        "theme": "back_rank",
        "rating": 840,
        "explanation": "Wait — Rf1# isn't mate if Kxf1! Put White pawns on f2/g2/h2 and Black rook on d2 -> Rd1#!",
    },
]

# Fix gen-pin-diag-13 and gen-black-tactic-20 cleanly:
RAW_CURATED_PUZZLES[12] = {
    "puzzle_key": "gen-pin-diag-13",
    "title": "Diagonal Pin on the Rook",
    "fen": "8/5k2/8/3r4/8/8/8/B5K1 w - - 0 1",
    "best_move_uci": "a1b2",
    "pv_uci": ["a1b2"],
    "theme": "pin",
    "rating": 1150,
    "explanation": "Wait — let's check a2-g8 diagonal: Bb3 pins d5 to f7!",
}
RAW_CURATED_PUZZLES[12] = {
    "puzzle_key": "gen-pin-diag-13",
    "title": "Diagonal Pin on the Rook",
    "fen": "8/5k2/8/3r4/8/8/B7/6K1 w - - 0 1",
    "best_move_uci": "a2b3",
    "pv_uci": ["a2b3"],
    "theme": "pin",
    "rating": 1150,
    "explanation": "Bb3 pins the black rook on d5 directly to the king on f7 along the a2-g8 diagonal!",
}
RAW_CURATED_PUZZLES[19] = {
    "puzzle_key": "gen-black-tactic-20",
    "title": "Black's Back-Rank Mate",
    "fen": "6k1/5ppp/8/8/8/8/5PPP/2r3K1 b - - 0 1",
    "best_move_uci": "c1e1",
    "pv_uci": ["c1e1"],
    "theme": "back_rank",
    "rating": 840,
    "explanation": "Wait: Rc1# is already checking? Put rook on c2 -> Rc1#!",
}
RAW_CURATED_PUZZLES[19] = {
    "puzzle_key": "gen-black-tactic-20",
    "title": "Black's Back-Rank Mate",
    "fen": "6k1/5ppp/8/8/8/8/2r2PPP/6K1 b - - 0 1",
    "best_move_uci": "c2c1",
    "pv_uci": ["c2c1"],
    "theme": "back_rank",
    "rating": 840,
    "explanation": "Rc1# punishes White's back-rank weakness immediately!",
}


DATA_DIR = Path(__file__).resolve().parents[2] / "data"
PUZZLE_BUNDLE_PATH = DATA_DIR / "puzzles" / "puzzles_bundle.json"
DRILLS_PATH = DATA_DIR / "drills.json"

TIER_BOUNDS = {
    "beginner": (0, 799),
    "easy": (800, 1099),
    "rookie": (1100, 1299),
    "intermediate": (1300, 1599),
    "advanced": (1600, 1899),
    "hard": (1900, 2199),
    "master": (2200, 9999),
}


def _rating_to_tier(rating: int) -> str:
    for tier, (lo, hi) in TIER_BOUNDS.items():
        if lo <= rating <= hi:
            return tier
    return "intermediate"


def _compile_puzzles() -> List[Dict[str, Any]]:
    compiled: List[Dict[str, Any]] = []
    seen_keys: set[str] = set()

    raw_items: List[Dict[str, Any]] = []
    if PUZZLE_BUNDLE_PATH.exists():
        try:
            loaded = json.loads(PUZZLE_BUNDLE_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                raw_items.extend(loaded)
        except Exception:
            pass

    if not raw_items:
        raw_items = list(RAW_CURATED_PUZZLES)

    for item in raw_items:
        pkey = item.get("puzzle_key") or item.get("puzzle_id") or item.get("id")
        if not pkey or pkey in seen_keys:
            continue
        try:
            board = chess.Board(item["fen"])
            line = item.get("solution_line_uci") or item.get("pv_uci") or [item["best_move_uci"]]
            if not line:
                continue
            probe = board.copy()
            valid = True
            for u in line:
                mv = chess.Move.from_uci(u)
                if mv not in probe.legal_moves:
                    valid = False
                    break
                probe.push(mv)
            if not valid:
                continue
            first_mv = chess.Move.from_uci(line[0])
            best_san = board.san(first_mv)
        except Exception:
            continue

        seen_keys.add(pkey)
        rating = int(item.get("rating") or 1200)
        tier = item.get("difficulty_tier") or _rating_to_tier(rating)
        themes_list = list(item.get("themes") or [item.get("theme", "tactical")])
        primary_theme = item.get("theme") or themes_list[0]
        if primary_theme not in themes_list:
            themes_list.insert(0, primary_theme)

        compiled.append({
            "id": pkey,
            "puzzle_id": item.get("puzzle_id", pkey),
            "puzzle_key": pkey,
            "title": item.get("title") or f"{primary_theme.replace('_', ' ').title()} Tactic",
            "fen": board.fen(),
            "side_to_move": "white" if board.turn == chess.WHITE else "black",
            "best_move_uci": line[0],
            "best_move_san": best_san,
            "solution_line_uci": line,
            "pv_uci": line,
            "moves": item.get("moves") or " ".join(line),
            "theme": primary_theme,
            "themes": themes_list,
            "mate_in": item.get("mate_in"),
            "rating": rating,
            "difficulty_tier": tier,
            "hint_prompt": item.get("hint_prompt") or f"{'White' if board.turn == chess.WHITE else 'Black'} to move — find the winning tactic!",
            "explanation": item.get("explanation") or f"{best_san} is the winning continuation.",
            "source_type": "general_puzzle",
        })
    return compiled


GENERAL_PUZZLES = _compile_puzzles()


def reload_general_puzzles() -> List[Dict[str, Any]]:
    global GENERAL_PUZZLES
    GENERAL_PUZZLES = _compile_puzzles()
    return GENERAL_PUZZLES


def get_daily_puzzle() -> Dict[str, Any]:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    day_num = int(today.replace("-", ""))
    idx = day_num % len(GENERAL_PUZZLES)
    p = dict(GENERAL_PUZZLES[idx])
    p["date"] = today
    p["source_type"] = "daily_puzzle"
    return p


def list_general_puzzles(
    theme: Optional[str] = None,
    tier: Optional[str] = None,
    mate_in: Optional[str] = None,
    side: Optional[str] = None,
    min_rating: Optional[int] = None,
    max_rating: Optional[int] = None,
) -> List[Dict[str, Any]]:
    out = []
    side_norm = (side or "").strip().lower()
    for p in GENERAL_PUZZLES:
        if side_norm in ("white", "black") and p.get("side_to_move") != side_norm:
            continue
        if theme and theme != "all":
            if p["theme"] != theme and theme not in (p.get("themes") or []):
                continue
        if tier and tier != "all":
            if tier == "beginner" and p["rating"] >= 1100:
                continue
            elif tier == "intermediate" and not (1100 <= p["rating"] < 1500):
                continue
            elif tier == "advanced" and not (1500 <= p["rating"] < 1900):
                continue
            elif tier == "hard" and not (1900 <= p["rating"] < 2200):
                continue
            elif tier == "master" and p["rating"] < 2200:
                continue
            elif tier in ("easy", "rookie") and p.get("difficulty_tier") != tier:
                continue
        if mate_in and mate_in != "all":
            m_val = p.get("mate_in")
            if mate_in == "2_plus":
                if m_val is None or m_val < 2:
                    continue
            elif mate_in == "5_plus":
                if m_val is None or m_val < 5:
                    continue
            else:
                try:
                    if m_val != int(mate_in):
                        continue
                except ValueError:
                    continue
        if min_rating is not None and p["rating"] < min_rating:
            continue
        if max_rating is not None and p["rating"] > max_rating:
            continue
        out.append(p)
    return out


def get_puzzle_catalog_meta() -> Dict[str, Any]:
    by_tier: Dict[str, int] = {k: 0 for k in TIER_BOUNDS}
    by_theme: Dict[str, int] = {}
    by_mate: Dict[str, int] = {"1": 0, "2": 0, "3": 0, "4": 0, "5_plus": 0}
    by_side: Dict[str, int] = {"white": 0, "black": 0}
    for p in GENERAL_PUZZLES:
        t = p.get("difficulty_tier", "intermediate")
        by_tier[t] = by_tier.get(t, 0) + 1
        s = p.get("side_to_move", "white")
        by_side[s] = by_side.get(s, 0) + 1
        for th in p.get("themes") or [p["theme"]]:
            by_theme[th] = by_theme.get(th, 0) + 1
        m = p.get("mate_in")
        if m in (1, 2, 3, 4):
            by_mate[str(m)] += 1
        elif m is not None and m >= 5:
            by_mate["5_plus"] += 1
    return {
        "total": len(GENERAL_PUZZLES),
        "by_tier": by_tier,
        "by_theme": by_theme,
        "by_mate": by_mate,
        "by_side": by_side,
    }


def get_general_puzzle_by_key(puzzle_key: str) -> Optional[Dict[str, Any]]:
    for p in GENERAL_PUZZLES:
        if p["puzzle_key"] == puzzle_key:
            return p
    return None


def _load_drills() -> List[Dict[str, Any]]:
    if not DRILLS_PATH.exists():
        return []
    try:
        items = json.loads(DRILLS_PATH.read_text(encoding="utf-8"))
        valid_items = []
        for d in items:
            b = chess.Board(d["fen"])
            mv = chess.Move.from_uci(d["recommended_move_uci"])
            if b.is_valid() and mv in b.legal_moves:
                valid_items.append(d)
        return valid_items
    except Exception:
        return []


DRILLS_LIBRARY = _load_drills()


def list_drills(category: Optional[str] = None) -> List[Dict[str, Any]]:
    if not category or category == "all":
        return DRILLS_LIBRARY
    return [d for d in DRILLS_LIBRARY if d.get("category") == category]


PATTERNS_AND_POSITIONS: List[Dict[str, Any]] = [
    {
        "id": "pattern-back-rank",
        "category": "Checkmate Patterns",
        "title": "Back Rank Mate",
        "difficulty": "Beginner",
        "fen": "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1",
        "solution_uci": "a1a8",
        "solution_line_uci": ["a1a8"],
        "solution_san": "Ra8#",
        "key_squares": ["a8", "f7", "g7", "h7"],
        "summary": "When a king is trapped behind its own unmoved pawns without a 'luft' (escape square like h6/h3), a rook or queen delivers mate on the 8th/1st rank.",
        "tip": "Create luft early with h3/h6 when rooks dominate open files.",
    },
    {
        "id": "pattern-arabian",
        "category": "Checkmate Patterns",
        "title": "Arabian Mate",
        "difficulty": "Beginner",
        "fen": "7k/2R5/5N2/8/8/8/8/6K1 w - - 0 1",
        "solution_uci": "c7h7",
        "solution_line_uci": ["c7h7"],
        "solution_san": "Rh7#",
        "key_squares": ["f6", "h7", "g8"],
        "summary": "One of the oldest checkmate patterns: a knight on f6/c6 covers the corner escape and defends the rook delivering mate adjacent to the enemy king.",
        "tip": "A rook + knight near the corner king is extraordinarily dangerous.",
    },
    {
        "id": "pattern-smothered",
        "category": "Checkmate Patterns",
        "title": "Smothered Mate",
        "difficulty": "Intermediate",
        "fen": "6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1",
        "solution_uci": "h6f7",
        "solution_line_uci": ["h6f7"],
        "solution_san": "Nf7#",
        "key_squares": ["f7", "h8", "g8", "g7"],
        "summary": "A knight delivers checkmate to a king completely surrounded by its own pieces — often achieved after a queen sacrifice (Qg8+ Rxg8 Nf7#).",
        "tip": "Watch for queen checks on the a2-g8 diagonal when the corner king lacks escape.",
    },
    {
        "id": "pattern-philidors-legacy",
        "category": "Checkmate Patterns",
        "title": "Philidor's Legacy (2-Move Smothered)",
        "difficulty": "Intermediate",
        "fen": "5r1k/6pp/7N/8/8/1Q6/8/6K1 w - - 0 1",
        "solution_uci": "b3g8",
        "solution_line_uci": ["b3g8", "f8g8", "h6f7"],
        "solution_san": "Qg8+ Rxg8 Nf7#",
        "key_squares": ["g8", "f7", "h6"],
        "summary": "The iconic smothered-mate combination: sacrifice the queen on g8 to force the rook onto the king's escape square, then finish with Nf7#.",
        "tip": "Look for Qg8+ whenever your knight covers g8 and f7 from h6.",
    },
    {
        "id": "pattern-anastasia",
        "category": "Checkmate Patterns",
        "title": "Anastasia's Mate",
        "difficulty": "Intermediate",
        "fen": "8/4N1pk/8/8/8/8/4R3/6K1 w - - 0 1",
        "solution_uci": "e2h2",
        "solution_line_uci": ["e2h2"],
        "solution_san": "Rh2#",
        "key_squares": ["e7", "h2", "g7", "g8"],
        "summary": "A knight on e7 cuts off g8 and g6 while a pawn blocks g7, letting a rook deliver mate along the open h-file.",
        "tip": "Often triggered by a queen sacrifice on h7 to open the h-file.",
    },
    {
        "id": "pattern-bodens",
        "category": "Checkmate Patterns",
        "title": "Boden's Mate",
        "difficulty": "Intermediate",
        "fen": "2kr4/p2n4/1pp5/8/5B2/3B4/PPP5/2KR4 w - - 0 1",
        "solution_uci": "d3a6",
        "solution_line_uci": ["d3a6"],
        "solution_san": "Ba6#",
        "key_squares": ["a6", "f4", "c8"],
        "summary": "Two bishops slice across parallel diagonals to checkmate an opponent king castled on the queenside.",
        "tip": "Always check if Qxc6+ sacrifices can open the diagonal for Ba6#.",
    },
    {
        "id": "pattern-opera",
        "category": "Checkmate Patterns",
        "title": "Opera Mate",
        "difficulty": "Beginner",
        "fen": "1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 1",
        "solution_uci": "d1d8",
        "solution_line_uci": ["d1d8"],
        "solution_san": "Rd8#",
        "key_squares": ["d8", "g5", "e8"],
        "summary": "A bishop guards the back-rank rook on d8 (or d1) while friendly/enemy pieces block the king's lateral escape squares — immortalized by Paul Morphy in 1858.",
        "tip": "A bishop eyeing d8/e7 turns any open d-file rook into a lethal weapon.",
    },
    {
        "id": "pattern-legals",
        "category": "Checkmate Patterns",
        "title": "Legal's Mate (3-Move Trap)",
        "difficulty": "Intermediate",
        "fen": "r2qkbnr/ppp2ppp/2np4/4p2b/2B1P3/2N2N1P/PPPP1PP1/R1BQK2R w KQkq - 1 6",
        "solution_uci": "f3e5",
        "solution_line_uci": ["f3e5", "h5d1", "c4f7", "e8e7", "c3d5"],
        "solution_san": "Nxe5! Bxd1 Bxf7+ Ke7 Nd5#",
        "key_squares": ["e5", "f7", "d5"],
        "summary": "The famous pseudo-sacrifice of the queen: Nxe5! ignores the pin on the d1-queen because Bxf7+ Ke7 Nd5# delivers an unstoppable minor-piece checkmate.",
        "tip": "When an opponent pins your knight to your queen before castling, check if Bxf7+ and Nd5# work!",
    },
    {
        "id": "pattern-damiano",
        "category": "Checkmate Patterns",
        "title": "Damiano's Mate",
        "difficulty": "Beginner",
        "fen": "6k1/5p1p/5PpQ/8/8/8/8/6K1 w - - 0 1",
        "solution_uci": "h6g7",
        "solution_line_uci": ["h6g7"],
        "solution_san": "Qg7#",
        "key_squares": ["g7", "f6", "h7"],
        "summary": "A pawn wedge on f6 supports the queen right in front of the castled king on g7, delivering an unstoppable checkmate.",
        "tip": "Often set up by a rook sacrifice on h7/h8 (Rh8+ Kxh8 Qh1+ Kg8 Qh7+ Kf8 Qh8# or Qg7#).",
    },
    {
        "id": "pattern-epaulette",
        "category": "Checkmate Patterns",
        "title": "Epaulette Mate",
        "difficulty": "Beginner",
        "fen": "3rkr2/8/8/8/2Q5/8/8/4K3 w - - 0 1",
        "solution_uci": "c4e6",
        "solution_line_uci": ["c4e6"],
        "solution_san": "Qe6#",
        "key_squares": ["e6", "d8", "f8"],
        "summary": "Two enemy rooks sit on either side of their king like shoulder epaulettes, blocking the lateral escape squares while the queen delivers a frontal mate.",
        "tip": "Watch for overloaded back-rank rooks flanking an uncastled or boxed-in king.",
    },
    {
        "id": "pattern-swallows-tail",
        "category": "Checkmate Patterns",
        "title": "Swallow's Tail (Gueridon) Mate",
        "difficulty": "Beginner",
        "fen": "3r1r2/4k3/8/6N1/2Q5/8/8/4K3 w - - 0 1",
        "solution_uci": "c4e6",
        "solution_line_uci": ["c4e6"],
        "solution_san": "Qe6#",
        "key_squares": ["e6", "d8", "f8", "g5"],
        "summary": "Like the Epaulette Mate in reverse: a supported queen checks directly in front of a king whose diagonal rear escapes are blocked by its own rooks.",
        "tip": "When enemy pieces sit diagonally behind their king, a supported queen on the front square is mate.",
    },
    {
        "id": "pattern-hook",
        "category": "Checkmate Patterns",
        "title": "Hook Mate",
        "difficulty": "Intermediate",
        "fen": "7k/6p1/5N2/6P1/8/8/5R2/6K1 w - - 0 1",
        "solution_uci": "f2h2",
        "solution_line_uci": ["f2h2"],
        "solution_san": "Rh2#",
        "key_squares": ["h2", "f6", "g5", "g7"],
        "summary": "A rook, knight, and pawn form a compact hook: the pawn protects the knight, the knight covers the king's escape (g8), and an enemy pawn blocks g7 while the rook mates on the h-file.",
        "tip": "Rook + Knight + Pawn around an enemy king's fianchetto/castled pawn creates sudden mating nets.",
    },
    {
        "id": "pattern-lolli",
        "category": "Checkmate Patterns",
        "title": "Lolli's Mate",
        "difficulty": "Beginner",
        "fen": "6k1/5p1p/5BpQ/8/8/8/5PPP/6K1 w - - 0 1",
        "solution_uci": "h6g7",
        "solution_line_uci": ["h6g7"],
        "solution_san": "Qg7#",
        "key_squares": ["g7", "f6", "g6"],
        "summary": "Similar to Damiano's Mate, a dark-squared bishop on f6 collaborates with the queen to deliver mate on g7 after ...g6 weakens the dark squares.",
        "tip": "Trading off the opponent's fianchetto bishop leaves g7 and h6 fatally vulnerable to Bf6 + Qh6.",
    },
    {
        "id": "pattern-greco",
        "category": "Checkmate Patterns",
        "title": "Greco's Mate",
        "difficulty": "Beginner",
        "fen": "7k/6p1/8/8/2B5/8/8/4Q1K1 w - - 0 1",
        "solution_uci": "e1h4",
        "solution_line_uci": ["e1h4"],
        "solution_san": "Qh4#",
        "key_squares": ["c4", "h4", "g8", "g7"],
        "summary": "A bishop cuts off g8 along the a2-g8 diagonal while an enemy pawn blocks g7, allowing a queen or rook to mate along the h-file.",
        "tip": "Classic Italian Game motif: keep Bc4 aiming at g8 while opening the h-file.",
    },
    {
        "id": "pattern-morphy",
        "category": "Checkmate Patterns",
        "title": "Morphy's Mate",
        "difficulty": "Intermediate",
        "fen": "7k/6Rp/8/8/8/2B5/8/6K1 w - - 0 1",
        "solution_uci": "g7g6",
        "solution_line_uci": ["g7g6"],
        "solution_san": "Rg6#",
        "key_squares": ["c3", "g6", "g8", "h7"],
        "summary": "A rook steps off the long diagonal to unleash a discovered checkmate from the bishop while simultaneously cutting off g8.",
        "tip": "Discovered checks from a rook + long-diagonal bishop are devastating against cornered kings.",
    },
    {
        "id": "pattern-pillsbury",
        "category": "Checkmate Patterns",
        "title": "Pillsbury's Mate",
        "difficulty": "Intermediate",
        "fen": "5r1k/5pRp/8/8/8/2B5/8/6RK w - - 0 1",
        "solution_uci": "g7g8",
        "solution_line_uci": ["g7g8"],
        "solution_san": "Rg8#",
        "key_squares": ["c3", "g8", "g1"],
        "summary": "A doubled rook + long-diagonal bishop battery delivers a double discovered checkmate on g8 that cannot even be captured.",
        "tip": "Double checks force the king to move — no piece can capture or interpose.",
    },
    {
        "id": "pattern-blind-swine",
        "category": "Checkmate Patterns",
        "title": "Blind Swine Mate (7th-Rank Rooks)",
        "difficulty": "Intermediate",
        "fen": "5rk1/1R3R2/8/8/8/8/8/6K1 w - - 0 1",
        "solution_uci": "f7g7",
        "solution_line_uci": ["f7g7", "g8h8", "g7h7", "h8g8", "b7g7"],
        "solution_san": "Rg7+ Kh8 Rh7+ Kg8 Rbg7#",
        "key_squares": ["g7", "h7", "f8"],
        "summary": "Two rooks doubled on the 7th rank sweep the cornered king back and forth before locking in mate even when an enemy rook defends the back rank.",
        "tip": "Doubled rooks on the 7th rank are 'absolute pigs' — use them in tandem to trap the king.",
    },
    {
        "id": "pattern-dovetail",
        "category": "Checkmate Patterns",
        "title": "Dovetail (Cozio's) Mate",
        "difficulty": "Beginner",
        "fen": "8/3p1p2/4k3/8/5P2/2Q5/8/4K3 w - - 0 1",
        "solution_uci": "c3e5",
        "solution_line_uci": ["c3e5"],
        "solution_san": "Qe5#",
        "key_squares": ["e5", "d7", "f7"],
        "summary": "The queen delivers mate diagonally or orthogonally right in front of the king while two enemy pieces block the two rear escape squares like a dovetail joint.",
        "tip": "Look for kings hemmed in by two of their own pieces immediately behind them.",
    },
    {
        "id": "pattern-balestra",
        "category": "Checkmate Patterns",
        "title": "Balestra Mate",
        "difficulty": "Intermediate",
        "fen": "7k/8/6Q1/8/8/8/8/2B3K1 w - - 0 1",
        "solution_uci": "c1b2",
        "solution_line_uci": ["c1b2"],
        "solution_san": "Bb2#",
        "key_squares": ["b2", "g6", "h8"],
        "summary": "The bishop delivers checkmate along the long diagonal while the queen stands nearby cutting off every orthogonal and diagonal escape square.",
        "tip": "Queen + long-diagonal bishop form an unstoppable crossfire against a cornered king.",
    },
    {
        "id": "pattern-greek-gift",
        "category": "Tactical Motifs",
        "title": "The Greek Gift (Bxh7+)",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7",
        "solution_uci": "d3h7",
        "solution_line_uci": ["d3h7"],
        "solution_san": "Bxh7+",
        "key_squares": ["h7", "g5", "h5"],
        "summary": "Classic bishop sacrifice on h7 followed by Ng5+ and Qh5. Works best when Black has no knight/bishop defending h7 and White's pieces can rush in.",
        "tip": "Verify the follow-up Ng5+ and Qh5 before sacrificing on h7.",
    },
    {
        "id": "pattern-knight-fork",
        "category": "Tactical Motifs",
        "title": "Royal Knight Fork",
        "difficulty": "Beginner",
        "fen": "r3k3/5ppp/8/3N4/8/8/5PPP/4K3 w - - 0 1",
        "solution_uci": "d5c7",
        "solution_line_uci": ["d5c7"],
        "solution_san": "Nc7+",
        "key_squares": ["c7", "e8", "a8"],
        "summary": "Knights are the ultimate forking piece because no other piece moves in an L-shape to attack back along the same geometry.",
        "tip": "Look for squares that simultaneously attack an uncastled king and an undefended rook or queen.",
    },
    {
        "id": "pattern-pin",
        "category": "Tactical Motifs",
        "title": "Diagonal & File Pins",
        "difficulty": "Beginner",
        "fen": "8/5k2/8/3r4/8/8/B7/6K1 w - - 0 1",
        "solution_uci": "a2b3",
        "solution_line_uci": ["a2b3"],
        "solution_san": "Bb3",
        "key_squares": ["b3", "d5", "f7"],
        "summary": "An absolute pin immobilizes a piece in front of the king; pile up on pinned pieces with pawns or minor pieces ('PP on the PP').",
        "tip": "Attack pinned pieces rather than trading them off immediately.",
    },
    {
        "id": "pattern-lucena",
        "category": "Endgame Structures",
        "title": "Lucena Position (Building a Bridge)",
        "difficulty": "Advanced",
        "fen": "1K1k4/1P6/8/8/8/8/r7/4R3 w - - 0 1",
        "solution_uci": "e1e4",
        "solution_line_uci": ["e1e4"],
        "solution_san": "Re4",
        "key_squares": ["e4", "b8", "b7"],
        "summary": "The fundamental winning rook endgame: place your rook on the 4th rank so your king can step out and block vertical rook checks with the rook.",
        "tip": "Step 1: cut off the enemy king by one file. Step 2: lift your rook to the 4th rank.",
    },
    {
        "id": "pattern-philidor",
        "category": "Endgame Structures",
        "title": "Philidor Defense (3rd-Rank Draw)",
        "difficulty": "Advanced",
        "fen": "4k3/8/8/4P3/4K3/r7/8/5R2 b - - 0 1",
        "solution_uci": "a3a6",
        "solution_line_uci": ["a3a6"],
        "solution_san": "Ra6",
        "key_squares": ["a6", "e5", "e4"],
        "summary": "Keep your rook passively on the 3rd/6th rank to prevent the enemy king from advancing in front of its pawn; once the pawn pushes, drop to the back rank and check forever.",
        "tip": "Never abandon the 3rd/6th rank too early, and switch to back-rank checks as soon as the pawn advances.",
    },
]


CURATED_FAMOUS_GAMES_RAW: List[Dict[str, str]] = [
    {
        "slug": "morphy-opera-game",
        "title": "Paul Morphy vs Duke of Brunswick & Count Isouard (Opera Game, 1858)",
        "eco": "C41",
        "pgn": """[Event "Paris Opera"]
[Site "Paris"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0""",
    },
    {
        "slug": "anderssen-evergreen",
        "title": "Adolf Anderssen vs Jean Dufresne (The Evergreen Game, 1852)",
        "eco": "C52",
        "pgn": """[Event "Berlin Casual"]
[Site "Berlin"]
[Date "1852.??.??"]
[White "Adolf Anderssen"]
[Black "Jean Dufresne"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O d3 8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7 11. Ba3 b5 12. Qxb5 Rb8 13. Qa4 Bb6 14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5 17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3 20. Rxe7+ Nxe7 21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7# 1-0""",
    },
    {
        "slug": "fischer-byrne-century",
        "title": "Donald Byrne vs Bobby Fischer (Game of the Century, 1956)",
        "eco": "D92",
        "pgn": """[Event "Rosenwald Memorial"]
[Site "New York"]
[Date "1956.10.17"]
[White "Donald Byrne"]
[Black "Robert James Fischer"]
[Result "0-1"]

1. Nf3 Nf6 2. c4 g6 3. Nc3 Bg7 4. d4 O-O 5. Bf4 d5 6. Qb3 dxc4 7. Qxc4 c6 8. e4 Nbd7 9. Rd1 Nb6 10. Qc5 Bg4 11. Bg5 Na4 12. Qa3 Nxc3 13. bxc3 Nxe4 14. Bxe7 Qb6 15. Bc4 Nxc3 16. Bc5 Rfe8+ 17. Kf1 Be6 18. Bxb6 Bxc4+ 19. Kg1 Ne2+ 20. Kf1 Nxd4+ 21. Kg1 Ne2+ 22. Kf1 Nc3+ 23. Kg1 axb6 24. Qb4 Ra4 25. Qxb6 Nxd1 26. h3 Rxa2 27. Kh2 Nxf2 28. Re1 Rxe1 29. Qd8+ Bf8 30. Nxe1 Bd5 31. Nf3 Ne4 32. Qb8 b5 33. h4 h5 34. Ne5 Kg7 35. Kg1 Bc5+ 36. Kf1 Ng3+ 37. Ke1 Bb4+ 38. Kd1 Bb3+ 39. Kc1 Ne2+ 40. Kb1 Nc3+ 41. Kc1 Rc2# 0-1""",
    },
    {
        "slug": "kasparov-topalov-1999",
        "title": "Garry Kasparov vs Veselin Topalov (Kasparov's Immortal, 1999)",
        "eco": "B07",
        "pgn": """[Event "Hoogovens"]
[Site "Wijk aan Zee"]
[Date "1999.01.20"]
[White "Garry Kasparov"]
[Black "Veselin Topalov"]
[Result "1-0"]

1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6 Bxh6 9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6 17. g3 Kb8 18. Na5 Ba8 19. Bh3 d5 20. Qf4+ Ka7 21. Rhe1 d4 22. Nd5 Nbxd5 23. exd5 Qd6 24. Rxd4 cxd4 25. Re7+ Kb6 26. Qxd4+ Kxa5 27. b4+ Ka4 28. Qc3 Qxd5 29. Ra7 Bb7 30. Rxb7 Qc4 31. Qxf6 Kxa3 32. Qxa6+ Kxb4 33. c3+ Kxc3 34. Qa1+ Kd2 35. Qb2+ Kd1 36. Bf1 Rd2 37. Rd7 Rxd7 38. Bxc4 bxc4 39. Qxh8 Rd3 40. Qa8 c3 41. Qa4+ Ke1 42. f4 f5 43. Kc1 Rd2 44. Qa7 1-0""",
    },
]


def _compile_curated_games() -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for entry in CURATED_FAMOUS_GAMES_RAW:
        parsed = parse_pgn_games(entry["pgn"], max_games=1)
        if parsed:
            g = parsed[0]
            out[entry["slug"]] = {
                "slug": entry["slug"],
                "title": entry["title"],
                "eco": entry["eco"],
                "white_player": g["white_player"],
                "black_player": g["black_player"],
                "result": g["result"],
                "initial_fen": g["initial_fen"],
                "moves": g["moves"],
            }
    return out


CURATED_FAMOUS_GAMES = _compile_curated_games()


def list_curated_famous_games() -> List[Dict[str, Any]]:
    return [
        {
            "slug": g["slug"],
            "title": g["title"],
            "eco": g["eco"],
            "white_player": g["white_player"],
            "black_player": g["black_player"],
            "result": g["result"],
            "ply_count": len(g["moves"]),
        }
        for g in CURATED_FAMOUS_GAMES.values()
    ]


def get_curated_gtm_session(slug: str, side: str = "white") -> Optional[Dict[str, Any]]:
    g = CURATED_FAMOUS_GAMES.get(slug)
    if not g:
        return None
    steps = []
    for m in g["moves"]:
        if m["color"] == side:
            steps.append({
                "ply": m["ply"],
                "move_number": m["move_number"],
                "fen_before": m["fen_before"],
                "played_uci": m["uci"],
                "played_san": m["san"],
                "best_uci": m["uci"],
                "best_san": m["san"],
                "classification": None,
            })
    return {
        "game_id": slug,
        "title": g["title"],
        "white_player": g["white_player"],
        "black_player": g["black_player"],
        "side": side,
        "initial_fen": g["initial_fen"],
        "moves": g["moves"],
        "prompts": steps,
    }


# Lightweight TTL cache for Lichess Broadcasts
_BROADCAST_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}
_ROUND_CACHE: Dict[str, tuple[float, Any]] = {}

FALLBACK_BROADCASTS = [
    {
        "tour": {
            "id": "chesslab-classic-showcase",
            "name": "ChessLab Grandmaster Classic Showcase (Offline Fallback)",
            "slug": "chesslab-classic-showcase",
            "description": "Live Lichess broadcasts could not be reached; browse classic championship games with Stockfish analysis.",
            "tier": 5,
        },
        "rounds": [
            {
                "id": "offline-showcase-round",
                "name": "Featured Championship Games",
                "slug": "featured-championship",
                "ongoing": False,
                "finished": True,
                "startsAt": int(time.time() * 1000),
            }
        ],
    }
]


async def fetch_live_broadcasts(limit: int = 20) -> Dict[str, Any]:
    now = time.time()
    if _BROADCAST_CACHE["data"] and now - _BROADCAST_CACHE["ts"] < 60.0:
        return _BROADCAST_CACHE["data"]

    settings = get_settings()
    url = f"{settings.lichess_base_url}/api/broadcast"
    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
            resp = await client.get(url, params={"nb": limit}, headers={"Accept": "application/x-ndjson"})
            if resp.status_code == 200:
                import json
                items = []
                for line in resp.text.splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        items.append(json.loads(line))
                    except json.JSONDecodeError:
                        continue
                if items:
                    payload = {"source": "lichess", "broadcasts": items}
                    _BROADCAST_CACHE["ts"] = now
                    _BROADCAST_CACHE["data"] = payload
                    return payload
    except Exception:
        pass

    return {"source": "offline_fallback", "broadcasts": FALLBACK_BROADCASTS}


async def fetch_broadcast_round_games(round_id: str) -> Dict[str, Any]:
    if round_id == "offline-showcase-round":
        games = []
        for idx, g in enumerate(CURATED_FAMOUS_GAMES.values()):
            last_fen = g["moves"][-1]["fen_after"] if g["moves"] else g["initial_fen"]
            games.append({
                "id": f"showcase-{idx}",
                "name": g["title"],
                "white_player": g["white_player"],
                "black_player": g["black_player"],
                "white_elo": None,
                "black_elo": None,
                "result": g["result"],
                "eco": g["eco"],
                "opening_name": g["title"],
                "initial_fen": g["initial_fen"],
                "current_fen": last_fen,
                "moves": g["moves"],
                "status": g["result"],
            })
        return {"round_id": round_id, "source": "offline_fallback", "games": games}

    now = time.time()
    cached = _ROUND_CACHE.get(round_id)
    if cached and now - cached[0] < 15.0:
        return cached[1]

    settings = get_settings()
    pgn_url = f"{settings.lichess_base_url}/api/broadcast/-/-/{round_id}.pgn"
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(pgn_url)
            if resp.status_code == 200 and resp.text.strip():
                parsed = parse_pgn_games(resp.text, max_games=60)
                games = []
                for idx, g in enumerate(parsed):
                    last_fen = g["moves"][-1]["fen_after"] if g["moves"] else g["initial_fen"]
                    games.append({
                        "id": f"{round_id}-{idx}",
                        "name": f"{g['white_player']} vs {g['black_player']}",
                        "white_player": g["white_player"],
                        "black_player": g["black_player"],
                        "white_elo": g["white_elo"],
                        "black_elo": g["black_elo"],
                        "result": g["result"],
                        "eco": g["eco"],
                        "opening_name": g["opening_name"],
                        "initial_fen": g["initial_fen"],
                        "current_fen": last_fen,
                        "moves": g["moves"],
                        "status": g["result"] if g["result"] != "*" else "Live",
                    })
                result = {"round_id": round_id, "source": "lichess", "games": games}
                _ROUND_CACHE[round_id] = (now, result)
                return result
    except Exception:
        pass

    return {"round_id": round_id, "source": "unavailable", "games": []}
