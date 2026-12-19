"""Stream & sample a balanced library of 2,500-3,000 unique puzzles from the
Lichess Open Puzzle Database (https://database.lichess.org/lichess_db_puzzle.csv.zst).

Every puzzle is:
- Strictly deduplicated by unique Lichess PuzzleId AND normalized position FEN (no clones).
- Validated move-by-move with python-chess (Moves[0] setup move + Moves[1:] solution line).
- Balanced across rating tiers (400-2600+), tactical themes, Mate in 1/2/3/4/5+,
  and White-to-Move vs Black-to-Move (~50/50 split).
- Saved to backend/data/puzzles/puzzles_bundle.json with spoiler-free hint prompts.

Usage:
  python backend/scripts/fetch_lichess_puzzles.py --target 3000
"""
import argparse
from collections import Counter
import csv
import io
import json
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import chess
import httpx
import zstandard as zstd

ROOT = Path(__file__).resolve().parents[2]
BUNDLE_PATH = ROOT / "backend" / "data" / "puzzles" / "puzzles_bundle.json"
LICHESS_URL = "https://database.lichess.org/lichess_db_puzzle.csv.zst"

LICHESS_THEME_MAP = {
    "fork": "fork",
    "pin": "pin",
    "skewer": "skewer",
    "discoveredAttack": "discovered_attack",
    "backRankMate": "back_rank",
    "deflection": "deflection",
    "hangingPiece": "hanging_piece",
    "promotion": "promotion",
    "endgame": "endgame",
    "sacrifice": "sacrifice",
    "mateIn1": "mate_in_1",
    "mateIn2": "mate_in_2",
    "mateIn3": "mate_in_3",
    "mateIn4": "mate_in_4",
    "mateIn5": "mate_in_5_plus",
}

ALL_THEMES = [
    "mate_in_1",
    "mate_in_2",
    "mate_in_3",
    "mate_in_4",
    "mate_in_5_plus",
    "fork",
    "pin",
    "skewer",
    "discovered_attack",
    "back_rank",
    "deflection",
    "hanging_piece",
    "promotion",
    "endgame",
    "sacrifice",
]

TIER_QUOTAS = {
    "beginner": 350,      # 400-799
    "easy": 450,          # 800-1099
    "rookie": 400,        # 1100-1299
    "intermediate": 550,  # 1300-1599
    "advanced": 500,      # 1600-1899
    "hard": 400,          # 1900-2199
    "master": 350,        # 2200-2699
}

# Minimum desired puzzles per primary theme so rare themes (skewer, mate_in_4, mate_in_5_plus, etc.) are well-represented
THEME_RESERVE = {
    "mate_in_1": 220,
    "mate_in_2": 260,
    "mate_in_3": 220,
    "mate_in_4": 150,
    "mate_in_5_plus": 100,
    "fork": 240,
    "pin": 200,
    "skewer": 160,
    "discovered_attack": 180,
    "back_rank": 160,
    "deflection": 160,
    "hanging_piece": 180,
    "promotion": 150,
    "endgame": 240,
    "sacrifice": 200,
}


def rating_to_tier(rating: int) -> str:
    if rating < 800:
        return "beginner"
    if rating < 1100:
        return "easy"
    if rating < 1300:
        return "rookie"
    if rating < 1600:
        return "intermediate"
    if rating < 1900:
        return "advanced"
    if rating < 2200:
        return "hard"
    return "master"


def normalize_pos_key(board: chess.Board) -> str:
    return f"{board.board_fen()} {'w' if board.turn == chess.WHITE else 'b'}"


def pick_primary_theme(mapped_themes: List[str], mate_in: Optional[int]) -> Optional[str]:
    if not mapped_themes:
        return None
    if mate_in == 5 and "mate_in_5_plus" in mapped_themes:
        return "mate_in_5_plus"
    if mate_in == 4 and "mate_in_4" in mapped_themes:
        return "mate_in_4"
    if mate_in == 3 and "mate_in_3" in mapped_themes:
        return "mate_in_3"
    if mate_in == 2 and "mate_in_2" in mapped_themes:
        return "mate_in_2"
    if mate_in == 1 and "back_rank" in mapped_themes:
        return "back_rank"
    if mate_in == 1 and "mate_in_1" in mapped_themes:
        return "mate_in_1"
    return mapped_themes[0]


def format_spoiler_free_hint(side: str, primary_theme: str, mate_in: Optional[int]) -> str:
    side_label = "White" if side == "white" else "Black"
    hints = {
        "mate_in_1": f"{side_label} to move — find the immediate checkmate!",
        "mate_in_2": f"{side_label} to move — force checkmate in 2 moves.",
        "mate_in_3": f"{side_label} to move — calculate a forced Mate in 3.",
        "mate_in_4": f"{side_label} to move — calculate a forced Mate in 4.",
        "mate_in_5_plus": f"{side_label} to move — launch the deep mating net (Mate in {mate_in or '5+'}).",
        "fork": f"{side_label} to move — look for a double attack hitting two valuable targets.",
        "pin": f"{side_label} to move — exploit an alignment to immobilize a defender.",
        "skewer": f"{side_label} to move — attack a high-value piece to win the target behind it.",
        "discovered_attack": f"{side_label} to move — unleash a hidden attack behind a moving piece.",
        "back_rank": f"{side_label} to move — exploit the weak back rank.",
        "deflection": f"{side_label} to move — lure an overloaded defender away from its duty.",
        "hanging_piece": f"{side_label} to move — spot the undefended piece or tactical capture.",
        "promotion": f"{side_label} to move — use pawn promotion threats to win.",
        "endgame": f"{side_label} to move — apply precise endgame technique.",
        "sacrifice": f"{side_label} to move — look for a bold sacrifice to break through.",
    }
    return hints.get(primary_theme, f"{side_label} to move — find the strongest forcing continuation.")


def parse_and_validate_row(row: List[str]) -> Optional[Tuple[Dict[str, Any], str]]:
    # Lichess CSV columns: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
    if len(row) < 8:
        return None
    pid = row[0].strip()
    fen = row[1].strip()
    moves_str = row[2].strip()
    rating_raw = row[3].strip()
    popularity_raw = row[5].strip()
    nb_plays_raw = row[6].strip()
    themes_str = row[7].strip()

    if not pid or not fen or not moves_str:
        return None

    try:
        rating = int(rating_raw)
        if rating < 400 or rating > 2699:
            return None
        popularity = int(popularity_raw) if popularity_raw else 0
        nb_plays = int(nb_plays_raw) if nb_plays_raw else 0
    except ValueError:
        return None

    # Prefer well-tested, popular puzzles (avoid noisy/disliked ones)
    if popularity < 75 or nb_plays < 150:
        return None

    themes_raw = themes_str.split()
    mapped_themes = [LICHESS_THEME_MAP[t] for t in themes_raw if t in LICHESS_THEME_MAP]
    if not mapped_themes:
        return None

    uci_moves = moves_str.split()
    if len(uci_moves) < 2 or len(uci_moves) > 12:
        return None

    mate_in: Optional[int] = None
    for m_len, key in ((1, "mate_in_1"), (2, "mate_in_2"), (3, "mate_in_3"), (4, "mate_in_4"), (5, "mate_in_5_plus")):
        if key in mapped_themes:
            mate_in = m_len
            break

    primary_theme = pick_primary_theme(mapped_themes, mate_in)
    if not primary_theme:
        return None

    try:
        board = chess.Board(fen)
        setup_mv = chess.Move.from_uci(uci_moves[0])
        if setup_mv not in board.legal_moves:
            return None
        board.push(setup_mv)
        if not board.is_valid() or board.is_game_over():
            return None
    except ValueError:
        return None

    pos_key = normalize_pos_key(board)
    solution_line = uci_moves[1:]
    probe = board.copy()
    sans: List[str] = []
    for u in solution_line:
        try:
            mv = chess.Move.from_uci(u)
            if mv not in probe.legal_moves:
                return None
            sans.append(probe.san(mv))
            probe.push(mv)
        except ValueError:
            return None

    if not sans:
        return None

    # Compute exact mate depth if line ends in checkmate
    if probe.is_checkmate():
        exact_mate = (len(solution_line) + 1) // 2
        mate_in = exact_mate
        if exact_mate == 1 and "mate_in_1" not in mapped_themes:
            mapped_themes.insert(0, "mate_in_1")
        elif exact_mate == 2 and "mate_in_2" not in mapped_themes:
            mapped_themes.insert(0, "mate_in_2")
        elif exact_mate == 3 and "mate_in_3" not in mapped_themes:
            mapped_themes.insert(0, "mate_in_3")
        elif exact_mate == 4 and "mate_in_4" not in mapped_themes:
            mapped_themes.insert(0, "mate_in_4")
        elif exact_mate >= 5 and "mate_in_5_plus" not in mapped_themes:
            mapped_themes.insert(0, "mate_in_5_plus")

    side = "white" if board.turn == chess.WHITE else "black"
    tier = rating_to_tier(rating)
    nice_theme = primary_theme.replace("_", " ").title()
    title = f"Mate in {mate_in} #{pid}" if mate_in and primary_theme.startswith("mate_in") else f"{nice_theme} #{pid}"
    exp = (
        f"{sans[0]} forces checkmate in {mate_in} ({' '.join(sans)})."
        if mate_in and probe.is_checkmate()
        else f"{sans[0]} starts the winning sequence ({' '.join(sans)})."
    )

    puzzle = {
        "id": f"lich-{pid}",
        "puzzle_id": pid,
        "puzzle_key": f"lich-{pid}",
        "title": title,
        "fen": board.fen(),
        "moves": " ".join(solution_line),
        "solution_line_uci": solution_line,
        "pv_uci": solution_line,
        "best_move_uci": solution_line[0],
        "best_move_san": sans[0],
        "side_to_move": side,
        "rating": rating,
        "difficulty_tier": tier,
        "theme": primary_theme,
        "themes": list(dict.fromkeys(mapped_themes)),
        "mate_in": mate_in,
        "hint_prompt": format_spoiler_free_hint(side, primary_theme, mate_in),
        "explanation": exp,
        "source_type": "general_puzzle",
    }
    return puzzle, pos_key


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch balanced unique Lichess puzzles")
    parser.add_argument("--target", type=int, default=3000)
    parser.add_argument("--max-scan", type=int, default=350000)
    parser.add_argument("--timeout", type=float, default=180.0)
    args = parser.parse_args()

    target = args.target
    scale = target / sum(TIER_QUOTAS.values())
    tier_caps = {k: max(1, int(round(v * scale))) for k, v in TIER_QUOTAS.items()}
    # Adjust rounding drift
    diff = target - sum(tier_caps.values())
    tier_caps["intermediate"] += diff

    theme_caps = {k: max(1, int(round(v * scale))) for k, v in THEME_RESERVE.items()}
    side_cap = target // 2 + 10

    seen_ids: Set[str] = set()
    seen_pos: Set[str] = set()
    collected: List[Dict[str, Any]] = []
    tier_counts: Counter = Counter()
    theme_counts: Counter = Counter()
    side_counts: Counter = Counter()

    scanned = 0
    print(f"Streaming {LICHESS_URL} for target={target} unique balanced puzzles...")
    print("Tier targets:", tier_caps)

    with httpx.stream("GET", LICHESS_URL, follow_redirects=True, timeout=args.timeout) as resp:
        resp.raise_for_status()
        dctx = zstd.ZstdDecompressor()

        class HttpxRawReader(io.RawIOBase):
            def __init__(self, iterator):
                self._iter = iterator
                self._buf = b""

            def readable(self):
                return True

            def readinto(self, b):
                while not self._buf:
                    try:
                        self._buf = next(self._iter)
                    except StopIteration:
                        return 0
                n = min(len(b), len(self._buf))
                b[:n] = self._buf[:n]
                self._buf = self._buf[n:]
                return n

        raw = HttpxRawReader(resp.iter_bytes(chunk_size=65536))
        with dctx.stream_reader(raw) as reader:
            text_stream = io.TextIOWrapper(reader, encoding="utf-8", errors="ignore", newline="")
            csv_reader = csv.reader(text_stream)
            header = next(csv_reader, None)
            if not header or "PuzzleId" not in header[0]:
                raise RuntimeError(f"Unexpected Lichess CSV header: {header}")

            for row in csv_reader:
                scanned += 1
                if scanned > args.max_scan or len(collected) >= target:
                    break

                # Quick pre-filter on rating & themes BEFORE constructing python-chess Board
                if len(row) < 8:
                    continue
                try:
                    r = int(row[3])
                except ValueError:
                    continue
                if r < 400 or r > 2699:
                    continue
                t_name = rating_to_tier(r)
                if tier_counts[t_name] >= tier_caps[t_name]:
                    continue

                pid = row[0].strip()
                if pid in seen_ids:
                    continue

                # Check if row mentions at least one theme we care about
                row_themes = row[7]
                has_needed_theme = False
                for lt, mt in LICHESS_THEME_MAP.items():
                    if lt in row_themes:
                        if theme_counts[mt] < theme_caps.get(mt, 100):
                            has_needed_theme = True
                            break
                # After most themes have filled, allow any mapped theme to top up tier quotas
                if not has_needed_theme and scanned < 120000:
                    continue

                parsed = parse_and_validate_row(row)
                if not parsed:
                    continue
                puzzle, pos_key = parsed
                if pos_key in seen_pos or puzzle["puzzle_id"] in seen_ids:
                    continue

                side = puzzle["side_to_move"]
                if side_counts[side] >= side_cap:
                    continue

                p_theme = puzzle["theme"]
                # Avoid over-flooding common themes early on
                if theme_counts[p_theme] >= int(theme_caps.get(p_theme, 200) * 1.35) and scanned < 160000:
                    continue

                seen_ids.add(puzzle["puzzle_id"])
                seen_pos.add(pos_key)
                collected.append(puzzle)
                tier_counts[puzzle["difficulty_tier"]] += 1
                theme_counts[p_theme] += 1
                side_counts[side] += 1

                if len(collected) % 500 == 0:
                    print(
                        f"  ...collected {len(collected)}/{target} (scanned {scanned:,}) "
                        f"W:{side_counts['white']} B:{side_counts['black']}"
                    )

    if len(collected) < 2000:
        raise RuntimeError(f"Only collected {len(collected)} puzzles (scanned {scanned}).")

    # Sort nicely by rating ascending (with deterministic tie-break by puzzle_id) for Puzzle Journey progression
    collected.sort(key=lambda p: (p["rating"], p["puzzle_id"]))

    BUNDLE_PATH.parent.mkdir(parents=True, exist_ok=True)
    BUNDLE_PATH.write_text(json.dumps(collected, separators=(",", ":")), encoding="utf-8")

    print(f"\nSaved {len(collected)} unique python-chess-validated puzzles to {BUNDLE_PATH}")
    print(f"File size: {BUNDLE_PATH.stat().st_size:,} bytes (scanned {scanned:,} Lichess rows)")
    print("Side split:", dict(side_counts))
    print("By difficulty tier:", dict(tier_counts))
    print("By primary theme:", dict(theme_counts.most_common()))
    print("By mate_in:", dict(Counter(p["mate_in"] for p in collected if p.get("mate_in"))))


if __name__ == "__main__":
    main()
