import chess
import pytest
from unittest.mock import AsyncMock, MagicMock, patch

from app.services.training_library import (
    DRILLS_LIBRARY,
    GENERAL_PUZZLES,
    PATTERNS_AND_POSITIONS,
)


def test_bundled_puzzles_patterns_and_drills_are_chess_valid():
    assert len(GENERAL_PUZZLES) >= 90

    # Check all 7 tiers exist
    tiers = {p["difficulty_tier"] for p in GENERAL_PUZZLES}
    assert tiers == {"beginner", "easy", "rookie", "intermediate", "advanced", "hard", "master"}

    # Check multi-move mates exist
    mate_depths = {p["mate_in"] for p in GENERAL_PUZZLES if p["mate_in"] is not None}
    assert 1 in mate_depths
    assert 2 in mate_depths
    assert 3 in mate_depths
    assert 4 in mate_depths
    assert any(m >= 5 for m in mate_depths)

    # Validate every single puzzle's FEN and solution_line_uci with python-chess
    for p in GENERAL_PUZZLES:
        board = chess.Board(p["fen"])
        assert board.is_valid(), f"Invalid FEN in {p['puzzle_key']}"
        line = p["solution_line_uci"]
        assert len(line) >= 1
        for uci in line:
            mv = chess.Move.from_uci(uci)
            assert mv in board.legal_moves, f"Illegal move {uci} in {p['puzzle_key']}"
            board.push(mv)
        if p["mate_in"] is not None:
            assert board.is_checkmate(), f"Mate puzzle {p['puzzle_key']} did not end in checkmate"

    # Validate every checkmate pattern & motif
    assert len(PATTERNS_AND_POSITIONS) >= 22
    for pat in PATTERNS_AND_POSITIONS:
        b = chess.Board(pat["fen"])
        assert b.is_valid(), f"Invalid FEN in pattern {pat['id']}"
        line = pat.get("solution_line_uci") or [pat["solution_uci"]]
        for uci in line:
            mv = chess.Move.from_uci(uci)
            assert mv in b.legal_moves, f"Illegal move {uci} in pattern {pat['id']}"
            b.push(mv)
        if pat["category"] == "Checkmate Patterns":
            assert b.is_checkmate(), f"Checkmate pattern {pat['id']} did not end in checkmate"

    # Validate all drills
    assert len(DRILLS_LIBRARY) >= 30
    cats = {d["category"] for d in DRILLS_LIBRARY}
    assert cats == {"endgame", "tactical", "positional"}
    for d in DRILLS_LIBRARY:
        b = chess.Board(d["fen"])
        assert b.is_valid(), f"Invalid FEN in drill {d['id']}"
        mv = chess.Move.from_uci(d["recommended_move_uci"])
        assert mv in b.legal_moves, f"Illegal move {d['recommended_move_uci']} in drill {d['id']}"


@pytest.mark.asyncio
async def test_nested_opening_tree_and_lichess_explorer_cache_fallback(async_db_session):
    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "tree@chesslab.dev",
            "username": "treeuser",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # 1. Nested Opening Tree
    tree_res = await client.get("/api/explorer/families/italian-game/tree", headers=headers)
    assert tree_res.status_code == 200
    tree = tree_res.json()
    assert tree["root"]["id"] == "root"
    assert len(tree["root"]["children"]) >= 1
    assert len(tree["mainline_node_ids"]) >= 8
    first_node = tree["root"]["children"][0]
    assert first_node["san"] == "e4"
    assert first_node["coach_note"]

    sic_tree = await client.get("/api/explorer/families/sicilian-defense/tree", headers=headers)
    assert sic_tree.status_code == 200
    assert sic_tree.json()["total_variations"] >= 300

    # Verify Caro-Kann Named Variations Hierarchy (Major at top, Minor collapsed below)
    ck_tree = await client.get("/api/explorer/families/caro-kann-defense/tree", headers=headers)
    assert ck_tree.status_code == 200
    ck_data = ck_tree.json()
    major_names = [g["name"] for g in ck_data["major_variations"]]
    assert "Main Line" in major_names
    assert any("Classical" in n for n in major_names)
    assert any("Advance" in n for n in major_names)
    assert any("Exchange" in n for n in major_names)
    assert len(ck_data["minor_variations"]) >= 1

    # 2. Lichess Explorer live response + SQLite caching
    fake_payload = {
        "white": 1000,
        "draws": 800,
        "black": 600,
        "opening": {"eco": "C50", "name": "Italian Game"},
        "moves": [
            {
                "uci": "c2c3",
                "san": "c3",
                "white": 500,
                "draws": 400,
                "black": 300,
                "averageRating": 2580,
                "opening": {"eco": "C53", "name": "Italian Game: Classical Variation"},
            }
        ],
        "topGames": [],
    }
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = fake_payload

    fen_italian = "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"
    with patch("app.services.lichess_explorer.httpx.AsyncClient") as mock_client_cls:
        mock_instance = AsyncMock()
        mock_instance.get.return_value = mock_resp
        mock_client_cls.return_value.__aenter__.return_value = mock_instance

        r1 = await client.get(
            "/api/explorer/lichess",
            params={"fen": fen_italian, "source": "masters"},
            headers=headers,
        )
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["fallback_used"] is False
        assert d1["cached"] is False
        assert d1["total_games"] == 2400
        assert d1["moves"][0]["san"] == "c3"

        # Second request must hit SQLite cache without calling httpx again
        r2 = await client.get(
            "/api/explorer/lichess",
            params={"fen": fen_italian, "source": "masters"},
            headers=headers,
        )
        assert r2.status_code == 200
        assert r2.json()["cached"] is True
        assert mock_instance.get.await_count == 1

    # 3. Lichess 429 / 401 graceful fallback to local TSV tree
    mock_429 = MagicMock()
    mock_429.status_code = 429
    with patch("app.services.lichess_explorer.httpx.AsyncClient") as mock_client_cls:
        mock_instance = AsyncMock()
        mock_instance.get.return_value = mock_429
        mock_client_cls.return_value.__aenter__.return_value = mock_instance

        r_fb = await client.get(
            "/api/explorer/lichess",
            params={"fen": chess.STARTING_FEN, "source": "masters"},
            headers=headers,
        )
        assert r_fb.status_code == 200
        fb = r_fb.json()
        assert fb["fallback_used"] is True
        assert fb["source"] == "local_tsv_fallback"
        assert any(m["san"] == "e4" for m in fb["moves"])


@pytest.mark.asyncio
async def test_puzzle_filters_multimove_attempt_and_drills_endpoints(async_db_session):
    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "puz@chesslab.dev",
            "username": "puzuser",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    meta = await client.get("/api/training/puzzles-meta", headers=headers)
    assert meta.status_code == 200
    assert meta.json()["total"] >= 90

    mate2_list = await client.get("/api/training/general-puzzles?mate_in=2", headers=headers)
    assert mate2_list.status_code == 200
    mates = mate2_list.json()
    assert len(mates) >= 5

    mate2_plus = await client.get("/api/training/general-puzzles?mate_in=2_plus", headers=headers)
    assert mate2_plus.status_code == 200
    assert len(mate2_plus.json()) >= 20
    for tier_name in ("beginner", "intermediate", "advanced", "hard", "master"):
        t_res = await client.get(f"/api/training/general-puzzles?tier={tier_name}", headers=headers)
        assert t_res.status_code == 200
        assert len(t_res.json()) >= 5
    multi = next(m for m in mates if len(m["solution_line_uci"]) >= 3)

    # Step 0 right move -> step_correct=True, solved=False (until final step)
    s0 = await client.post(
        f"/api/training/general-puzzles/{multi['puzzle_key']}/attempt",
        headers=headers,
        json={"move_uci": multi["solution_line_uci"][0], "step_idx": 0, "completed_line": False},
    )
    assert s0.status_code == 200
    assert s0.json()["step_correct"] is True
    assert s0.json()["solved"] is False

    # Final step -> solved=True
    last_idx = len(multi["solution_line_uci"]) - 1
    s_last = await client.post(
        f"/api/training/general-puzzles/{multi['puzzle_key']}/attempt",
        headers=headers,
        json={"move_uci": multi["solution_line_uci"][last_idx], "step_idx": last_idx, "completed_line": True},
    )
    assert s_last.status_code == 200
    assert s_last.json()["solved"] is True

    # Drills endpoint
    drills = await client.get("/api/training/drills", headers=headers)
    assert drills.status_code == 200
    assert len(drills.json()) >= 30
    pos_drills = await client.get("/api/training/drills?category=positional", headers=headers)
    assert pos_drills.status_code == 200
    assert len(pos_drills.json()) >= 10


@pytest.mark.asyncio
async def test_analytics_primary_player_only_and_bot_analytics(async_db_session):
    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "ana31@chesslab.dev",
            "username": "primaryUser",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={
            "pgn": '[Event "Online"]\n[White "primaryUser"]\n[Black "randomOpp123"]\n[WhiteElo "1550"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
            "source": "pgn_paste",
        },
    )
    await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={
            "pgn": '[Event "Match vs Steady Viktor"]\n[White "primaryUser"]\n[Black "Steady Viktor"]\n[BlackElo "1200"]\n[Result "1-0"]\n\n1. d4 d5 2. Bf4 Nf6 1-0',
            "source": "bot",
            "include_in_analytics": False,
        },
    )

    ana = await client.get("/api/analytics/player", headers=headers)
    assert ana.status_code == 200
    body = ana.json()

    # Opponents must NOT clutter available_players
    avail_names = [p["name"] for p in body["available_players"]]
    assert "primaryUser" in avail_names
    assert "randomOpp123" not in avail_names
    assert "Steady Viktor" not in avail_names

    # Bot analytics must be populated separately
    bot_a = body["bot_analytics"]
    assert bot_a["totals"]["games"] == 1
    assert bot_a["totals"]["wins"] == 1
    assert bot_a["by_bot"][0]["bot_name"] == "Steady Viktor"
    assert bot_a["by_bot"][0]["win_rate"] == 100.0
