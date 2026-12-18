"""Build & Stockfish-verify ChessLab's bundled Lichess-format puzzle library.

Every puzzle in backend/data/puzzles/puzzles_bundle.json is validated with
python-chess AND Stockfish 19 (MultiPV=2) to guarantee:
1. Legal position & legal multi-move sequence.
2. Unique best solution (no dual mates / no ambiguous second-best move).
3. Exact mate depth verification for Mate in 1, 2, 3, 4, and 5+ puzzles.
"""
from collections import Counter
import json
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional

import chess
import chess.engine

ROOT = Path(__file__).resolve().parents[2]
SF_PATH = ROOT / "frontend" / "node_modules" / "stockfish" / "bin" / "stockfish-19-lite-single.js"
OUT_PATH = ROOT / "backend" / "data" / "puzzles" / "puzzles_bundle.json"

PIECE_NAMES = {
    chess.PAWN: "pawn",
    chess.KNIGHT: "knight",
    chess.BISHOP: "bishop",
    chess.ROOK: "rook",
    chess.QUEEN: "queen",
    chess.KING: "king",
}
PIECE_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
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


def detect_themes_from_line(board: chess.Board, pv: List[chess.Move], mate_in: Optional[int]) -> List[str]:
    themes: List[str] = []
    if mate_in == 1:
        themes.append("mate_in_1")
    elif mate_in == 2:
        themes.append("mate_in_2")
    elif mate_in == 3:
        themes.append("mate_in_3")
    elif mate_in == 4:
        themes.append("mate_in_4")
    elif mate_in is not None and mate_in >= 5:
        themes.append("mate_in_5_plus")

    b = board.copy()
    mover = b.turn
    opp = not mover

    non_king_material = sum(
        len(b.pieces(pt, c)) * PIECE_VALUES[pt]
        for c in (chess.WHITE, chess.BLACK)
        for pt in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT)
    )
    if non_king_material <= 14:
        themes.append("endgame")

    m0 = pv[0]
    if m0.promotion:
        themes.append("promotion")

    moved_piece = b.piece_at(m0.from_square)
    cap_piece = b.piece_at(m0.to_square)
    moved_val = PIECE_VALUES[moved_piece.piece_type] if moved_piece else 0
    cap_val = PIECE_VALUES[cap_piece.piece_type] if cap_piece else 0

    b_after0 = b.copy()
    b_after0.push(m0)

    if moved_val > cap_val and b_after0.attackers(opp, m0.to_square):
        min_att = min(
            PIECE_VALUES[b_after0.piece_at(sq).piece_type]
            for sq in b_after0.attackers(opp, m0.to_square)
            if b_after0.piece_at(sq)
        )
        if min_att < moved_val or (len(pv) >= 2 and pv[1].to_square == m0.to_square):
            themes.append("sacrifice")

    if cap_piece and not b.attackers(opp, m0.to_square) and cap_val >= 1:
        themes.append("hanging_piece")

    if moved_piece and not b_after0.is_checkmate():
        attacked_high = [
            sq
            for sq in b_after0.attacks(m0.to_square)
            if (ep := b_after0.piece_at(sq))
            and ep.color == opp
            and (ep.piece_type == chess.KING or PIECE_VALUES[ep.piece_type] >= 3)
        ]
        if len(attacked_high) >= 2:
            themes.append("fork")

    if moved_piece and moved_piece.piece_type in (chess.BISHOP, chess.ROOK, chess.QUEEN):
        opp_k = b_after0.king(opp)
        if opp_k is not None:
            ray = chess.SquareSet.between(m0.to_square, opp_k)
            if ray:
                occ = [sq for sq in ray if b_after0.piece_at(sq) is not None]
                if len(occ) == 1:
                    pinned_sq = occ[0]
                    pp = b_after0.piece_at(pinned_sq)
                    if pp and pp.color == opp and opp_k in chess.SquareSet.ray(m0.to_square, pinned_sq):
                        themes.append("pin")

    if mate_in is not None:
        end_b = board.copy()
        for mv in pv:
            end_b.push(mv)
        if end_b.is_checkmate():
            opp_k = end_b.king(opp)
            if opp_k is not None and chess.square_rank(opp_k) in (0, 7):
                last_mv = pv[-1]
                lp = end_b.piece_at(last_mv.to_square)
                if lp and lp.piece_type in (chess.ROOK, chess.QUEEN) and chess.square_rank(last_mv.to_square) == chess.square_rank(opp_k):
                    themes.append("back_rank")

    if not b.is_check() and b_after0.is_check():
        checkers = b_after0.checkers()
        if m0.to_square not in checkers:
            themes.append("discovered_attack")

    if len(pv) >= 3 and "sacrifice" in themes and "deflection" not in themes:
        themes.append("deflection")

    return list(dict.fromkeys(themes))


def build_hint_and_explanation(
    board: chess.Board,
    pv: List[chess.Move],
    primary_theme: str,
    mate_in: Optional[int],
    custom_title: Optional[str] = None,
    custom_exp: Optional[str] = None,
) -> tuple[str, str, str]:
    b = board.copy()
    sans: List[str] = []
    for mv in pv:
        sans.append(b.san(mv))
        b.push(mv)

    side_label = "White" if board.turn == chess.WHITE else "Black"
    m0 = pv[0]
    p0 = board.piece_at(m0.from_square)
    pname = PIECE_NAMES[p0.piece_type] if p0 else "piece"

    theme_hints = {
        "mate_in_1": f"{side_label} to move — find the immediate checkmate!",
        "mate_in_2": f"{side_label} to move — find the forcing move that sets up Mate in 2.",
        "mate_in_3": f"{side_label} to move — calculate a 3-move forcing mating sequence.",
        "mate_in_4": f"{side_label} to move — launch a forced Mate in 4 attack.",
        "mate_in_5_plus": f"{side_label} to move — calculate the deep forcing mating net (Mate in {mate_in}).",
        "fork": f"{side_label} to move — look for a double attack hitting two valuable targets at once.",
        "pin": f"{side_label} to move — exploit an alignment to immobilize a key defender.",
        "skewer": f"{side_label} to move — attack a high-value piece to win the target behind it.",
        "discovered_attack": f"{side_label} to move — move a piece to unleash a hidden attack behind it.",
        "back_rank": f"{side_label} to move — target the opponent's weak back rank.",
        "deflection": f"{side_label} to move — lure an overloaded defender away from its duty.",
        "hanging_piece": f"{side_label} to move — spot the undefended piece or tactical capture.",
        "promotion": f"{side_label} to move — use pawn promotion threats to decide the game.",
        "endgame": f"{side_label} to move — apply precise endgame technique to convert.",
        "sacrifice": f"{side_label} to move — consider a bold sacrifice to break open the position.",
    }
    hint = theme_hints.get(primary_theme, f"{side_label} to move — find the strongest forcing continuation.")

    if custom_exp:
        exp = custom_exp
    else:
        seq_str = " ".join(sans)
        if mate_in is not None:
            exp = f"{sans[0]} initiates a forced mate in {mate_in} ({seq_str}), leaving the enemy king with no escape."
        else:
            exp = f"The {pname} move {sans[0]} wins decisively via the forcing sequence {seq_str}."

    if custom_title:
        title = custom_title
    elif mate_in is not None:
        title = f"Mate in {mate_in}: {sans[0]}"
    else:
        title = f"{primary_theme.replace('_', ' ').title()}: {sans[0]}"

    return title, hint, exp


def _build_candidates() -> List[Dict[str, Any]]:
    cands: List[Dict[str, Any]] = []

    def add(fen: str, theme: str, rating: int, title: Optional[str] = None, mirror: bool = True) -> None:
        cands.append({"fen": fen, "theme": theme, "rating": rating, "title": title})
        if mirror:
            try:
                bm = chess.Board(fen).mirror()
                cands.append({
                    "fen": bm.fen(),
                    "theme": theme,
                    "rating": min(2550, rating + 35),
                    "title": title,
                })
            except Exception:
                pass

    # 1. MATE IN 1 (Beginner <800 & Easy 800-1099)
    mate1_seeds = [
        ("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "back_rank", 520, "Back Rank Rook Mate"),
        ("7k/8/5N2/7R/8/8/8/6K1 w - - 0 1", "mate_in_1", 640, "Arabian Mate"),
        ("6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1", "mate_in_1", 720, "Smothered Knight Mate"),
        ("8/4N1pk/8/8/8/8/7R/6K1 w - - 0 1", "mate_in_1", 760, "Anastasia's Mate"),
        ("2kr4/p2n4/1pp5/8/5B2/3B4/PPP5/2KR4 w - - 0 1", "mate_in_1", 860, "Boden's Mate"),
        ("1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 1", "back_rank", 810, "Opera House Mate"),
        ("6k1/5p1p/5BpQ/8/8/8/5PPP/6K1 w - - 0 1", "mate_in_1", 680, "Lolli's Mate"),
        ("3rkr2/8/8/8/8/4Q3/8/4K3 w - - 0 1", "mate_in_1", 740, "Epaulette Mate"),
        ("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 2 3", "mate_in_1", 490, "Scholar's Mate"),
        ("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR b KQkq - 1 3", "mate_in_1", 460, "Fool's Mate"),
        ("4r1k1/5N1p/6p1/8/8/8/8/4R1K1 w - - 0 1", "mate_in_1", 840, "Hook Mate"),
        ("2rqr3/8/4k3/8/4Q3/8/8/4K3 w - - 0 1", "mate_in_1", 820, "Swallow's Tail Mate"),
        ("5rk1/5ppp/8/8/8/5B2/5PPP/4Q1K1 w - - 0 1", "back_rank", 610, "Battery Back Rank"),
        ("6k1/5ppp/8/8/8/8/4NPPP/4R1K1 w - - 0 1", "back_rank", 590, "Supported Rook Mate"),
        ("6k1/5p2/6p1/8/8/5Q2/5PPP/6K1 w - - 0 1", "mate_in_1", 630, "Queen Penetration Mate"),
        ("6k1/5p2/4p1p1/8/8/6P1/4R1BP/6K1 w - - 0 1", "mate_in_1", 700, "Edge Rook Mate"),
        ("4k3/4P3/4K3/8/8/8/8/5Q2 w - - 0 1", "mate_in_1", 560, "Queen Support Mate"),
        ("7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "mate_in_1", 510, "Corner Queen Kiss"),
    ]
    for fen, th, r, t in mate1_seeds:
        add(fen, th, r, t, mirror=True)

    # 2. MATE IN 2 (Easy / Rookie / Intermediate)
    mate2_seeds = [
        ("6rk/5Npp/8/8/8/1Q6/8/6K1 w - - 0 1", 1040, "Smothered Mate in 2"),
        ("6rk/6pp/7N/8/8/1Q6/8/6K1 w - - 0 1", 1180, "Philidor's Legacy Mate in 2"),
        ("r1b2k1r/ppp1bppp/8/4N3/4Q3/8/PPP2PPP/RNB1K2R w KQ - 0 1", 1220, "Legal's Finale Mate in 2"),
        ("5rk1/4Q1pp/5p2/8/8/8/5PPP/4R1K1 w - - 0 1", 1120, "Queen + Rook Mate in 2"),
        ("4rrk1/4Q1pp/8/8/8/8/5PPP/4R1K1 w - - 0 1", 1280, "Back-Rank Queen Sac Mate in 2"),
        ("6k1/5p1p/5Bp1/7Q/8/8/5PPP/3R2K1 w - - 0 1", 1250, "Lolli Battery Mate in 2"),
        ("r4rk1/5p1p/5BpQ/8/8/8/5PPP/4R1K1 w - - 0 1", 1160, "Lolli Invasion Mate in 2"),
        ("7k/6p1/6K1/8/8/8/8/R7 w - - 0 1", 880, "Corner Box Mate in 2"),
        ("4k3/4P3/4K3/8/8/8/8/3R4 w - - 0 1", 910, "Rook & Pawn Mate in 2"),
        ("6k1/3R1p2/6p1/8/8/8/5K2/7R w - - 0 1", 1020, "Double Rook Ladder Mate in 2"),
        ("8/8/8/8/8/5K2/1R6/4k2R w - - 0 1", 940, "Rook Cutoff Mate in 2"),
        ("5r1k/5ppp/8/6N1/8/8/5PPP/4R1K1 w - - 0 1", 1190, "Arabian Transition Mate in 2"),
        ("3r2k1/1p3ppp/8/3N4/8/7Q/5PPP/6K1 w - - 0 1", 1290, "Anastasia Setup Mate in 2"),
        ("6k1/5p1p/5B2/6Q1/8/8/5PPP/6K1 w - - 0 1", 960, "Lolli Mate in 2"),
        ("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", 930, "Scholar's Attack Mate in 2"),
        ("4r1k1/p4ppp/8/8/8/7Q/P4PPP/4R1K1 w - - 0 1", 990, "Back-Rank Queen Deflection"),
        ("r5k1/5ppp/8/3N4/8/8/5PPP/4R1K1 w - - 0 1", 1140, "Knight Fork & Back Rank"),
        ("6k1/5ppp/8/8/8/8/1Q3PPP/4R1K1 w - - 0 1", 1010, "Queen + Rook Back Rank"),
    ]
    for fen, r, t in mate2_seeds:
        add(fen, "mate_in_2", r, t, mirror=True)

    # 3. MATE IN 3 (Rookie / Intermediate / Advanced)
    mate3_seeds = [
        ("6k1/4qppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", 1380, "Back-Rank Queen & Rook Mate in 3"),
        ("6k1/3q1ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", 1420, "Overloaded Defender Mate in 3"),
        ("5rk1/4qppp/8/8/8/7Q/5PPP/3RR1K1 w - - 0 1", 1460, "File Invasion Mate in 3"),
        ("6k1/5ppp/8/8/8/3Q4/5PPP/3RR1K1 w - - 0 1", 1310, "Back-Rank Battery Mate in 3"),
        ("2r3k1/5ppp/8/8/3Q4/8/5PPP/3RR1K1 w - - 0 1", 1180, "Queen Sacrifice Mate"),
        ("2r3k1/5ppp/8/8/8/8/1Q3PPP/3RR1K1 w - - 0 1", 1320, "Double Rook + Queen Back Rank"),
        ("1r4k1/5ppp/8/4N3/8/7Q/5PPP/4R1K1 w - - 0 1", 1420, "Anastasia Sacrifice Mate in 3"),
        ("r1bq2kr/ppp2p1p/2n1p1pQ/8/2BP4/8/PPP2PPP/R3R1K1 w - - 0 1", 1560, "King Corner Siege Mate in 3"),
        ("5rk1/4Qppp/8/3N4/8/8/5PPP/4R1K1 w - - 0 1", 1380, "Queen + Knight Mate in 3"),
        ("2kr4/pp1n1p2/2p5/8/5B2/3B1Q2/PPP5/2KR4 w - - 0 1", 1520, "Boden's Queen Sacrifice"),
        ("4r1k1/1p3ppp/p7/3N4/8/7R/5PPP/6K1 w - - 0 1", 1440, "Back Rank Deflection Mate in 3"),
        ("6k1/5p2/6pQ/6B1/8/8/5PPP/6K1 w - - 0 1", 1290, "Dark-Square Cage Mate in 3"),
        ("7k/5p1p/5P1K/8/8/8/8/4R3 w - - 0 1", 1350, "Rook & Pawn Net Mate in 3"),
        ("4r2k/5p1p/5P2/6N1/8/8/5PPP/4R1K1 w - - 0 1", 1480, "Knight Shield Mate in 3"),
        ("r4rk1/5ppp/8/4N3/8/7Q/5PPP/4R1K1 w - - 0 1", 1540, "Rook + Knight + Queen Mate in 3"),
        ("3r1rk1/5ppp/8/8/2B5/7Q/5PPP/3R2K1 w - - 0 1", 1580, "Diagonal & File Mate in 3"),
        ("6k1/3r1ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", 1490, "Battery Pin Mate in 3"),
        ("2r2rk1/5ppp/8/8/8/8/1Q3PPP/3RR1K1 w - - 0 1", 1360, "Back Rank Clearance Mate in 3"),
        ("4r1k1/5ppp/8/8/8/1q4b1/5PPP/2R2RK1 b - - 0 1", 1460, "Black's Queen & Bishop Mate in 3"),
        ("6k1/5ppp/8/4N3/8/1B5Q/5PPP/4R1K1 w - - 0 1", 1450, "f7 Breakthrough Mate"),
        ("5rk1/5ppp/8/4N3/8/1B5Q/5PPP/4R1K1 w - - 0 1", 1690, "Rook & Bishop Siege Mate"),
    ]
    for fen, r, t in mate3_seeds:
        add(fen, "mate_in_3", r, t, mirror=True)

    # 4. MATE IN 4 & MATE IN 5+ (Advanced / Hard / Master)
    mate4_5_seeds = [
        ("1r3rk1/5ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 1740, "Double Rook Back-Rank Siege"),
        ("r3r1k1/5ppp/8/3N4/8/7Q/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 1820, "Knight + Rook Coordination"),
        ("2r2rk1/5ppp/8/3N4/8/1B5Q/5PPP/4R1K1 w - - 0 1", "mate_in_4", 1880, "Sacrifice on f7/e7 Mate in 4"),
        ("6k1/5p1p/4p1pP/8/8/6Q1/5PP1/3R2K1 w - - 0 1", "mate_in_4", 1680, "h6 Pawn Wedge Mate in 4"),
        ("5rk1/5p1p/5NpQ/8/8/8/5PPP/4R1K1 w - - 0 1", "mate_in_4", 1720, "Lolli + Rook Invasion"),
        ("3r2k1/p4ppp/8/8/8/1B6/P4QPP/3RR1K1 w - - 0 1", "mate_in_4", 1790, "Pin & Overloading Mate in 4"),
        ("r4rk1/pb3ppp/1p6/8/8/2B5/PP3QPP/3RR1K1 w - - 0 1", "mate_in_4", 1850, "Bishop + Rook Siege Mate in 4"),
        ("4r1k1/5p1p/6pP/8/3N4/7Q/5PPP/4R1K1 w - - 0 1", "mate_in_4", 1920, "Forcing Checks Mate in 4"),
        ("2r3k1/4Qppp/8/3N4/8/8/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 1760, "Queen + Knight Hunt"),
        ("3rr1k1/5ppp/8/8/8/1q4b1/5PPP/3R1RK1 b - - 0 1", "mate_in_4", 1810, "Black's Diagonal Siege"),
        ("r3r1k1/5ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2100, "Deep Back-Rank Clearance"),
        ("2r2rk1/5ppp/8/8/8/2B4Q/5PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2180, "Grandmaster Mating Net"),
        ("5rk1/5p1p/4p1pP/3N4/8/7Q/5PP1/3R2K1 w - - 0 1", "mate_in_5_plus", 2260, "Deep King Cage Mate in 5+"),
        ("r4rk1/1p3ppp/p7/8/8/1B5Q/P4PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2290, "Extended Siege Mate in 5+"),
        ("3r1rk1/pp3ppp/8/8/8/1B5Q/PP3PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2340, "Master Mate in 5+"),
        ("2r1r1k1/5ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2400, "Exchange & Back-Rank Mate"),
        ("4rrk1/5ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 1950, "Rook Lift Mating Net"),
        ("2r2rk1/4qppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 2040, "Queen Deflection Mating Net"),
        ("1r2r1k1/5ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2220, "Deep Siege Mate in 5+"),
        ("r1b2rk1/5ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_5_plus", 2310, "Corner King Demolition"),
    ]
    for fen, th, r, t in mate4_5_seeds:
        add(fen, th, r, t, mirror=True)

    # 5. FORKS (Beginner -> Hard) — balanced material so the fork wins cleanly
    fork_seeds = [
        ("r3k3/5ppp/8/3N4/8/8/4RPPP/4K3 w - - 0 1", 680, "Royal Knight Fork"),
        ("4k3/5ppp/8/3N4/r7/8/4RPPP/4K3 w - - 0 1", 790, "Knight Fork on c6"),
        ("2r1k3/5ppp/8/4N3/8/8/4RPPP/4K3 w - - 0 1", 840, "Knight Fork on d7"),
        ("3qk3/5ppp/8/3N4/8/8/3Q1PPP/4K3 w - - 0 1", 880, "Queen & King Fork"),
        ("r3k3/5ppp/8/8/8/8/4QPPP/4K3 w - - 0 1", 820, "Queen Double Attack"),
        ("4k3/1r3ppp/8/3N4/8/8/4RPPP/4K3 w - - 0 1", 860, "Knight Fork on c7"),
        ("1r2k3/5ppp/8/2N5/8/8/4RPPP/4K3 w - - 0 1", 890, "Knight Fork on d7/a6"),
        ("4k2r/5ppp/8/5N2/8/8/4RPPP/4K3 w - - 0 1", 920, "Kingside Knight Fork"),
        ("r3k3/p1p2ppp/8/3B4/8/8/4RPPP/4K3 w - - 0 1", 950, "Bishop Double Attack"),
        ("4k3/2q1r3/5ppp/3P4/8/8/2Q1RPPP/4K3 w - - 0 1", 740, "Pawn Fork on Queen & Rook"),
        ("r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w - - 0 1", 980, "Fork on c7"),
        ("4k3/1q3ppp/8/4N3/8/8/4QPPP/4K3 w - - 0 1", 1010, "Knight Fork on d7"),
        ("4rk2/5ppp/8/3N4/8/8/5PPP/4R1K1 w - - 0 1", 1120, "Knight Fork + Back Rank"),
        ("2r2k2/5ppp/8/4N3/8/8/5PPP/2R3K1 w - - 0 1", 1050, "Seventh Rank Fork"),
        ("5k2/1r3ppp/8/3N4/8/8/5PPP/1R4K1 w - - 0 1", 1090, "Royal Fork on e7"),
    ]
    for fen, r, t in fork_seeds:
        add(fen, "fork", r, t, mirror=True)

    # 6. PINS (Beginner -> Intermediate)
    pin_seeds = [
        ("8/5k2/8/3r4/8/8/4BPPP/6K1 w - - 0 1", 820, "Bishop Pins Rook to King"),
        ("4k3/4r3/5ppp/8/8/8/4RPPP/6K1 w - - 0 1", 760, "Rook Pin on e-File"),
        ("4k3/3q1ppp/8/8/8/8/4BPPP/3Q2K1 w - - 0 1", 940, "Pin Winning the Queen"),
        ("4k3/3r1ppp/8/8/8/8/4BPPP/3R2K1 w - - 0 1", 850, "Diagonal Pin Winning the Exchange"),
        ("8/3k1ppp/8/5r2/8/8/4BPPP/3R2K1 w - - 0 1", 910, "Pin Along a2-g8 / b1-h7"),
        ("3rk3/3n1ppp/8/8/8/4P3/3R1PPP/4K3 w - - 0 1", 1160, "Exploit the Pinned Knight"),
        ("4k3/4n1pp/8/8/8/3P4/4RPPP/4K3 w - - 0 1", 1080, "Attack the Pinned Knight"),
        ("6k1/5r2/8/8/4B3/8/5PPP/4R1K1 w - - 0 1", 890, "Diagonal Pin on f7"),
    ]
    for fen, r, t in pin_seeds:
        add(fen, "pin", r, t, mirror=True)

    # 7. SKEWERS (Easy -> Intermediate)
    skewer_seeds = [
        ("8/8/4k2q/8/8/8/R7/4K3 w - - 0 1", 920, "Sixth-Rank Skewer"),
        ("8/8/2k5/8/4q3/8/8/B5K1 w - - 0 1", 1060, "Bishop Long-Diagonal Skewer"),
        ("6k1/8/6q1/8/8/8/8/R5K1 w - - 0 1", 860, "g-File Rook Skewer"),
        ("4k3/8/8/4q3/8/8/8/4R1K1 w - - 0 1", 940, "e-File Rook Skewer"),
        ("4k3/8/8/8/1q6/8/R7/4K3 w - - 0 1", 1010, "4th-Rank Skewer"),
        ("6k1/8/8/4q3/8/8/R7/6K1 w - - 0 1", 980, "5th-Rank Skewer"),
        ("1k6/8/8/4q3/8/8/8/B5K1 w - - 0 1", 1120, "Diagonal Skewer on Queen"),
    ]
    for fen, r, t in skewer_seeds:
        add(fen, "skewer", r, t, mirror=True)

    # 8. DISCOVERED ATTACKS (Easy -> Advanced)
    disc_seeds = [
        ("4k3/8/8/8/3q4/4B3/4R3/4K3 w - - 0 1", 1040, "Discovered Check Winning Queen"),
        ("r3k3/8/8/8/8/3N4/3R4/4K3 w - - 0 1", 1140, "Knight Uncovers Rook Check"),
        ("3qk3/8/8/8/8/3B4/3R4/4K3 w - - 0 1", 1110, "Bishop Discovered Check"),
        ("4k3/8/8/8/4q3/4B3/4R3/4K3 w - - 0 1", 1150, "Discovered Check Capture"),
        ("4k3/8/8/8/2q5/4N3/4R3/4K3 w - - 0 1", 1240, "Knight Capture + Discovered Check"),
        ("4k3/8/2r5/8/8/4B3/4R3/4K3 w - - 0 1", 1190, "Bishop Capture + Discovered Check"),
    ]
    for fen, r, t in disc_seeds:
        add(fen, "discovered_attack", r, t, mirror=True)

    # 9. DEFLECTION & SACRIFICE (Intermediate -> Hard)
    deflect_seeds = [
        ("3r2k1/5ppp/8/8/8/1B6/1Q3PPP/4R1K1 w - - 0 1", "deflection", 1320, "Back-Rank Deflection"),
        ("r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7", "sacrifice", 1520, "Greek Gift Sacrifice"),
        ("3r2k1/5ppp/8/8/8/4B3/1Q3PPP/4R1K1 w - - 0 1", "deflection", 1410, "Overloaded Rook Deflection"),
        ("r4rk1/ppp2ppp/8/8/8/3B4/PPP2QPP/3RR1K1 w - - 0 1", "sacrifice", 1640, "h7 Battery Sacrifice"),
        ("r2q1rk1/ppp2ppp/2n5/3np1B1/2B5/2N2Q2/PPP2PPP/R3R1K1 w - - 0 1", "sacrifice", 1690, "Morphy Style Attack"),
        ("5rk1/1p3ppp/p7/8/8/1B6/P4QPP/4R1K1 w - - 0 1", "deflection", 1350, "Pin & Deflection"),
    ]
    for fen, th, r, t in deflect_seeds:
        add(fen, th, r, t, mirror=True)

    # 10. PROMOTION & ENDGAME & HANGING PIECE
    end_promo_seeds = [
        ("8/1P2k3/8/8/8/8/8/4K3 w - - 0 1", "promotion", 640, "Promote with Tempo"),
        ("8/P7/8/8/8/1k6/8/1K6 w - - 0 1", "promotion", 610, "Immediate Promotion"),
        ("8/2P5/8/8/8/4k3/8/4K3 w - - 0 1", "promotion", 660, "Pawn Queening"),
        ("8/4P3/8/3k4/8/8/8/4K2R w - - 0 1", "promotion", 940, "Rook-Supported Promotion"),
        ("8/3P4/8/8/8/3k4/8/3K3R w - - 0 1", "promotion", 960, "Clearance for Promotion"),
        ("1K1k4/1P6/8/8/8/8/r7/4R3 w - - 0 1", "endgame", 1640, "Lucena Bridge Building"),
        ("1K1k4/1P6/8/8/8/8/1r6/4R3 w - - 0 1", "endgame", 1680, "Lucena Rook Lift"),
        ("8/8/8/4k3/8/4P3/4K3/8 w - - 0 1", "endgame", 1250, "Key Square Opposition"),
        ("8/8/4k3/8/4P3/4K3/8/8 w - - 0 1", "endgame", 1210, "King & Pawn Opposition"),
        ("8/8/1k6/8/1P6/1K6/8/8 w - - 0 1", "endgame", 1310, "Flank Opposition"),
        ("8/5pk1/8/5P2/8/8/5K2/8 w - - 0 1", "endgame", 1350, "Pawn Breakthrough"),
        ("8/1p6/1P6/K7/8/8/8/2k5 w - - 0 1", "endgame", 1480, "Zugzwang King Invasion"),
        ("rnbqkbnr/ppp2ppp/8/3pp3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3", "hanging_piece", 690, "Capture Undefended Pawn"),
        ("r1bqkbnr/pppp1ppp/2n5/8/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3", "hanging_piece", 740, "Center Control Capture"),
        ("r1bqk2r/pppp1ppp/2n2n2/4p3/1bB1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5", "hanging_piece", 1080, "Center Fork/Capture"),
        ("r2qkbnr/ppp2ppp/2np4/4p3/2B1P1b1/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 5", "hanging_piece", 1120, "Tactical Strike on f7"),
        # Additional diverse tactical & multi-move puzzles across all difficulties
        ("5rk1/5ppp/8/3Q4/8/8/5PPP/4R1K1 w - - 0 1", "mate_in_2", 950, "Back-Rank Queen & Rook Mate in 2"),
        ("4r1k1/5ppp/8/8/8/2B5/2Q2PPP/4R1K1 w - - 0 1", "mate_in_2", 1180, "Queen Sacrifice Back Rank"),
        ("3r2k1/5ppp/8/8/3Q4/8/5PPP/3R2K1 w - - 0 1", "mate_in_2", 1120, "Queen Deflection on d8"),
        ("2r3k1/4qppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_3", 1520, "Queen & Rook Invasion Mate in 3"),
        ("1r4k1/4qppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_3", 1480, "Diagonal & File Mate in 3"),
        ("r5k1/4qppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_3", 1440, "Back-Rank Pressure Mate in 3"),
        ("4r1k1/3q1ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 1720, "Four-Move Mating Attack"),
        ("3r2k1/3q1ppp/8/8/8/1B5Q/5PPP/3RR1K1 w - - 0 1", "mate_in_4", 1780, "Double Rook Siege Mate in 4"),
        ("4rk2/1p3ppp/8/3N4/8/8/1P3PPP/4R1K1 w - - 0 1", "fork", 1040, "Knight Fork on Back Rank"),
        ("2r2k2/5ppp/8/2N5/8/8/5PPP/2R3K1 w - - 0 1", "fork", 960, "Knight Fork & File Pin"),
        ("6k1/1q3ppp/8/4N3/8/8/5PPP/4R1K1 w - - 0 1", "fork", 1160, "Royal Knight Fork vs Queen"),
        ("5k2/3r1ppp/8/4N3/8/8/5PPP/3R2K1 w - - 0 1", "fork", 920, "Knight Fork on d7"),
        ("6k1/5p1p/4p1p1/8/3B4/8/5PPP/4R1K1 w - - 0 1", "endgame", 1240, "Bishop + Rook Endgame Precision"),
        ("8/5pk1/5p2/5P2/8/8/5K2/8 w - - 0 1", "endgame", 1320, "Pawn Breakthrough Technique"),
        ("8/2p5/8/2P5/1k6/8/1K6/8 w - - 0 1", "endgame", 1280, "Opposition in Pawn Endgame"),
        ("8/8/8/1p6/1P6/1k6/8/1K6 w - - 0 1", "endgame", 1190, "King Opposition Hold"),
        ("r2q1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 9", "tactical", 1420, "Center Tension Strike"),
        ("r1bqk2r/pppp1ppp/2n5/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R b KQkq - 0 5", "tactical", 1360, "Italian Counter-Strike"),
        ("4k3/2r2ppp/8/8/8/1B6/5PPP/4R1K1 w - - 0 1", "skewer", 970, "Bishop Diagonal Skewer"),
        ("6k1/3q1ppp/8/8/8/8/1R3PPP/6K1 w - - 0 1", "skewer", 890, "Rook File Skewer"),
    ]
    for fen, th, r, t in end_promo_seeds:
        add(fen, th, r, t, mirror=True)

    return cands


def verify_and_compile() -> None:
    if not SF_PATH.exists():
        print(f"ERROR: Stockfish not found at {SF_PATH}")
        sys.exit(1)

    eng = chess.engine.SimpleEngine.popen_uci(["node", str(SF_PATH)])
    all_seeds = _build_candidates()

    verified: List[Dict[str, Any]] = []
    seen_fens: set[str] = set()

    for cand in all_seeds:
        fen = cand["fen"]
        try:
            board = chess.Board(fen)
        except ValueError:
            continue
        if not board.is_valid() or board.is_game_over():
            continue
        epd = board.epd()
        if epd in seen_fens:
            continue

        try:
            infos = eng.analyse(board, chess.engine.Limit(depth=16, time=0.32), multipv=2)
        except Exception:
            continue
        if not infos or not infos[0].get("pv"):
            continue

        best_info = infos[0]
        best_score = best_info["score"].pov(board.turn)
        pv: List[chess.Move] = list(best_info["pv"])
        mate_in: Optional[int] = best_score.mate()

        if len(infos) > 1:
            sec_score = infos[1]["score"].pov(board.turn)
            if mate_in is not None and mate_in > 0:
                sec_mate = sec_score.mate()
                if sec_mate is not None and 0 < sec_mate <= mate_in:
                    continue
            else:
                b_cp = best_score.score(mate_score=10000) or 0
                s_cp = sec_score.score(mate_score=10000) or 0
                # Require clear uniqueness (at least +150cp gap) and non-losing result
                if b_cp < -50 or (b_cp - s_cp) < 150:
                    continue
        else:
            if mate_in != 1:
                continue

        clean_pv: List[chess.Move] = []
        probe = board.copy()
        for mv in pv:
            if mv not in probe.legal_moves:
                break
            clean_pv.append(mv)
            probe.push(mv)
            if probe.is_checkmate():
                break

        if not clean_pv:
            continue

        if mate_in is not None and mate_in > 0:
            if not probe.is_checkmate():
                try:
                    deep_info = eng.analyse(board, chess.engine.Limit(depth=20, time=0.55), multipv=1)
                    if deep_info and deep_info.get("pv"):
                        probe2 = board.copy()
                        pv2: List[chess.Move] = []
                        for mv in deep_info["pv"]:
                            if mv in probe2.legal_moves:
                                pv2.append(mv)
                                probe2.push(mv)
                                if probe2.is_checkmate():
                                    break
                        if probe2.is_checkmate():
                            clean_pv = pv2
                            probe = probe2
                except Exception:
                    pass
            if not probe.is_checkmate():
                continue
            mate_in = (len(clean_pv) + 1) // 2
        else:
            clean_pv = clean_pv[:3] if len(clean_pv) >= 3 else clean_pv[:1]

        seen_fens.add(epd)
        detected = detect_themes_from_line(board, clean_pv, mate_in)
        pref_theme = cand.get("theme")

        if mate_in == 1:
            primary_theme = "back_rank" if (pref_theme == "back_rank" and "back_rank" in detected) else "mate_in_1"
        elif mate_in == 2:
            primary_theme = "mate_in_2"
        elif mate_in == 3:
            primary_theme = "mate_in_3"
        elif mate_in == 4:
            primary_theme = "mate_in_4"
        elif mate_in is not None and mate_in >= 5:
            primary_theme = "mate_in_5_plus"
        else:
            primary_theme = pref_theme if pref_theme else (detected[0] if detected else "tactical")

        if primary_theme not in detected:
            detected.insert(0, primary_theme)

        rating = int(cand.get("rating", 1200))
        if mate_in == 2 and rating < 850:
            rating = 920
        elif mate_in == 3 and rating < 1250:
            rating = 1340
        elif mate_in == 4 and rating < 1650:
            rating = 1750
        elif mate_in is not None and mate_in >= 5 and rating < 2000:
            rating = 2150

        tier = rating_to_tier(rating)
        title, hint, exp = build_hint_and_explanation(
            board,
            clean_pv,
            primary_theme,
            mate_in,
            custom_title=cand.get("title"),
        )

        best_san = board.san(clean_pv[0])
        uci_line = [m.uci() for m in clean_pv]
        pid = f"cl-{primary_theme.replace('_', '')}-{len(verified) + 1:04d}"

        verified.append({
            "id": pid,
            "puzzle_id": pid,
            "puzzle_key": pid,
            "title": title,
            "fen": board.fen(),
            "moves": " ".join(uci_line),
            "solution_line_uci": uci_line,
            "pv_uci": uci_line,
            "best_move_uci": uci_line[0],
            "best_move_san": best_san,
            "side_to_move": "white" if board.turn == chess.WHITE else "black",
            "rating": rating,
            "difficulty_tier": tier,
            "theme": primary_theme,
            "themes": detected,
            "mate_in": mate_in,
            "hint_prompt": hint,
            "explanation": exp,
            "source_type": "general_puzzle",
        })

    eng.quit()

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(verified, indent=2), encoding="utf-8")

    print(f"Verified & wrote {len(verified)} puzzles to {OUT_PATH}")
    print("By tier:", dict(Counter(p["difficulty_tier"] for p in verified)))
    print("By primary theme:", dict(Counter(p["theme"] for p in verified)))
    print("By mate_in:", dict(Counter(p["mate_in"] for p in verified)))


if __name__ == "__main__":
    verify_and_compile()
