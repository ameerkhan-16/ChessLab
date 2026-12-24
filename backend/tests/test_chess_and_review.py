import chess
import pytest

from app.services.chess_parser import (
    build_game_from_fen,
    extract_position_facts,
    parse_pgn_games,
    validate_move_list,
)
from app.services.review_engine import (
    analyze_game_review,
    cp_to_win_prob_white,
    extract_puzzles_from_review,
    move_accuracy_from_win_loss,
)

SAMPLE_MULTI_PGN = """
[Event "Club Championship"]
[Site "London"]
[Date "2026.01.10"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[WhiteElo "1750"]
[BlackElo "1720"]
[TimeControl "600+0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. Qb3 1-0

[Event "Blitz Match"]
[Site "Online"]
[Date "2026.01.11"]
[White "Bob"]
[Black "Alice"]
[Result "0-1"]
[TimeControl "180+2"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 0-1
"""


def test_parse_multiple_pgn_games_and_eco():
    games = parse_pgn_games(SAMPLE_MULTI_PGN)
    assert len(games) == 2

    g1 = games[0]
    assert g1["white_player"] == "Alice"
    assert g1["black_player"] == "Bob"
    assert g1["time_class"] == "rapid"
    assert g1["eco"] in ("C50", "C53", "C54", "C55")
    assert g1["ply_count"] == 19
    assert len(g1["moves"]) == 19
    assert len(g1["epds"]) == 20

    g2 = games[1]
    assert g2["time_class"] == "blitz"
    assert g2["eco"] in ("D30", "D37", "D53")
    assert g2["ply_count"] == 8


def test_fen_import_and_illegal_fen():
    item = build_game_from_fen(
        fen="r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
        moves_san=["Bb5", "a6"],
    )
    assert item["ply_count"] == 2
    assert item["moves"][0]["san"] == "Bb5"
    assert item["moves"][1]["san"] == "a6"

    with pytest.raises(ValueError):
        build_game_from_fen("invalid fen string")


def test_extract_position_facts_and_move_validation():
    # Position with hanging knight on e5 and pin / tactical features
    fen = "r1bqkbnr/pppp1ppp/2n5/4n3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 4"
    facts = extract_position_facts(fen)
    assert facts["turn"] == "white"
    assert facts["legal_moves_count"] > 10
    assert facts["material"]["balance_cp_white_perspective"] < 0

    check = validate_move_list(fen, ["Nxe5", "Bb5", "Ke9", "Qd8"])
    valid_sans = [m["san"] for m in check["valid"]]
    assert "Nxe5" in valid_sans
    assert "Bb5" in valid_sans
    assert "Ke9" in check["invalid"]
    assert "Qd8" in check["invalid"]


def test_review_engine_classifications_and_puzzles():
    pgn = """
[Event "Test Review"]
[White "PlayerA"]
[Black "PlayerB"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 Bc5 5. Nxf7 1-0
"""
    parsed = parse_pgn_games(pgn)[0]
    moves = parsed["moves"]

    # Construct synthetic Stockfish evaluations per ply (White perspective cp)
    evals = [
        {"ply": 0, "eval_cp": 20, "best_move_uci": "e2e4", "pv_uci": ["e2e4"]},
        {"ply": 1, "eval_cp": 25, "best_move_uci": "e7e5", "pv_uci": ["e7e5"]},
        {"ply": 2, "eval_cp": 25, "best_move_uci": "g1f3", "pv_uci": ["g1f3"]},
        {"ply": 3, "eval_cp": 25, "best_move_uci": "b8c6", "pv_uci": ["b8c6"]},
        {"ply": 4, "eval_cp": 30, "best_move_uci": "f1c4", "pv_uci": ["f1c4"]},
        {"ply": 5, "eval_cp": 20, "best_move_uci": "g8f6", "pv_uci": ["g8f6"]},
        {"ply": 6, "eval_cp": 35, "best_move_uci": "f3g5", "pv_uci": ["f3g5"]},
        # After 4. Ng5 (ply 7), position is near equal and best move for Black is d7d5
        {"ply": 7, "eval_cp": 35, "best_move_uci": "d7d5", "pv_uci": ["d7d5", "e4d5"]},
        # Black plays 4...Bc5?? (ply 8) -> eval jumps to +550 for White; White best move is g5f7
        {"ply": 8, "eval_cp": 550, "best_move_uci": "g5f7", "pv_uci": ["g5f7"]},
        # White plays 5. Nxf7 (ply 9)
        {"ply": 9, "eval_cp": 580, "best_move_uci": "d8e7", "pv_uci": ["d8e7"]},
    ]

    review = analyze_game_review(moves=moves, evaluations=evals, depth=16)
    summary = review["summary"]
    analyzed = review["moves_analysis"]

    assert summary["white_accuracy"] > 85.0
    assert analyzed[7]["san"] == "Bc5"
    assert analyzed[7]["classification"] == "blunder"
    assert analyzed[7]["best_move_san"] == "d5"

    puzzles = extract_puzzles_from_review(analyzed, user_color="black")
    assert len(puzzles) >= 1
    assert puzzles[0]["best_move_san"] == "d5"
    assert cp_to_win_prob_white(0) == pytest.approx(50.0, abs=0.1)
    assert move_accuracy_from_win_loss(0) == 100.0


def test_try_score_to_cp_white():
    from app.services.review_engine import try_score_to_cp_white, score_to_cp_white

    # Missing evalCp should return None (even when mate is provided, no mate value given means None)
    assert try_score_to_cp_white(None, None) is None

    # When mate is provided, it takes precedence over evalCp
    assert try_score_to_cp_white(None, 1) == 10000
    assert try_score_to_cp_white(None, -1) == -10000

    # Genuine 0 cp should be preserved and distinct from None
    assert try_score_to_cp_white(0, None) == 0
    assert try_score_to_cp_white(0, 1) == 10000
    assert try_score_to_cp_white(0, -1) == -10000

    # score_to_cp_white should still work for callers not yet updated
    assert score_to_cp_white(None, None) == 0
    assert score_to_cp_white(0, None) == 0
    assert score_to_cp_white(0, 1) == 10000
