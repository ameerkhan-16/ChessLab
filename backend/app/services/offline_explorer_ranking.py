"""Offline/Book Opening Explorer popularity ranking.

Combines:
1. A built-in popularity table for common positions in the first 4-6 moves
   (rough percentages from master / Lichess statistics).
2. Weighted ECO book line counts (how many ECO lines pass through each move,
   with common/mainline opening names weighted higher).
3. Alphabetical order only to break exact ties.
"""
from __future__ import annotations

from typing import Dict, Iterable, List, Optional, Tuple
import chess


def normalize_pos_key(fen_or_epd: str) -> str:
    """Return the first 3 FEN fields (pieces, turn, castling) for table lookup."""
    parts = fen_or_epd.strip().split()
    return " ".join(parts[:3])


# Sequence of SAN moves -> rough popularity percentages for continuations
_POPULAR_LINE_SPECS: List[Tuple[Tuple[str, ...], Dict[str, int]]] = [
    # Start position
    ((), {"e4": 45, "d4": 35, "Nf3": 9, "c4": 6, "g3": 2, "b3": 1, "f4": 1, "Nc3": 1}),
    # Move 1 responses
    (("e4",), {"c5": 42, "e5": 25, "e6": 12, "c6": 9, "d6": 4, "d5": 4, "Nf6": 2, "g6": 1, "Nc6": 1}),
    (("d4",), {"Nf6": 48, "d5": 30, "e6": 9, "f5": 4, "d6": 4, "g6": 3, "c5": 2}),
    (("c4",), {"e5": 30, "Nf6": 28, "c5": 18, "e6": 10, "c6": 6, "g6": 5, "f5": 2, "b6": 1}),
    (("Nf3",), {"d5": 36, "Nf6": 34, "c5": 12, "g6": 8, "e6": 5, "d6": 3, "c6": 2}),
    # 1.e4 e5
    (("e4", "e5"), {"Nf3": 75, "Bc4": 9, "Nc3": 7, "f4": 4, "d4": 3, "c3": 1, "d3": 1}),
    (("e4", "e5", "Nf3"), {"Nc6": 72, "Nf6": 17, "d6": 8, "f5": 1, "Bc5": 1, "Qe7": 1}),
    (("e4", "e5", "Nf3", "Nc6"), {"Bb5": 44, "Bc4": 32, "d4": 12, "Nc3": 8, "c3": 4}),
    (("e4", "e5", "Nf3", "Nf6"), {"Nxe5": 62, "d4": 28, "Nc3": 7, "Bc4": 3}),
    # 1.e4 c5 (Sicilian)
    (("e4", "c5"), {"Nf3": 68, "Nc3": 12, "c3": 10, "d4": 5, "f4": 2, "Bb5": 2, "g3": 1}),
    (("e4", "c5", "Nf3"), {"d6": 46, "Nc6": 32, "e6": 16, "g6": 4, "a6": 2}),
    (("e4", "c5", "Nf3", "d6"), {"d4": 84, "Bb5+": 10, "c3": 3, "Bc4": 3}),
    (("e4", "c5", "Nf3", "Nc6"), {"d4": 68, "Bb5": 22, "Nc3": 6, "c3": 4}),
    (("e4", "c5", "Nf3", "e6"), {"d4": 78, "d3": 10, "c3": 6, "b3": 6}),
    # Other 1.e4 defenses
    (("e4", "e6"), {"d4": 82, "d3": 8, "Nf3": 6, "Nc3": 2, "c4": 2}),
    (("e4", "c6"), {"d4": 76, "Nc3": 10, "Nf3": 6, "c4": 5, "d3": 3}),
    (("e4", "d5"), {"exd5": 88, "e5": 5, "Nc3": 5, "d4": 2}),
    (("e4", "d6"), {"d4": 82, "Nf3": 8, "Nc3": 6, "f4": 4}),
    (("e4", "Nf6"), {"e5": 80, "Nc3": 12, "d3": 4, "Bc4": 4}),
    # 1.d4 main lines
    (("d4", "d5"), {"c4": 66, "Nf3": 18, "Bf4": 10, "e3": 4, "Nc3": 1, "Bg5": 1}),
    (("d4", "d5", "c4"), {"e6": 40, "c6": 34, "dxc4": 16, "Nf6": 5, "Nc6": 3, "e5": 2}),
    (("d4", "Nf6"), {"c4": 68, "Nf3": 20, "Bf4": 7, "Bg5": 3, "Nc3": 1, "c3": 1}),
    (("d4", "Nf6", "c4"), {"e6": 38, "g6": 36, "c5": 14, "e5": 5, "d6": 4, "c6": 3}),
    (("d4", "Nf6", "c4", "e6"), {"Nc3": 48, "Nf3": 44, "g3": 7, "Bg5": 1}),
    (("d4", "Nf6", "c4", "g6"), {"Nc3": 76, "Nf3": 14, "g3": 6, "f3": 4}),
]


def _build_popularity_table() -> Dict[str, Dict[str, int]]:
    table: Dict[str, Dict[str, int]] = {}
    for moves, weights in _POPULAR_LINE_SPECS:
        board = chess.Board()
        for san in moves:
            board.push_san(san)
        table[normalize_pos_key(board.fen())] = dict(weights)
    return table


POPULAR_POSITIONS: Dict[str, Dict[str, int]] = _build_popularity_table()

_COMMON_OPENING_KEYWORDS = (
    "sicilian",
    "french",
    "caro-kann",
    "ruy lopez",
    "italian",
    "queen's gambit",
    "king's indian",
    "nimzo-indian",
    "slav",
    "grünfeld",
    "grunfeld",
    "english",
    "réti",
    "reti",
    "scotch",
    "petrov",
    "philidor",
    "pirc",
    "modern",
    "scandinavian",
    "dutch",
    "benoni",
    "catalan",
    "london",
    "vienna",
    "four knights",
    "king's gambit",
    "main line",
    "classical",
    "najdorf",
    "dragon",
    "taimanov",
    "sveshnikov",
    "berlin",
    "accepted",
    "declined",
    "exchange",
    "advance",
)


def eco_entry_weight(name: str, ply: int) -> int:
    """Weight ECO lines so common/mainline openings count higher than obscure sidelines."""
    weight = 1
    if ":" not in name:
        weight += 3
    if ply <= 6:
        weight += 1
    lower = name.lower()
    if any(kw in lower for kw in _COMMON_OPENING_KEYWORDS):
        weight += 2
    return weight


def compute_eco_edge_scores(entries: Iterable[object]) -> Dict[str, Dict[str, int]]:
    """Compute weighted ECO line counts for every (epd_before, san) edge."""
    scores: Dict[str, Dict[str, int]] = {}
    for entry in entries:
        moves_san = getattr(entry, "moves_san", None) or ()
        name = getattr(entry, "name", "") or ""
        w = eco_entry_weight(name, len(moves_san))
        board = chess.Board()
        for san in moves_san:
            epd_before = board.epd()
            try:
                board.push_san(san)
            except ValueError:
                break
            by_san = scores.setdefault(epd_before, {})
            by_san[san] = by_san.get(san, 0) + w
    return scores


def rank_book_continuations(
    continuations: Iterable[str],
    fen: str,
    edge_scores: Optional[Dict[str, Dict[str, int]]] = None,
) -> List[Dict[str, object]]:
    """Return sorted continuation dicts: {san, score, popularity_pct}."""
    cont_list = list(continuations)
    if not cont_list:
        return []

    pos_key = normalize_pos_key(fen)
    pop_map = POPULAR_POSITIONS.get(pos_key)

    board = chess.Board(fen)
    epd = board.epd()
    pos_edge_scores = (edge_scores or {}).get(epd, {})

    total_edge = sum(pos_edge_scores.get(san, 0) for san in cont_list)

    ranked: List[Tuple[int, int, str, int]] = []
    for san in cont_list:
        edge_score = pos_edge_scores.get(san, 0)
        pop_pct = pop_map.get(san, 0) if pop_map else 0
        if pop_map is not None:
            # Built-in popularity table strictly orders known moves; ECO score orders any extras
            sort_score = pop_pct * 1_000_000 + edge_score
            est_pct = pop_pct
        else:
            sort_score = edge_score
            if total_edge > 0:
                est_pct = max(1, round((100 * edge_score) / total_edge)) if edge_score > 0 else 0
            else:
                est_pct = round(100 / len(cont_list))
        ranked.append((sort_score, edge_score, san, est_pct))

    ranked.sort(key=lambda item: (-item[0], -item[1], item[2]))
    return [
        {"san": san, "score": sort_score, "popularity_pct": est_pct}
        for sort_score, _, san, est_pct in ranked
    ]
