import hashlib
import io
import re
from typing import Any, Dict, List, Optional

import chess
import chess.pgn

from app.services.opening_book import detect_opening

STANDARD_START_FEN = chess.STARTING_FEN
CLOCK_RE = re.compile(r"\[%clk\s+([^\]]+)\]")


def classify_time_control(time_control: str) -> str:
    if not time_control or time_control in ("-", "?", "*"):
        return "unknown"
    if "/" in time_control:
        return "correspondence"
    try:
        base_part = time_control.split("+")[0]
        inc_part = time_control.split("+")[1] if "+" in time_control else "0"
        base = int(base_part)
        inc = int(inc_part)
        estimated_seconds = base + 40 * inc
        if estimated_seconds < 180:
            return "bullet"
        if estimated_seconds < 600:
            return "blitz"
        if estimated_seconds < 1800:
            return "rapid"
        return "classical"
    except ValueError:
        return "unknown"


def compute_dedup_hash(
    initial_fen: str,
    uci_moves: List[str],
    white_player: str = "",
    black_player: str = "",
    date_played: str = "",
    unique_ref: str = "",
) -> str:
    """Compute a deterministic dedup hash.

    When a unique game URL / ID / exact timestamp is available (Chess.com Link/StartTime,
    Lichess Site URL/UTCTime), we hash that strictly so multiple back-to-back rematches
    against the exact same opponent are never dropped as duplicates.
    """
    ref = unique_ref.strip().lower()
    if ref:
        payload = f"ref|{ref}"
    else:
        payload = "|".join([
            initial_fen.strip(),
            " ".join(uci_moves),
            white_player.strip().lower(),
            black_player.strip().lower(),
            date_played.strip(),
        ])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def iter_parse_pgn_games(pgn_text: str, max_games: int = 10000):
    """Yield parsed game dicts one at a time for low-memory streaming imports."""
    cleaned = pgn_text.lstrip("\ufeff").strip()
    if not cleaned:
        return

    stream = io.StringIO(cleaned)
    count = 0

    def _parse_elo(val: Optional[str]) -> Optional[int]:
        if not val:
            return None
        try:
            num = int(val)
            return num if num > 0 else None
        except ValueError:
            return None

    while count < max_games:
        game = chess.pgn.read_game(stream)
        if game is None:
            break

        headers = dict(game.headers)
        board = game.board()
        initial_fen = board.fen()

        moves_list: List[Dict[str, Any]] = []
        san_list: List[str] = []
        uci_list: List[str] = []
        epd_list: List[str] = [board.epd()]

        node = game
        ply = 0
        while node.variations:
            next_node = node.variation(0)
            move = next_node.move
            if move not in board.legal_moves:
                break
            ply += 1
            fen_before = board.fen()
            epd_before = board.epd()
            san = board.san(move)
            uci = move.uci()
            board.push(move)
            fen_after = board.fen()
            epd_after = board.epd()

            comment = (next_node.comment or "").strip()
            clock_match = CLOCK_RE.search(comment)
            clock = clock_match.group(1) if clock_match else None

            moves_list.append({
                "ply": ply,
                "move_number": (ply + 1) // 2,
                "color": "white" if ply % 2 == 1 else "black",
                "san": san,
                "uci": uci,
                "fen_before": fen_before,
                "fen_after": fen_after,
                "epd_before": epd_before,
                "epd_after": epd_after,
                "clock": clock,
                "comment": comment,
                "nags": sorted(list(next_node.nags)) if next_node.nags else [],
            })
            san_list.append(san)
            uci_list.append(uci)
            epd_list.append(epd_after)
            node = next_node

        white = headers.get("White", "White")
        black = headers.get("Black", "Black")
        date_played = headers.get("Date", "????.??.??")
        time_control = headers.get("TimeControl", "-")
        result = headers.get("Result", "*")

        eco_header = headers.get("ECO")
        opening_header = headers.get("Opening") or headers.get("Variation")
        detected_eco, detected_opening, _ = detect_opening(san_list, epd_list)

        exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
        canonical_pgn = game.accept(exporter)

        unique_ref = (
            headers.get("Link")
            or (headers.get("Site") if str(headers.get("Site", "")).startswith("https://lichess.org/") else "")
            or (
                f"{date_played}|{headers.get('StartTime') or headers.get('UTCTime')}"
                if (headers.get("StartTime") or headers.get("UTCTime"))
                else ""
            )
            or ""
        )
        dedup_hash = compute_dedup_hash(
            initial_fen,
            uci_list,
            white,
            black,
            date_played,
            unique_ref=unique_ref,
        )

        count += 1
        yield {
            "white_player": white,
            "black_player": black,
            "white_elo": _parse_elo(headers.get("WhiteElo")),
            "black_elo": _parse_elo(headers.get("BlackElo")),
            "result": result,
            "event": headers.get("Event", "Casual Game"),
            "site": headers.get("Site", "ChessLab"),
            "date_played": date_played,
            "time_control": time_control,
            "time_class": classify_time_control(time_control),
            "eco": eco_header or detected_eco,
            "opening_name": opening_header or detected_opening,
            "initial_fen": initial_fen,
            "pgn": canonical_pgn,
            "moves": moves_list,
            "epds": epd_list,
            "headers": headers,
            "ply_count": len(moves_list),
            "dedup_hash": dedup_hash,
        }


def parse_pgn_games(pgn_text: str, max_games: int = 10000) -> List[Dict[str, Any]]:
    return list(iter_parse_pgn_games(pgn_text, max_games=max_games))


def build_game_from_fen(
    fen: str,
    white_player: str = "White",
    black_player: str = "Black",
    event: str = "FEN Position",
    moves_san: Optional[List[str]] = None,
) -> Dict[str, Any]:
    board = chess.Board(fen)
    game = chess.pgn.Game()
    if board.fen() != STANDARD_START_FEN:
        game.setup(board)
    game.headers["Event"] = event
    game.headers["Site"] = "ChessLab"
    game.headers["White"] = white_player
    game.headers["Black"] = black_player
    game.headers["Result"] = "*"

    node = game
    if moves_san:
        for san in moves_san:
            move = board.parse_san(san)
            board.push(move)
            node = node.add_variation(move)

    exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
    pgn_str = game.accept(exporter)
    parsed = parse_pgn_games(pgn_str, max_games=1)
    return parsed[0]


PIECE_VALUES = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 330,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 0,
}

CENTER_SQUARES = [chess.D4, chess.E4, chess.D5, chess.E5]
EXTENDED_CENTER = [
    chess.C3, chess.D3, chess.E3, chess.F3,
    chess.C4, chess.D4, chess.E4, chess.F4,
    chess.C5, chess.D5, chess.E5, chess.F5,
    chess.C6, chess.D6, chess.E6, chess.F6,
]


def extract_position_facts(fen: str) -> Dict[str, Any]:
    """Compute authoritative chess facts from a FEN using python-chess."""
    board = chess.Board(fen)
    turn_name = "white" if board.turn == chess.WHITE else "black"

    def _material(color: chess.Color) -> Dict[str, Any]:
        counts = {}
        total_cp = 0
        for pt, name in [
            (chess.QUEEN, "queens"),
            (chess.ROOK, "rooks"),
            (chess.BISHOP, "bishops"),
            (chess.KNIGHT, "knights"),
            (chess.PAWN, "pawns"),
        ]:
            c = len(board.pieces(pt, color))
            counts[name] = c
            total_cp += c * PIECE_VALUES[pt]
        return {"counts": counts, "total_cp": total_cp}

    white_mat = _material(chess.WHITE)
    black_mat = _material(chess.BLACK)
    mat_diff_cp = white_mat["total_cp"] - black_mat["total_cp"]

    legal_moves_san = [board.san(m) for m in board.legal_moves]
    legal_moves_uci = [m.uci() for m in board.legal_moves]

    # Hanging pieces & pins
    hanging_pieces: List[str] = []
    pinned_pieces: List[str] = []
    for sq in chess.SQUARES:
        piece = board.piece_at(sq)
        if not piece or piece.piece_type == chess.KING:
            continue
        sq_name = chess.square_name(sq)
        owner = "White" if piece.color == chess.WHITE else "Black"
        pname = chess.piece_name(piece.piece_type)
        if board.is_pinned(piece.color, sq):
            pinned_pieces.append(f"{owner} {pname} on {sq_name}")

        attackers = board.attackers(not piece.color, sq)
        defenders = board.attackers(piece.color, sq)
        if attackers and not defenders:
            hanging_pieces.append(f"{owner} {pname} on {sq_name} (undefended, attacked)")
        elif attackers:
            min_attacker_val = min(
                PIECE_VALUES[board.piece_at(a).piece_type]
                for a in attackers
                if board.piece_at(a) is not None
            )
            if min_attacker_val < PIECE_VALUES[piece.piece_type]:
                hanging_pieces.append(
                    f"{owner} {pname} on {sq_name} (attacked by lesser-value piece)"
                )

    # Forking moves available to side to move
    tactical_forks: List[str] = []
    for move in board.legal_moves:
        san = board.san(move)
        board.push(move)
        moved_piece = board.piece_at(move.to_square)
        if moved_piece:
            attacked_sqs = board.attacks(move.to_square)
            valuable_targets = []
            for tsq in attacked_sqs:
                tp = board.piece_at(tsq)
                if tp and tp.color == board.turn and (
                    tp.piece_type == chess.KING
                    or PIECE_VALUES[tp.piece_type] > PIECE_VALUES[moved_piece.piece_type]
                    or not board.attackers(board.turn, tsq)
                ):
                    valuable_targets.append(
                        f"{chess.piece_name(tp.piece_type)} on {chess.square_name(tsq)}"
                    )
            if len(valuable_targets) >= 2:
                tactical_forks.append(f"{san} attacks {' and '.join(valuable_targets[:3])}")
        board.pop()
        if len(tactical_forks) >= 5:
            break

    # Pawn structure
    def _pawn_features(color: chess.Color) -> Dict[str, Any]:
        pawns = board.pieces(chess.PAWN, color)
        files = [chess.square_file(sq) for sq in pawns]
        doubled = sum(1 for f in set(files) if files.count(f) > 1)
        isolated = 0
        passed = 0
        enemy_pawns = board.pieces(chess.PAWN, not color)
        for sq in pawns:
            f = chess.square_file(sq)
            r = chess.square_rank(sq)
            if (f - 1) not in files and (f + 1) not in files:
                isolated += 1
            is_passed = True
            for esq in enemy_pawns:
                ef = chess.square_file(esq)
                er = chess.square_rank(esq)
                if abs(ef - f) <= 1:
                    if (color == chess.WHITE and er > r) or (color == chess.BLACK and er < r):
                        is_passed = False
                        break
            if is_passed:
                passed += 1
        return {"doubled": doubled, "isolated": isolated, "passed": passed}

    # King safety & center control
    def _king_safety(color: chess.Color) -> Dict[str, Any]:
        ksq = board.king(color)
        if ksq is None:
            return {"square": None, "shield_pawns": 0, "attackers_near_king": 0}
        kf = chess.square_file(ksq)
        kr = chess.square_rank(ksq)
        forward_rank = kr + (1 if color == chess.WHITE else -1)
        shield = 0
        if 0 <= forward_rank <= 7:
            for df in (-1, 0, 1):
                nf = kf + df
                if 0 <= nf <= 7:
                    p = board.piece_at(chess.square(nf, forward_rank))
                    if p and p.piece_type == chess.PAWN and p.color == color:
                        shield += 1
        near_attackers = 0
        for df in (-1, 0, 1):
            for dr in (-1, 0, 1):
                nf, nr = kf + df, kr + dr
                if 0 <= nf <= 7 and 0 <= nr <= 7:
                    near_attackers += len(board.attackers(not color, chess.square(nf, nr)))
        return {
            "square": chess.square_name(ksq),
            "shield_pawns": shield,
            "attackers_near_king": near_attackers,
            "in_check": board.is_check() if board.turn == color else False,
        }

    white_center = sum(len(board.attackers(chess.WHITE, sq)) for sq in CENTER_SQUARES)
    black_center = sum(len(board.attackers(chess.BLACK, sq)) for sq in CENTER_SQUARES)

    # Weak squares (squares on ranks 3-6 not attackable by friendly pawns)
    def _weak_outposts(color: chess.Color) -> List[str]:
        ranks = [3, 4] if color == chess.WHITE else [4, 3]
        outposts = []
        enemy = not color
        for r in ranks:
            for f in (2, 3, 4, 5):  # c, d, e, f files
                sq = chess.square(f, r)
                # Check if enemy pawns can attack sq
                pawn_attacked = False
                for df in (-1, 1):
                    pf = f + df
                    pr = r + (1 if enemy == chess.BLACK else -1)
                    if 0 <= pf <= 7 and 0 <= pr <= 7:
                        p = board.piece_at(chess.square(pf, pr))
                        if p and p.piece_type == chess.PAWN and p.color == enemy:
                            pawn_attacked = True
                if not pawn_attacked and board.attackers(color, sq):
                    outposts.append(chess.square_name(sq))
        return outposts[:6]

    return {
        "fen": board.fen(),
        "epd": board.epd(),
        "turn": turn_name,
        "fullmove_number": board.fullmove_number,
        "is_check": board.is_check(),
        "is_checkmate": board.is_checkmate(),
        "is_stalemate": board.is_stalemate(),
        "is_game_over": board.is_game_over(),
        "legal_moves_count": len(legal_moves_san),
        "legal_moves_san_sample": legal_moves_san[:40],
        "legal_moves_uci_all": legal_moves_uci,
        "material": {
            "white": white_mat,
            "black": black_mat,
            "balance_cp_white_perspective": mat_diff_cp,
        },
        "center_control": {"white_attacks": white_center, "black_attacks": black_center},
        "king_safety": {
            "white": _king_safety(chess.WHITE),
            "black": _king_safety(chess.BLACK),
        },
        "pawn_structure": {
            "white": _pawn_features(chess.WHITE),
            "black": _pawn_features(chess.BLACK),
        },
        "hanging_pieces": hanging_pieces,
        "pinned_pieces": pinned_pieces,
        "tactical_forks_for_side_to_move": tactical_forks,
        "potential_outposts": {
            "white": _weak_outposts(chess.WHITE),
            "black": _weak_outposts(chess.BLACK),
        },
        "castling_rights": {
            "white_kingside": board.has_kingside_castling_rights(chess.WHITE),
            "white_queenside": board.has_queenside_castling_rights(chess.WHITE),
            "black_kingside": board.has_kingside_castling_rights(chess.BLACK),
            "black_queenside": board.has_queenside_castling_rights(chess.BLACK),
        },
    }


def validate_move_list(fen: str, moves: List[str]) -> Dict[str, Any]:
    """Verify a list of UCI or SAN moves from FEN using python-chess."""
    board = chess.Board(fen)
    valid_moves = []
    invalid_moves = []
    for raw in moves:
        token = raw.strip()
        if not token:
            continue
        parsed_move = None
        try:
            m = chess.Move.from_uci(token)
            if m in board.legal_moves:
                parsed_move = m
        except ValueError:
            pass
        if parsed_move is None:
            try:
                parsed_move = board.parse_san(token)
            except ValueError:
                invalid_moves.append(token)
                continue
        valid_moves.append({"uci": parsed_move.uci(), "san": board.san(parsed_move)})
    return {"valid": valid_moves, "invalid": invalid_moves}
