import chess
from app.services.lichess_explorer import _local_tsv_fallback
from app.services.opening_book import get_ranked_book_continuations


def _fen_after(moves: list[str]) -> str:
    board = chess.Board()
    for san in moves:
        board.push_san(san)
    return board.fen()


def test_offline_ranking_key_positions():
    # Start position: e4 and d4 in top 2
    start_top = [m["san"] for m in get_ranked_book_continuations(_fen_after([]))]
    assert set(start_top[:2]) == {"e4", "d4"}

    # After 1.e4: c5 first, and e5, e6, c6 in top 4
    e4_top = [m["san"] for m in get_ranked_book_continuations(_fen_after(["e4"]))]
    assert e4_top[0] == "c5"
    assert set(e4_top[:4]) == {"c5", "e5", "e6", "c6"}

    # After 1.e4 e5: Nf3 first
    e4e5_top = [m["san"] for m in get_ranked_book_continuations(_fen_after(["e4", "e5"]))]
    assert e4e5_top[0] == "Nf3"

    # After 1.e4 e5 2.Nf3: Nc6 first
    nf3_top = [m["san"] for m in get_ranked_book_continuations(_fen_after(["e4", "e5", "Nf3"]))]
    assert nf3_top[0] == "Nc6"

    # After 1.d4: Nf6 and d5 in top 2
    d4_top = [m["san"] for m in get_ranked_book_continuations(_fen_after(["d4"]))]
    assert set(d4_top[:2]) == {"Nf6", "d5"}


def test_offline_ranking_eco_fallback_for_deeper_position():
    # 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 -> Nf6 is main line
    deep_fen = _fen_after(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4"])
    top = [m["san"] for m in get_ranked_book_continuations(deep_fen)]
    assert top[0] == "Nf6"


def test_local_tsv_fallback_labels_book_estimate():
    board = chess.Board(_fen_after(["e4", "e5"]))
    res = _local_tsv_fallback(board, "masters", "Offline")
    assert res["fallback_used"] is True
    assert "book estimate" in res["status_note"].lower()
    assert res["moves"][0]["san"] == "Nf3"
    assert res["moves"][0]["is_book_estimate"] is True
    assert res["moves"][0]["popularity_pct"] > 0
