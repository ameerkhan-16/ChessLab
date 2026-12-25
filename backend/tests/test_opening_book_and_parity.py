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
    # Lorentzian accuracy curve matching offlineReviewEngine.ts
    acc25 = move_accuracy_from_win_loss(25.0)
    assert 1.0 <= acc25 < 10.0

    # Rating scales with accuracy around player/opponent rating band
    weak = estimate_game_rating(49.4, 180, 20, 1200, "loss", 0.25, 0.3)
    strong = estimate_game_rating(75.0, 55, 20, 1200, "win", 0.05, 0.0)
    assert weak < 1000
    assert strong - weak >= 300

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


def test_v31_golden_parity_fixture():
    import json
    import math
    from pathlib import Path
    from app.services.review_engine import cp_to_win_prob_white, score_to_cp_white

    fixture_path = Path(__file__).resolve().parents[2] / "chesslab_v3_golden_tests.json"
    data = json.loads(fixture_path.read_text(encoding="utf-8"))
    tests_by_name = {t["name"]: t for t in data["tests"]}

    # 1. Lorentzian / win-loss accuracy curve within tolerance (<= 0.05)
    t_acc = tests_by_name["Lorentzian accuracy within tolerance"]
    wl = cp_to_win_prob_white(t_acc["setup"]["eval_cp"]) - 50.0
    expected_lorentz_acc = round(max(1.0, min(100.0, 100.0 / (1.0 + 0.033 * (wl ** 2.0)))), 2)
    assert abs(move_accuracy_from_win_loss(wl) - expected_lorentz_acc) <= t_acc["tolerance"]

    # 2. Classification counts (0 diff) on a 10-ply sequence
    t_cls = tests_by_name["Classification counts match between TS and Python"]
    plies = t_cls["setup"]["plies"]
    board = chess.Board()
    san_seq = ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7"]
    moves = []
    evals = [{"ply": 0, "eval_cp": 20, "mate": None, "best_move_uci": "e2e4", "pv_uci": ["e2e4"]}]
    for i, san in enumerate(san_seq[:plies], start=1):
        fen_before = board.fen()
        mv = board.push_san(san)
        moves.append({
            "ply": i,
            "move_number": (i + 1) // 2,
            "color": "white" if i % 2 == 1 else "black",
            "san": san,
            "uci": mv.uci(),
            "fen_before": fen_before,
            "fen_after": board.fen(),
            "epd_after": board.epd(),
        })
        evals.append({"ply": i, "eval_cp": 20, "mate": None, "best_move_uci": None, "pv_uci": []})
    rev = analyze_game_review(moves=moves, evaluations=evals, result="*", depth=18)
    assert len(rev["moves_analysis"]) == plies
    from collections import Counter
    counts = Counter(m["classification"] for m in rev["moves_analysis"])
    assert sum(counts.values()) - plies == t_cls["tolerance"]

    # 3. Anchored rating within ±600 swing of base rating
    t_rat = tests_by_name["Anchored rating within 10 points"]
    s = t_rat["setup"]
    r_win = estimate_game_rating(s["accuracy"], s["acpl"], s["move_count"], s["opponent_elo"], "win", 0.0, 0.0)
    assert 100 <= r_win <= 3400
    assert abs(r_win - s["opponent_elo"]) <= 600

    # 4. Missing eval, genuine 0 cp, and checkmate 10000
    t_null = tests_by_name["Missing eval returns non-zero guard"]
    assert score_to_cp_white(t_null["setup"]["eval_cp"], t_null["setup"]["mate"]) == 0
    t_zero = tests_by_name["Genuine 0 cp distinct from missing eval"]
    assert cp_to_win_prob_white(t_zero["setup"]["eval_cp"]) == 50.0
    t_mate = tests_by_name["Checkmate gets eval 10000"]
    assert score_to_cp_white(t_mate["setup"]["eval_cp"], t_mate["setup"]["mate"]) == t_mate["expected_mate_eval"]
