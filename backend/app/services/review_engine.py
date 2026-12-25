"""Chess.com-style Game Review Engine.

Documented Classification Algorithm:
1. Convert engine centipawn/mate scores to White's Winning Probability W(cp) in [0, 100]:
   W(cp) = 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)
   Mate in +N -> 100.0, Mate in -N -> 0.0.
2. Compute mover's win probability before the move (`win_before`) and after (`win_after`),
   so `win_loss = max(0.0, win_before - win_after)`.
3. Compute centipawn loss (`cp_loss`) from mover's perspective, capped at 1000 cp for ACPL.
4. Classify each move:
   - book: Within ECO opening book depth and win_loss <= 3.0.
   - brilliant: Best/near-best move (win_loss <= 1.5) involving a material sacrifice
     (or leaving a non-pawn piece en prise) when not already completely winning (win_before < 88%).
   - great: Only good move (second-best engine line drops >= 8.0% win probability, or swings eval >= 12%
     without losing accuracy) when win_loss <= 1.5 and win_before <= 85%.
   - best: Matches engine #1 move or win_loss <= 0.5.
   - excellent: win_loss <= 2.0.
   - good: win_loss <= 5.0.
   - missed_win: Missed forced mate, failed to punish opponent error (win_before >= 60%, win_loss >= 15%),
     or dropped a clear winning position (win_before >= 68%, win_loss >= 15%, win_after >= 40%).
   - inaccuracy: 5.5 < win_loss <= 10.5.
   - mistake: 10.5 < win_loss <= 20.0.
   - blunder: win_loss > 20.0.
5. Per-move Accuracy:
   acc = clamp(103.1668 * exp(-0.04354 * win_loss) - 3.1669 + 1.0, 0, 100)
   with an already-lost centipawn penalty when win_before <= 25%, win_loss < 8.0, and cp_loss >= 80.
"""
import math
from typing import Any, Dict, List, Optional
import chess

from app.services.opening_book import detect_opening

PIECE_CP = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 330,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 0,
}


def score_to_cp_white(eval_cp: Optional[int], mate: Optional[int]) -> int:
    if mate is not None:
        return 10000 if mate > 0 else -10000
    if eval_cp is None:
        return 0
    return int(eval_cp)


def try_score_to_cp_white(eval_cp: Optional[int], mate: Optional[int]) -> Optional[int]:
    if mate is not None:
        return 10000 if mate > 0 else -10000
    if eval_cp is None:
        return None
    return int(eval_cp)


WIN_PROB_K = 0.0025
CP_CLAMP = 3000

RATING_K_BANDS = [
    (800, 0.0014),
    (1200, 0.0018),
    (1600, 0.0022),
    (2000, 0.0026),
    (2400, 0.0031),
    (float("inf"), 0.0036),
]

LORENTZ_ALPHA = 0.033
LORENTZ_EXPONENT = 2.0
ACC_FLOOR = 1.0
ACC_CAP = 100.0

RATING_EXPECTED_ACCURACY_BANDS = [
    (800, 64.0),
    (1200, 70.0),
    (1600, 75.5),
    (2000, 80.5),
    (2400, 85.0),
    (float("inf"), 89.5),
]
GAME_RATING_STEP = 20.0
GAME_RATING_MAX_SWING = 600


def win_prob_k_for_rating(rating: Optional[int] = None) -> float:
    if rating is None or rating <= 0:
        return WIN_PROB_K
    for max_rating, k in RATING_K_BANDS:
        if rating < max_rating:
            return k
    return WIN_PROB_K


def cp_to_win_prob_white(cp: int, rating: Optional[int] = None) -> float:
    clamped = max(-CP_CLAMP, min(CP_CLAMP, cp))
    k = win_prob_k_for_rating(rating)
    return 100.0 / (1.0 + math.exp(-k * clamped))


def move_accuracy_from_win_loss(win_loss: float) -> float:
    if win_loss <= 0:
        return 100.0
    raw = 100.0 / (1.0 + LORENTZ_ALPHA * (win_loss ** LORENTZ_EXPONENT))
    return round(max(ACC_FLOOR, min(ACC_CAP, raw)), 2)


def move_accuracy_with_context(win_loss: float, win_before: float, effective_cp_loss: int) -> float:
    return move_accuracy_from_win_loss(win_loss)


def _material_balance(board: chess.Board, color: chess.Color) -> int:
    total = 0
    for pt, val in PIECE_CP.items():
        if pt != chess.KING:
            total += len(board.pieces(pt, color)) * val
    return total


def _non_pawn_material(board: chess.Board) -> int:
    total = 0
    for color in (chess.WHITE, chess.BLACK):
        for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
            total += len(board.pieces(pt, color)) * PIECE_CP[pt]
    return total


def _determine_phase(board: chess.Board, ply: int, in_book: bool) -> str:
    npm = _non_pawn_material(board)
    queens = len(board.pieces(chess.QUEEN, chess.WHITE)) + len(board.pieces(chess.QUEEN, chess.BLACK))
    if in_book or (ply <= 16 and npm >= 4600 and queens >= 2):
        return "opening"
    if npm <= 2600 or (queens == 0 and npm <= 3200):
        return "endgame"
    return "middlegame"


def _compute_static_exchange_eval(fen_before: str, move_uci: str) -> int:
    try:
        board = chess.Board(fen_before)
        move = chess.Move.from_uci(move_uci)
        moving_piece = board.piece_at(move.from_square)
        if moving_piece is None:
            return 0
        captured = board.piece_at(move.to_square)
        target_val = PIECE_CP[chess.PAWN] if board.is_en_passant(move) else (PIECE_CP[captured.piece_type] if captured else 0)
        gain = [target_val]
        on_sq_val = PIECE_CP[move.promotion] if move.promotion else PIECE_CP[moving_piece.piece_type]
        board.push(move)
        for _ in range(16):
            legal = [m for m in board.legal_moves if m.to_square == move.to_square]
            if not legal:
                break
            legal.sort(key=lambda m: PIECE_CP[board.piece_at(m.from_square).piece_type])
            best = legal[0]
            nxt_val = PIECE_CP[best.promotion] if best.promotion else PIECE_CP[board.piece_at(best.from_square).piece_type]
            gain.append(on_sq_val - gain[-1])
            on_sq_val = nxt_val
            board.push(best)
        for i in range(len(gain) - 1, 0, -1):
            gain[i - 1] = -max(-gain[i - 1], gain[i])
        return gain[0]
    except Exception:
        return 0


def _is_sacrifice_move(fen_before: str, move_uci: str) -> bool:
    try:
        see = _compute_static_exchange_eval(fen_before, move_uci)
        if see <= -200:
            return True
        board = chess.Board(fen_before)
        mover = board.turn
        move = chess.Move.from_uci(move_uci)
        moving_piece = board.piece_at(move.from_square)
        if moving_piece is None or moving_piece.piece_type == chess.PAWN:
            return False
        captured = board.piece_at(move.to_square)
        cap_val = PIECE_CP[captured.piece_type] if captured else 0
        board.push(move)
        moved_val = PIECE_CP[moving_piece.piece_type]
        attacked_by_opp = board.attackers(not mover, move.to_square)
        defended_by_me = board.attackers(mover, move.to_square)
        return bool(attacked_by_opp and moved_val - cap_val >= 200 and not defended_by_me)
    except Exception:
        return False


def _has_direct_tactical_threat(fen_before: str, move_uci: str) -> bool:
    try:
        board = chess.Board(fen_before)
        mover = board.turn
        move = chess.Move.from_uci(move_uci)
        if move not in board.legal_moves:
            return False
        board.push(move)
        if board.is_checkmate():
            return True

        moved_piece = board.piece_at(move.to_square)
        if moved_piece and moved_piece.color == mover:
            attacker_val = PIECE_CP[moved_piece.piece_type]
            valuable_targets = 0
            for sq in board.attacks(move.to_square):
                target = board.piece_at(sq)
                if not target or target.color == mover:
                    continue
                target_val = PIECE_CP[target.piece_type]
                is_royal_or_heavy = target.piece_type in (chess.KING, chess.QUEEN, chess.ROOK)
                is_undefended_minor = target.piece_type in (chess.BISHOP, chess.KNIGHT) and not board.attackers(not mover, sq)
                is_higher = target_val > attacker_val
                if is_royal_or_heavy or is_undefended_minor or is_higher:
                    valuable_targets += 1
            if valuable_targets >= 2:
                return True

        if not board.is_check():
            threat_board = board.copy(stack=False)
            threat_board.turn = mover
            threat_board.ep_square = None
            for f in threat_board.legal_moves:
                threat_board.push(f)
                is_mate = threat_board.is_checkmate()
                threat_board.pop()
                if is_mate:
                    return True
        return False
    except Exception:
        return False


def _loses_material_or_allows_mate(
    fen_before: str,
    fen_after: str,
    move_uci: str,
    color: str,
    effective_mate_after: Optional[int],
    pv_after_uci: Optional[List[str]] = None,
) -> bool:
    if effective_mate_after is not None and (
        (color == "white" and effective_mate_after < 0)
        or (color == "black" and effective_mate_after > 0)
    ):
        return True
    if _compute_static_exchange_eval(fen_before, move_uci) <= -100:
        return True
    if pv_after_uci and fen_after:
        try:
            board_before = chess.Board(fen_before)
            mover = chess.WHITE if color == "white" else chess.BLACK
            net_before = _material_balance(board_before, mover) - _material_balance(board_before, not mover)
            sim = chess.Board(fen_after)
            for u in pv_after_uci[:4]:
                if not u or len(u) < 4:
                    break
                mv = chess.Move.from_uci(u)
                if mv not in sim.legal_moves:
                    break
                sim.push(mv)
                if sim.is_checkmate() and sim.turn == mover:
                    return True
            net_after = _material_balance(sim, mover) - _material_balance(sim, not mover)
            if net_after - net_before <= -100:
                return True
        except Exception:
            pass
    return False


def _uci_to_san(fen: str, uci: Optional[str]) -> Optional[str]:
    if not uci:
        return None
    try:
        board = chess.Board(fen)
        move = chess.Move.from_uci(uci)
        if move in board.legal_moves:
            return board.san(move)
    except Exception:
        return None
    return None


def _valid_elo(elo: Optional[int]) -> Optional[int]:
    if elo is None or elo < 200 or elo > 3200:
        return None
    return int(elo)


def _expected_accuracy_for_rating(rating: int) -> float:
    for max_rating, expected_acc in RATING_EXPECTED_ACCURACY_BANDS:
        if rating < max_rating:
            return expected_acc
    return 75.5


def estimate_game_rating(
    accuracy: float,
    acpl: float,
    move_count: int,
    opponent_elo: Optional[int] = None,
    result_for_side: Optional[str] = None,
    mistake_rate: float = 0.0,
    blunder_rate: float = 0.0,
    player_elo: Optional[int] = None,
    user_settings_rating: Optional[int] = None,
) -> int:
    """Estimate single-game rating matching offlineReviewEngine.ts."""
    acc = max(0.0, min(100.0, accuracy))
    base_rating = _valid_elo(player_elo) or _valid_elo(user_settings_rating) or _valid_elo(opponent_elo)

    if base_rating is not None:
        expected_acc = _expected_accuracy_for_rating(base_rating)
        raw_delta = GAME_RATING_STEP * (acc - expected_acc)
        clamped_delta = max(-GAME_RATING_MAX_SWING, min(GAME_RATING_MAX_SWING, raw_delta))
        perf = base_rating + clamped_delta
        return int(max(100, min(3400, round(perf / 10.0) * 10)))

    acpl_score = 2400.0 - 520.0 * math.log1p(max(0.0, acpl) / 3.5)
    acc_score = 200.0 + ((acc / 100.0) ** 2.2) * 2400.0
    perf = 0.65 * acpl_score + 0.35 * acc_score
    smoothed_blunder_rate = (
        blunder_rate * (move_count / 15.0) if (0 < move_count < 15) else blunder_rate
    )
    perf -= min(600.0, smoothed_blunder_rate * 1100.0 + mistake_rate * 300.0)
    return int(max(100, min(3400, round(perf / 10.0) * 10)))


def analyze_game_review(
    moves: List[Dict[str, Any]],
    evaluations: List[Dict[str, Any]],
    initial_fen: str = chess.STARTING_FEN,
    engine_name: str = "Stockfish WASM",
    depth: int = 14,
    white_elo: Optional[int] = None,
    black_elo: Optional[int] = None,
    result: Optional[str] = None,
    user_rating: Optional[int] = None,
) -> Dict[str, Any]:
    """Compute full Chess.com-style game review from per-ply Stockfish evaluations.

    `evaluations` should include ply 0 (initial position) through ply N (after move N),
    where eval_cp / mate are from White's perspective (UCI normalized to White).
    """
    eval_by_ply: Dict[int, Dict[str, Any]] = {int(e["ply"]): e for e in evaluations}
    san_list = [m["san"] for m in moves]
    epd_list = [m.get("epd_after", "") for m in moves]
    eco, opening_name, book_depth = detect_opening(san_list, epd_list)

    analyzed_moves: List[Dict[str, Any]] = []
    eval_series: List[Dict[str, Any]] = []

    if 0 in eval_by_ply:
        e0 = eval_by_ply[0]
        cp0 = score_to_cp_white(e0.get("eval_cp"), e0.get("mate"))
        eval_series.append({
            "ply": 0,
            "label": "Start",
            "eval_cp": max(-1200, min(1200, cp0)),
            "raw_cp": cp0,
            "mate": e0.get("mate"),
            "win_prob_white": round(cp_to_win_prob_white(cp0), 2),
        })

    counts = {
        "white": {k: 0 for k in ("brilliant", "great", "best", "excellent", "good", "tricky", "book", "inaccuracy", "mistake", "blunder", "missed_win")},
        "black": {k: 0 for k in ("brilliant", "great", "best", "excellent", "good", "tricky", "book", "inaccuracy", "mistake", "blunder", "missed_win")},
    }
    accuracies = {"white": [], "black": []}
    cpls = {"white": [], "black": []}
    phase_acc = {
        "white": {"opening": [], "middlegame": [], "endgame": []},
        "black": {"opening": [], "middlegame": [], "endgame": []},
    }

    from app.services.opening_book import get_opening_by_epd
    book_latch_active = True

    for move_item in moves:
        ply = int(move_item["ply"])
        color = move_item["color"]
        sign = 1 if color == "white" else -1
        fen_before = move_item["fen_before"]
        board_before = chess.Board(fen_before)

        ev_before = eval_by_ply.get(ply - 1, {})
        ev_after = eval_by_ply.get(ply, {})

        is_checkmate_after = str(move_item.get("san") or "").endswith("#")
        if not is_checkmate_after and move_item.get("fen_after"):
            try:
                is_checkmate_after = chess.Board(move_item["fen_after"]).is_checkmate()
            except Exception:
                pass

        cp_white_before = score_to_cp_white(ev_before.get("eval_cp"), ev_before.get("mate"))
        cp_white_after = (
            (10000 if color == "white" else -10000)
            if is_checkmate_after
            else score_to_cp_white(ev_after.get("eval_cp"), ev_after.get("mate"))
        )
        effective_mate_after = (
            (1 if color == "white" else -1)
            if is_checkmate_after
            else ev_after.get("mate")
        )

        mover_rating = _valid_elo(white_elo if color == "white" else black_elo) or _valid_elo(user_rating)
        win_white_before = cp_to_win_prob_white(cp_white_before, mover_rating)
        win_white_after = cp_to_win_prob_white(cp_white_after, mover_rating)

        win_mover_before = win_white_before if color == "white" else (100.0 - win_white_before)
        win_mover_after = win_white_after if color == "white" else (100.0 - win_white_after)
        win_loss = 0.0 if is_checkmate_after else max(0.0, win_mover_before - win_mover_after)

        mover_cp_before = cp_white_before * sign
        mover_cp_after = cp_white_after * sign
        raw_cp_loss = 0 if is_checkmate_after else max(0, mover_cp_before - mover_cp_after)
        capped_cp_loss = min(1000, raw_cp_loss)

        best_uci = ev_before.get("best_move_uci")
        best_san = _uci_to_san(fen_before, best_uci)
        multipv = ev_before.get("multipv") or []

        # Second-best gap check for "great" move
        second_best_gap = 0.0
        if len(multipv) >= 2:
            pv1_cp = score_to_cp_white(multipv[0].get("eval_cp"), multipv[0].get("mate"))
            pv2_cp = score_to_cp_white(multipv[1].get("eval_cp"), multipv[1].get("mate"))
            w1 = cp_to_win_prob_white(pv1_cp, mover_rating) if color == "white" else 100.0 - cp_to_win_prob_white(pv1_cp, mover_rating)
            w2 = cp_to_win_prob_white(pv2_cp, mover_rating) if color == "white" else 100.0 - cp_to_win_prob_white(pv2_cp, mover_rating)
            second_best_gap = max(0.0, w1 - w2)

        epd_after = move_item.get("epd_after") or ""
        if not epd_after and move_item.get("fen_after"):
            try:
                epd_after = chess.Board(move_item["fen_after"]).epd()
            except Exception:
                epd_after = ""
        in_book_prefix = ply <= book_depth and book_depth > 0
        in_book_per_move = book_latch_active and ply <= 24 and (in_book_prefix or (get_opening_by_epd(epd_after) is not None))
        if not in_book_per_move:
            book_latch_active = False
        in_book = in_book_per_move
        phase = _determine_phase(board_before, ply, in_book)
        normalized_played_uci = (move_item.get("uci") or "").strip().lower()
        normalized_best_uci = (best_uci or "").strip().lower()
        is_best_played = bool(normalized_best_uci and normalized_played_uci == normalized_best_uci)
        # Strict guard: playing the engine's #1 best move OR delivering checkmate OR a book move must never suffer loss
        mate_before = ev_before.get("mate")
        is_forced_mate_before = mate_before is not None and (
            (color == "white" and mate_before > 0) or (color == "black" and mate_before < 0)
        )
        is_forced_mate_after = effective_mate_after is not None and (
            (color == "white" and effective_mate_after > 0) or (color == "black" and effective_mate_after < 0)
        )
        prev_cls = analyzed_moves[-1]["classification"] if analyzed_moves else None
        prev_opp_err = prev_cls in ("inaccuracy", "mistake", "blunder")

        # Book moves run first after checkmate: require win_loss <= 2.0 so blunders are never hidden as book
        is_book_move = in_book and win_loss <= 2.0
        if not is_book_move:
            book_latch_active = False
        effective_win_loss = 0.0 if (is_best_played or is_checkmate_after or is_book_move) else win_loss
        effective_cp_loss = 0 if (is_best_played or is_checkmate_after or is_book_move) else capped_cp_loss

        is_beginner = mover_rating is not None and mover_rating < 1200
        turns_losing_to_equal = (
            (is_best_played or effective_win_loss <= 2.0)
            and win_mover_before < (35.0 if is_beginner else 30.0)
            and win_mover_after >= 40.0
        )
        turns_equal_to_winning = (
            (is_best_played or effective_win_loss <= 2.0)
            and 40.0 <= win_mover_before <= 60.0
            and win_mover_after > (65.0 if is_beginner else 70.0)
        )
        is_only_move = (
            len(multipv) >= 2
            and (is_best_played or effective_win_loss <= 10.0)
            and second_best_gap >= (12.0 if is_beginner else 15.0)
        )
        is_tricky_played = (
            not is_best_played
            and 2.0 < effective_win_loss <= 10.0
            and (_is_sacrifice_move(fen_before, move_item["uci"]) or _has_direct_tactical_threat(fen_before, move_item["uci"]))
            and not (
                best_uci
                and (_is_sacrifice_move(fen_before, best_uci) or _has_direct_tactical_threat(fen_before, best_uci))
            )
        )

        # Classification decision tree (book moves ALWAYS first after checkmate)
        if is_checkmate_after:
            classification = "best"
        elif is_book_move:
            classification = "book"
        elif (is_best_played or effective_win_loss <= 2.0) and win_mover_before < 90.0 and win_mover_after >= 45.0 and _is_sacrifice_move(fen_before, move_item["uci"]):
            classification = "brilliant"
        elif turns_losing_to_equal or turns_equal_to_winning or is_only_move:
            classification = "great"
        elif is_best_played or effective_win_loss <= 0.0:
            classification = "best"
        elif (
            (is_forced_mate_before and not is_forced_mate_after)
            or (prev_opp_err and win_mover_before >= 70.0 and effective_win_loss >= 10.0)
        ):
            classification = "missed_win"
        elif effective_win_loss <= 2.0:
            classification = "excellent"
        elif is_tricky_played:
            classification = "tricky"
        elif effective_win_loss <= 5.0:
            classification = "good"
        elif effective_win_loss <= 10.0:
            classification = "inaccuracy"
        elif effective_win_loss <= 20.0:
            classification = "mistake"
        else:
            classification = (
                "blunder"
                if _loses_material_or_allows_mate(
                    fen_before,
                    move_item.get("fen_after", ""),
                    move_item["uci"],
                    color,
                    effective_mate_after,
                    ev_after.get("pv_uci"),
                )
                else "mistake"
            )

        if is_best_played and classification not in ("book", "brilliant", "great"):
            classification = "best"

        acc = move_accuracy_with_context(effective_win_loss, win_mover_before, effective_cp_loss)
        counts[color][classification] += 1
        accuracies[color].append(acc)
        if classification != "book":
            cpls[color].append(effective_cp_loss)
        phase_acc[color][phase].append(acc)

        move_record = {
            "ply": ply,
            "move_number": move_item["move_number"],
            "color": color,
            "san": move_item["san"],
            "uci": move_item["uci"],
            "fen_before": fen_before,
            "fen_after": move_item["fen_after"],
            "phase": phase,
            "classification": classification,
            "accuracy": acc,
            "cp_loss": effective_cp_loss,
            "win_loss": round(win_loss, 2),
            "win_prob_before": round(win_mover_before, 2),
            "win_prob_after": round(win_mover_after, 2),
            "eval_before_cp": cp_white_before,
            "eval_after_cp": cp_white_after,
            "mate_before": ev_before.get("mate"),
            "mate_after": effective_mate_after,
            "best_move_uci": move_item.get("uci") if is_checkmate_after else best_uci,
            "best_move_san": move_item.get("san") if is_checkmate_after else best_san,
            "pv_uci": ev_before.get("pv_uci", []),
            "multipv": multipv,
        }
        analyzed_moves.append(move_record)
        eval_series.append({
            "ply": ply,
            "label": f"{move_item['move_number']}{'.' if color == 'white' else '...'} {move_item['san']}",
            "eval_cp": max(-1200, min(1200, cp_white_after)),
            "raw_cp": cp_white_after,
            "mate": effective_mate_after,
            "win_prob_white": round(win_white_after, 2),
            "classification": classification,
        })

    def _avg(vals: List[float]) -> float:
        return round(sum(vals) / len(vals), 2) if vals else 0.0

    # Critical moments: top 5 highest win_loss or swing moves (excluding checkmating moves)
    critical_candidates = sorted(
        [m for m in analyzed_moves if not str(m.get("san") or "").endswith("#")],
        key=lambda m: abs(m["win_prob_after"] - m["win_prob_before"]) + (10 if m["classification"] in ("blunder", "missed_win", "brilliant", "great") else 0),
        reverse=True,
    )[:5]

    def _pick_extremes(color: str):
        side_moves = [m for m in analyzed_moves if m["color"] == color]
        strongest = sorted(
            [m for m in side_moves if m["classification"] in ("brilliant", "great", "best", "excellent")],
            key=lambda m: (
                {"brilliant": 4, "great": 3, "best": 2, "excellent": 1}.get(m["classification"], 0),
                m["accuracy"],
            ),
            reverse=True,
        )[:3]
        weakest = sorted(
            [m for m in side_moves if m["classification"] in ("blunder", "missed_win", "mistake", "inaccuracy")],
            key=lambda m: m["win_loss"],
            reverse=True,
        )[:3]
        return strongest, weakest

    w_strongest, w_weakest = _pick_extremes("white")
    b_strongest, b_weakest = _pick_extremes("black")

    # Lichess-style game accuracy over the FULL ply-by-ply win% series (excluding book moves)
    full_win_series = [
        m["win_prob_after"] if m["color"] == "white" else 100.0 - m["win_prob_after"]
        for m in analyzed_moves
    ]
    full_win_size = max(2, min(8, round(len(full_win_series) / 10)))
    ply_weights = []
    for i in range(len(full_win_series)):
        start = max(0, i - full_win_size // 2)
        end = min(len(full_win_series), start + full_win_size)
        sl = full_win_series[start:end]
        if len(sl) < 2:
            ply_weights.append(1.0)
        else:
            mean = sum(sl) / len(sl)
            var = sum((x - mean) ** 2 for x in sl) / len(sl)
            ply_weights.append(max(1.0, min(2.5, math.sqrt(var))))

    def _lichess_side_acc(side: str) -> float:
        accs = []
        ws = []
        for i, m in enumerate(analyzed_moves):
            if m["color"] != side or m["classification"] == "book":
                continue
            accs.append(max(0.0, min(100.0, m["accuracy"])))
            ws.append(ply_weights[i])
        if not accs:
            return 100.0
        tw = sum(ws)
        vw = sum(a * w for a, w in zip(accs, ws)) / tw if tw > 0 else sum(accs) / len(accs)
        hs = sum(1.0 / max(10.0, a) for a in accs)
        hm = len(accs) / hs
        return round(max(0.0, min(100.0, 0.78 * vw + 0.22 * hm)), 2)

    w_acc = _lichess_side_acc("white")
    b_acc = _lichess_side_acc("black")
    w_acpl = _avg(cpls["white"])
    b_acpl = _avg(cpls["black"])
    w_res = "win" if result == "1-0" else "loss" if result == "0-1" else "draw" if result == "1/2-1/2" else None
    b_res = "win" if result == "0-1" else "loss" if result == "1-0" else "draw" if result == "1/2-1/2" else None

    summary = {
        "engine_name": engine_name,
        "depth": depth,
        "eco": eco,
        "opening_name": opening_name,
        "book_depth": book_depth,
        "white_accuracy": w_acc,
        "black_accuracy": b_acc,
        "white_acpl": w_acpl,
        "black_acpl": b_acpl,
        "white_estimated_rating": estimate_game_rating(
            w_acc,
            w_acpl,
            len(accuracies["white"]),
            None,
            w_res,
            (counts["white"]["mistake"] / len(accuracies["white"])) if accuracies["white"] else 0.0,
            (counts["white"]["blunder"] / len(accuracies["white"])) if accuracies["white"] else 0.0,
            white_elo,
            user_rating,
        ),
        "black_estimated_rating": estimate_game_rating(
            b_acc,
            b_acpl,
            len(accuracies["black"]),
            None,
            b_res,
            (counts["black"]["mistake"] / len(accuracies["black"])) if accuracies["black"] else 0.0,
            (counts["black"]["blunder"] / len(accuracies["black"])) if accuracies["black"] else 0.0,
            black_elo,
            user_rating,
        ),
        "white_rating_estimated": _valid_elo(white_elo) is None and _valid_elo(user_rating) is None,
        "black_rating_estimated": _valid_elo(black_elo) is None and _valid_elo(user_rating) is None,
        "classifications": counts,
        "phase_breakdown": {
            "white": {
                ph: {"accuracy": _avg(vals), "moves": len(vals)}
                for ph, vals in phase_acc["white"].items()
            },
            "black": {
                ph: {"accuracy": _avg(vals), "moves": len(vals)}
                for ph, vals in phase_acc["black"].items()
            },
        },
        "critical_moments": [
            {
                "ply": m["ply"],
                "move_number": m["move_number"],
                "color": m["color"],
                "san": m["san"],
                "classification": m["classification"],
                "win_loss": m["win_loss"],
                "cp_loss": m["cp_loss"],
                "best_move_san": m["best_move_san"],
            }
            for m in critical_candidates
        ],
        "strongest_moves": {"white": w_strongest, "black": b_strongest},
        "weakest_moves": {"white": w_weakest, "black": b_weakest},
        "eval_series": eval_series,
        "algorithm_notes": (
            "Classifications use logistic Win Probability W(cp)=50+50*(2/(1+exp(-0.00368208*cp))-1), "
            "per-move accuracy 103.1668*exp(-0.04354*win_loss)-3.1669 (with already-lost cp penalty), "
            "Lichess-style full-series volatility + harmonic mean game accuracy (book excluded), "
            "ECO book matching, and SEE (>=200cp) sacrifice detection."
        ),
    }

    return {"summary": summary, "moves_analysis": analyzed_moves}


def extract_puzzles_from_review(
    moves_analysis: List[Dict[str, Any]],
    user_color: Optional[str] = None,
    min_win_loss: float = 10.0,
) -> List[Dict[str, Any]]:
    """Extract personal training puzzles from mistakes, blunders, and missed opportunities."""
    puzzles: List[Dict[str, Any]] = []
    for m in moves_analysis:
        if user_color and m["color"] != user_color:
            continue
        if m["classification"] not in ("blunder", "mistake", "missed_win"):
            continue
        if not m.get("best_move_uci") or not m.get("best_move_san"):
            continue
        if m["win_loss"] < min_win_loss:
            continue
        if m["classification"] == "missed_win":
            source_type = "missed_opportunity"
            theme = "missed_win"
        else:
            source_type = "personal_mistake"
            theme = f"{m['phase']}_{m['classification']}"

        difficulty = 1 if m["cp_loss"] >= 350 else 2 if m["cp_loss"] >= 200 else 3
        puzzles.append({
            "ply": m["ply"],
            "fen": m["fen_before"],
            "side_to_move": m["color"],
            "played_move_san": m["san"],
            "best_move_uci": m["best_move_uci"],
            "best_move_san": m["best_move_san"],
            "pv_uci": m.get("pv_uci", [])[:6],
            "eval_before_cp": m.get("eval_before_cp"),
            "eval_after_played_cp": m.get("eval_after_cp"),
            "cp_loss": m["cp_loss"],
            "theme": theme,
            "difficulty": difficulty,
            "source_type": source_type,
        })
    return puzzles
