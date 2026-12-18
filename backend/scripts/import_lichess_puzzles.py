"""Lightweight importer for the Lichess Open Puzzle Database CSV/ZST.

Download https://database.lichess.org/lichess_db_puzzle.csv.zst and run:
  python scripts/import_lichess_puzzles.py --input path/to/lichess_db_puzzle.csv --limit 500
or for .csv.zst (requires `pip install zstandard`):
  python scripts/import_lichess_puzzles.py --input path/to/lichess_db_puzzle.csv.zst --limit 500

Every imported puzzle is validated with python-chess (Moves[0] applied to FEN as
the opponent setup move, Moves[1:] stored as the player solution sequence) and
merged cleanly into backend/data/puzzles/puzzles_bundle.json.
"""
import argparse
import csv
import io
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import chess

ROOT = Path(__file__).resolve().parents[2]
BUNDLE_PATH = ROOT / "backend" / "data" / "puzzles" / "puzzles_bundle.json"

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


def parse_lichess_row(row: Dict[str, str]) -> Optional[Dict[str, Any]]:
    pid = (row.get("PuzzleId") or "").strip()
    fen = (row.get("FEN") or "").strip()
    moves_str = (row.get("Moves") or "").strip()
    rating_raw = (row.get("Rating") or "1200").strip()
    themes_raw = (row.get("Themes") or "").strip().split()
    if not pid or not fen or not moves_str:
        return None

    try:
        rating = int(rating_raw)
        board = chess.Board(fen)
    except ValueError:
        return None

    uci_moves = moves_str.split()
    if len(uci_moves) < 2:
        return None

    # Moves[0] is opponent's last move before the puzzle begins
    try:
        setup_mv = chess.Move.from_uci(uci_moves[0])
        if setup_mv not in board.legal_moves:
            return None
        board.push(setup_mv)
    except ValueError:
        return None

    puzzle_fen = board.fen()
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

    mapped_themes = [LICHESS_THEME_MAP[t] for t in themes_raw if t in LICHESS_THEME_MAP]
    mate_in: Optional[int] = None
    for m_len, key in ((1, "mate_in_1"), (2, "mate_in_2"), (3, "mate_in_3"), (4, "mate_in_4"), (5, "mate_in_5_plus")):
        if key in mapped_themes:
            mate_in = m_len
            break

    primary_theme = mapped_themes[0] if mapped_themes else ("endgame" if "endgame" in themes_raw else "fork")
    side = "white" if board.turn == chess.WHITE else "black"

    return {
        "id": f"lich-{pid}",
        "puzzle_id": pid,
        "puzzle_key": f"lich-{pid}",
        "title": f"Lichess #{pid} ({primary_theme.replace('_', ' ').title()})",
        "fen": puzzle_fen,
        "moves": " ".join(solution_line),
        "solution_line_uci": solution_line,
        "pv_uci": solution_line,
        "best_move_uci": solution_line[0],
        "best_move_san": sans[0],
        "side_to_move": side,
        "rating": rating,
        "difficulty_tier": rating_to_tier(rating),
        "theme": primary_theme,
        "themes": list(dict.fromkeys(mapped_themes or [primary_theme])),
        "mate_in": mate_in,
        "hint_prompt": f"{side.title()} to move — look for a {primary_theme.replace('_', ' ')} tactic.",
        "explanation": f"{sans[0]} starts the winning sequence ({' '.join(sans)}).",
        "source_type": "general_puzzle",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Import Lichess puzzle CSV/ZST into ChessLab bundle.")
    parser.add_argument("--input", required=True, help="Path to lichess_db_puzzle.csv or .csv.zst")
    parser.add_argument("--limit", type=int, default=500, help="Max new puzzles to import")
    parser.add_argument("--min-rating", type=int, default=400)
    parser.add_argument("--max-rating", type=int, default=2600)
    args = parser.parse_args()

    inp = Path(args.input)
    if not inp.exists():
        raise SystemExit(f"Input file not found: {inp}")

    existing: List[Dict[str, Any]] = []
    if BUNDLE_PATH.exists():
        existing = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    seen_keys = {p["puzzle_key"] for p in existing}

    def iter_lines():
        if inp.suffix == ".zst":
            import zstandard as zstd  # type: ignore

            with inp.open("rb") as fh:
                dctx = zstd.ZstdDecompressor()
                with dctx.stream_reader(fh) as reader:
                    text_stream = io.TextIOWrapper(reader, encoding="utf-8")
                    yield from text_stream
        else:
            with inp.open("r", encoding="utf-8") as fh:
                yield from fh

    added = 0
    reader = csv.DictReader(iter_lines())
    for row in reader:
        parsed = parse_lichess_row(row)
        if not parsed:
            continue
        if parsed["puzzle_key"] in seen_keys:
            continue
        if not (args.min_rating <= parsed["rating"] <= args.max_rating):
            continue
        existing.append(parsed)
        seen_keys.add(parsed["puzzle_key"])
        added += 1
        if added >= args.limit:
            break

    BUNDLE_PATH.parent.mkdir(parents=True, exist_ok=True)
    BUNDLE_PATH.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    print(f"Imported {added} new Lichess puzzles. Bundle total: {len(existing)}.")


if __name__ == "__main__":
    main()
