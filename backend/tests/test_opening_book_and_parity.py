import chess
from app.services.opening_book import detect_opening
from app.services.review_engine import (
    analyze_game_review,
    estimate_game_rating,
    move_accuracy_from_win_loss,
)


def test_opening_book_epd_fallback_no_off_by_one():
    # Force EPD fallback by passing non-matching dummy SANs with real EPDs for 1. e4 e5
    board = chess.Board()
    epds = []
    for san in ("e4", "e5"):
        board.push_san(san)
        epds.append(board.epd())
    eco, name, depth = detect_opening(["DUMMY1", "DUMMY2"], epds)
    assert eco is not None
    assert name is not None
    assert depth == 2


def test_backend_accuracy_rating_and_checkmate_parity():
    # Standard Lichess -0.04354 curve
    acc25 = move_accuracy_from_win_loss(25.0)
    assert 25.0 < acc25 < 40.0

    # Rating scales across 200-3000 with steep ACPL drop
    weak = estimate_game_rating(49.4, 180, 20, 1200, "loss", 0.25, 0.3)
    strong = estimate_game_rating(75.0, 55, 20, 1200, "win", 0.05, 0.0)
    assert weak < 800
    assert strong - weak > 500

    # Checkmate move gets decisive mate eval in eval_series & excluded from critical_moments
    rev = analyze_game_review(
        moves=[
            {
                "ply": 1,
                "move_number": 17,
                "color": "white",
                "san": "Rd8#",
                "uci": "d1d8",
                "fen_before": "6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 17",
                "fen_after": "3R2k1/5ppp/8/8/8/8/8/6K1 b - - 1 17",
                "epd_after": "3R2k1/5ppp/8/8/8/8/8/6K1 b - -",
            }
        ],
        evaluations=[
            {"ply": 0, "eval_cp": 500, "mate": 1, "best_move_uci": "d1a1", "pv_uci": ["d1a1"]},
            {"ply": 1, "eval_cp": 0, "mate": 0, "best_move_uci": None, "pv_uci": []},
        ],
        result="1-0",
        depth=18,
    )
    m = rev["moves_analysis"][0]
    assert m["classification"] == "best"
    assert m["eval_after_cp"] == 10000
    assert m["mate_after"] == 1
    assert rev["summary"]["eval_series"][1]["mate"] == 1
    assert all(cm["san"] != "Rd8#" for cm in rev["summary"]["critical_moments"])


def test_see_includes_final_recapture_and_single_blunder_not_crushed():
    from app.services.review_engine import _compute_static_exchange_eval, _is_sacrifice_move

    # Ruy Lopez 4.Bxc6 is a normal trade, NOT a >= 2-pawn sacrifice
    ruy_fen = "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4"
    assert _compute_static_exchange_eval(ruy_fen, "b5c6") >= -50
    assert _is_sacrifice_move(ruy_fen, "b5c6") is False

    # Short 10-move game with 1 blunder stays realistically rated (not ~350)
    short_rating = estimate_game_rating(71.5, 62, 10, 1100, "loss", 0.0, 0.1)
    assert 950 <= short_rating <= 1300

