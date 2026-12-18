"""100% Offline Rule-Based Chess.com-Style Move Coach.

Generates rich, concrete, human-readable chess explanations using python-chess
tactical/positional board analysis and the full 3,800+ opening database.
"""
from typing import Any, Dict, List, Optional
import chess

from app.services.opening_book import detect_opening, get_opening_by_epd

PIECE_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}

PIECE_NAMES = {
    chess.PAWN: "pawn",
    chess.KNIGHT: "knight",
    chess.BISHOP: "bishop",
    chess.ROOK: "rook",
    chess.QUEEN: "queen",
    chess.KING: "king",
}

CENTER_SQUARES = {chess.D4, chess.E4, chess.D5, chess.E5}
EXTENDED_CENTER = {
    chess.C3, chess.D3, chess.E3, chess.F3,
    chess.C4, chess.D4, chess.E4, chess.F4,
    chess.C5, chess.D5, chess.E5, chess.F5,
    chess.C6, chess.D6, chess.E6, chess.F6,
}

BOOK_MOVE_IDEAS: Dict[tuple[int, str], str] = {
    (1, "e4"): "claims central space immediately and opens lines for the queen and light-squared bishop",
    (1, "d4"): "establishes strong central control and prepares smooth queenside piece development",
    (1, "c4"): "controls d5 from the flank in the English Opening while keeping a flexible pawn structure",
    (1, "Nf3"): "develops a knight toward the center while keeping pawn-structure options open",
    (2, "e5"): "contests the center symmetrically and stops White from easily playing d4",
    (2, "c5"): "fights asymmetrically for d4 with the Sicilian Defense, creating imbalanced winning chances",
    (2, "e6"): "prepares ...d5 with solid central support in the French Defense",
    (2, "c6"): "supports a rapid ...d5 strike while keeping the light-squared bishop unobstructed (Caro-Kann)",
    (2, "d5"): "challenges White's center immediately and opens lines for rapid development",
    (2, "Nf6"): "develops rapidly and keeps flexible control over the central dark squares",
    (3, "Nf3"): "develops with tempo by attacking the e5-pawn and preparing kingside castling",
    (3, "c4"): "expands on the queenside to undermine Black's central foothold on d5",
    (4, "Nc6"): "defends the e5-pawn while developing a knight to its natural central square",
    (5, "Bb5"): "pressures the c6-defender of e5 in the Ruy Lopez (Spanish Game)",
    (5, "Bc4"): "aims directly at the vulnerable f7-square while preparing rapid kingside castling",
    (5, "d4"): "opens the center immediately to seize initiative and space",
}


def _material_score(board: chess.Board, color: chess.Color) -> int:
    return sum(len(board.pieces(pt, color)) * val for pt, val in PIECE_VALUES.items())


def _is_passed_pawn(board: chess.Board, sq: chess.Square, color: chess.Color) -> bool:
    f = chess.square_file(sq)
    r = chess.square_rank(sq)
    for esq in board.pieces(chess.PAWN, not color):
        ef = chess.square_file(esq)
        er = chess.square_rank(esq)
        if abs(ef - f) <= 1:
            if (color == chess.WHITE and er > r) or (color == chess.BLACK and er < r):
                return False
    return True


def _analyze_move_reasons(board_before: chess.Board, move: chess.Move) -> tuple[List[str], List[str]]:
    tags: List[str] = []
    reasons: List[str] = []

    mover = board_before.turn
    opp = not mover
    piece = board_before.piece_at(move.from_square)
    piece_name = PIECE_NAMES.get(piece.piece_type, "piece") if piece else "piece"
    from_sq = chess.square_name(move.from_square)
    dest_sq = chess.square_name(move.to_square)
    captured = board_before.piece_at(move.to_square)
    was_in_check = board_before.is_check()

    mat_diff_before = _material_score(board_before, mover) - _material_score(board_before, opp)
    was_from_attacked = bool(board_before.attackers(opp, move.from_square)) and not bool(
        board_before.attackers(mover, move.from_square)
    )

    # Undefended friendly pieces before
    hanging_before = {
        sq
        for sq in chess.SQUARES
        if (p := board_before.piece_at(sq))
        and p.color == mover
        and p.piece_type != chess.KING
        and sq != move.from_square
        and board_before.attackers(opp, sq)
        and not board_before.attackers(mover, sq)
    }

    board_after = board_before.copy()
    board_after.push(move)
    moved_after = board_after.piece_at(move.to_square)

    # 1. Checkmate / Check
    if board_after.is_checkmate():
        tags.append("checkmate")
        reasons.append(f"Delivers checkmate on {dest_sq}, leaving the enemy king with no escape!")
        return tags, reasons
    elif board_after.is_check():
        tags.append("check")
        reasons.append(f"Gives check on {dest_sq}, forcing an immediate defensive response.")

    # 2. Castling
    if board_before.is_castling(move):
        tags.append("castling")
        side_txt = "kingside" if chess.square_file(move.to_square) == 6 else "queenside"
        reasons.append(
            f"Castles {side_txt} to tuck the king safely behind pawns and activate the rook toward the center."
        )

    # 3. Promotion
    if move.promotion:
        tags.append("promotion")
        pname = PIECE_NAMES.get(move.promotion, "queen")
        reasons.append(f"Promotes the passed pawn to a {pname} on {dest_sq}!")

    # 4. Capture context
    if captured or board_before.is_en_passant(move):
        tags.append("capture")
        cap_name = PIECE_NAMES.get(captured.piece_type, "pawn") if captured else "pawn"
        cap_val = PIECE_VALUES[captured.piece_type] if captured else 1
        moved_val = PIECE_VALUES[piece.piece_type] if piece else 1
        if board_after.attackers(opp, move.to_square):
            if cap_val > moved_val:
                reasons.append(f"Captures the higher-value {cap_name} on {dest_sq} to win material.")
            elif mat_diff_before >= 2 and cap_val >= 3:
                reasons.append(f"Trades {cap_name}s on {dest_sq} to simplify while ahead in material.")
            else:
                reasons.append(f"Captures the {cap_name} on {dest_sq} to clarify central/tactical tension.")
        else:
            reasons.append(f"Wins the undefended {cap_name} on {dest_sq}.")

    # 5. Fork / Double Attack
    if moved_after:
        targets: List[str] = []
        undefended_targets: List[str] = []
        for tsq in board_after.attacks(move.to_square):
            tp = board_after.piece_at(tsq)
            if not tp or tp.color != opp:
                continue
            tname = f"{PIECE_NAMES[tp.piece_type]} on {chess.square_name(tsq)}"
            is_high = tp.piece_type == chess.KING or PIECE_VALUES[tp.piece_type] > PIECE_VALUES[moved_after.piece_type]
            is_undef = not board_after.attackers(opp, tsq)
            if is_high or (is_undef and tp.piece_type != chess.PAWN):
                targets.append(tname)
            if is_undef and tp.piece_type != chess.KING:
                undefended_targets.append(tname)

        if len(targets) >= 2:
            tags.append("fork")
            reasons.append(f"Creates a fork from {dest_sq}, attacking the {targets[0]} and the {targets[1]} simultaneously!")
        elif undefended_targets and "capture" not in tags:
            tags.append("threat")
            reasons.append(f"Pressures the undefended {undefended_targets[0]}.")

    # 6. Pin detection
    for sq in chess.SQUARES:
        tp = board_after.piece_at(sq)
        if tp and tp.color == opp and tp.piece_type != chess.KING:
            if board_after.is_pinned(opp, sq) and not board_before.is_pinned(opp, sq):
                tags.append("pin")
                reasons.append(
                    f"Pins Black's {PIECE_NAMES[tp.piece_type]} on {chess.square_name(sq)} against the king!"
                    if opp == chess.BLACK
                    else f"Pins White's {PIECE_NAMES[tp.piece_type]} on {chess.square_name(sq)} against the king!"
                )
                break

    # 7. Defensive rescues / getting out of check / defending hanging piece
    if was_in_check:
        tags.append("defense")
        reasons.append(f"Resolves the check cleanly.")
    elif was_from_attacked and not board_after.attackers(opp, move.to_square):
        tags.append("defense")
        reasons.append(f"Moves the threatened {piece_name} out of danger from {from_sq} to safety on {dest_sq}.")

    for hsq in hanging_before:
        if board_after.attackers(mover, hsq):
            hp = board_after.piece_at(hsq)
            if hp:
                tags.append("defense")
                reasons.append(
                    f"Protects the hanging {PIECE_NAMES[hp.piece_type]} on {chess.square_name(hsq)}."
                )
                break

    # 8. Positional concepts (center, development, open file, passed pawn, fianchetto, luft)
    if piece and piece.piece_type == chess.PAWN:
        if move.to_square in CENTER_SQUARES and "capture" not in tags:
            tags.append("center_pawn")
            reasons.append(f"Claims central space on {dest_sq} and opens diagonals for piece development.")
        elif _is_passed_pawn(board_after, move.to_square, mover):
            tags.append("passed_pawn")
            reasons.append(f"Advances a dangerous passed pawn to {dest_sq}.")
        elif move.to_square in {chess.G3, chess.B3, chess.G6, chess.B6}:
            tags.append("fianchetto")
            reasons.append(f"Prepares a bishop fianchetto to control the long diagonal.")
        elif move.to_square in {chess.H3, chess.H6} and board_before.king(mover) in {chess.G1, chess.G8}:
            tags.append("prophylaxis")
            reasons.append(f"Creates breathing room (luft) for the king while preventing back-rank or Bg4/Bg5 ideas.")
    elif piece and piece.piece_type in (chess.KNIGHT, chess.BISHOP):
        back_rank = 0 if mover == chess.WHITE else 7
        if chess.square_rank(move.from_square) == back_rank and chess.square_rank(move.to_square) != back_rank:
            tags.append("development")
            central_hits = [
                chess.square_name(csq)
                for csq in CENTER_SQUARES
                if csq in board_after.attacks(move.to_square)
            ]
            if central_hits:
                reasons.append(
                    f"Develops the {piece_name} actively to {dest_sq}, influencing central square(s) {', '.join(central_hits)}."
                )
            else:
                reasons.append(f"Brings the {piece_name} into active play on {dest_sq}.")
    elif piece and piece.piece_type == chess.ROOK:
        f = chess.square_file(move.to_square)
        friendly_pawns = any(chess.square_file(sq) == f for sq in board_after.pieces(chess.PAWN, mover))
        enemy_pawns = any(chess.square_file(sq) == f for sq in board_after.pieces(chess.PAWN, opp))
        seventh = 6 if mover == chess.WHITE else 1
        if chess.square_rank(move.to_square) == seventh:
            tags.append("seventh_rank")
            reasons.append(f"Invades the 7th/2nd rank on {dest_sq} to attack enemy pawns and restrict the king.")
        elif not friendly_pawns and not enemy_pawns:
            tags.append("open_file")
            reasons.append(f"Places the rook on the open {chess.FILE_NAMES[f]}-file at {dest_sq}.")
        elif not friendly_pawns:
            tags.append("semi_open_file")
            reasons.append(f"Targets the semi-open {chess.FILE_NAMES[f]}-file from {dest_sq}.")

    # Check if moved piece landed undefended & attacked
    if moved_after and moved_after.piece_type != chess.KING:
        opp_att = board_after.attackers(opp, move.to_square)
        my_def = board_after.attackers(mover, move.to_square)
        if opp_att and not my_def:
            tags.append("undefended_landing")
        elif opp_att:
            min_opp = min(
                PIECE_VALUES[board_after.piece_at(a).piece_type]
                for a in opp_att
                if board_after.piece_at(a)
            )
            if min_opp < PIECE_VALUES[moved_after.piece_type]:
                tags.append("attacked_by_lesser")

    if not reasons:
        reasons.append(f"Improves the {piece_name}'s coordination on {dest_sq} while keeping the position balanced.")

    return tags, reasons


def explain_move_offline(
    fen_before: str,
    move_uci: Optional[str] = None,
    move_san: Optional[str] = None,
    classification: Optional[str] = None,
    best_move_uci: Optional[str] = None,
    best_move_san: Optional[str] = None,
    eval_before_cp: Optional[int] = None,
    eval_after_cp: Optional[int] = None,
    ply: Optional[int] = None,
    move_history_san: Optional[List[str]] = None,
) -> Dict[str, Any]:
    board_before = chess.Board(fen_before)
    move: Optional[chess.Move] = None

    if move_uci:
        try:
            cand = chess.Move.from_uci(move_uci)
            if cand in board_before.legal_moves:
                move = cand
        except ValueError:
            move = None
    if move is None and move_san:
        try:
            move = board_before.parse_san(move_san)
        except ValueError:
            move = None

    if move is None:
        return {
            "headline": "Starting Position",
            "explanation": "White to move. Fight for the center with 1. e4, 1. d4, 1. c4, or 1. Nf3, develop minor pieces toward central squares, and castle early.",
            "tags": ["opening"],
            "opening_name": None,
        }

    san = board_before.san(move)
    board_after = board_before.copy()
    board_after.push(move)

    tags, reasons = _analyze_move_reasons(board_before, move)
    cls_label = (classification or "").replace("_", " ").strip()

    opening_entry = get_opening_by_epd(board_after.epd())
    opening_name = opening_entry.name if opening_entry else None
    if not opening_name and move_history_san:
        _, det_name, _ = detect_opening(move_history_san)
        opening_name = det_name

    # Opening context
    if ply and (ply, san) in BOOK_MOVE_IDEAS:
        idea = BOOK_MOVE_IDEAS[(ply, san)]
        if opening_name:
            reasons.insert(0, f"In the {opening_name}, {san} {idea}.")
        else:
            reasons.insert(0, f"{san} {idea}.")
    elif opening_name and (cls_label == "book" or (ply is not None and ply <= 12)):
        reasons.insert(0, f"Follows theory in the {opening_name}.")

    if "undefended_landing" in tags and cls_label in ("blunder", "mistake", "inaccuracy"):
        piece = board_before.piece_at(move.from_square)
        pname = PIECE_NAMES.get(piece.piece_type, "piece") if piece else "piece"
        reasons.append(f"This leaves the {pname} on {chess.square_name(move.to_square)} undefended and vulnerable.")
    elif "attacked_by_lesser" in tags and cls_label in ("blunder", "mistake"):
        reasons.append("The piece steps onto a square controlled by a lower-value enemy unit.")

    best_san_resolved = best_move_san
    best_move_obj: Optional[chess.Move] = None
    if best_move_uci:
        try:
            bm = chess.Move.from_uci(best_move_uci)
            if bm in board_before.legal_moves:
                best_move_obj = bm
                if not best_san_resolved:
                    best_san_resolved = board_before.san(bm)
        except ValueError:
            pass
    elif best_san_resolved:
        try:
            best_move_obj = board_before.parse_san(best_san_resolved)
        except ValueError:
            pass

    if cls_label == "brilliant":
        headline = f"{san} is Brilliant!!"
        reasons.append("A bold tactical sacrifice that seizes a decisive initiative.")
    elif cls_label == "great":
        headline = f"{san} is a Great Move!"
        reasons.append("Found the only critical continuation to keep control.")
    elif cls_label == "best":
        headline = f"{san} is the Best Move"
    elif cls_label == "excellent":
        headline = f"{san} is Excellent"
    elif cls_label == "good":
        headline = f"{san} is Good"
    elif cls_label == "book":
        headline = f"{san} is a Book Move"
    elif cls_label in ("inaccuracy", "mistake", "blunder", "missed win", "missed opportunity"):
        title_map = {
            "inaccuracy": f"{san} is an Inaccuracy",
            "mistake": f"{san} is a Mistake",
            "blunder": f"{san} is a Blunder",
            "missed win": f"{san} Missed a Win",
            "missed opportunity": f"{san} Missed an Opportunity",
        }
        headline = title_map[cls_label]
        if best_san_resolved and best_san_resolved != san and best_move_obj:
            _, best_reasons = _analyze_move_reasons(board_before, best_move_obj)
            best_why = best_reasons[0].rstrip(".") if best_reasons else "kept the position solid"
            reasons.append(f"{best_san_resolved} was stronger — it {best_why[0].lower() + best_why[1:]}.")
    else:
        headline = f"{san}"
        if best_san_resolved and best_san_resolved != san and best_move_obj:
            _, best_reasons = _analyze_move_reasons(board_before, best_move_obj)
            if best_reasons:
                best_why = best_reasons[0].rstrip(".")
                reasons.append(f"Alternative {best_san_resolved}: {best_why[0].lower() + best_why[1:]}.")

    return {
        "headline": headline,
        "explanation": " ".join(reasons),
        "tags": list(dict.fromkeys(tags)),
        "opening_name": opening_name,
        "best_move_san": best_san_resolved,
    }
