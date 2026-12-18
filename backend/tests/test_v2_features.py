import pytest

from app.services.offline_coach import explain_move_offline


@pytest.mark.asyncio
async def test_v2_auth_phone_verification_and_password_reset(async_db_session):
    client, _, _ = async_db_session

    # Password mismatch rejected
    bad_reg = await client.post(
        "/api/auth/register",
        json={
            "phone": "+91 98765-43210",
            "username": "phone_player",
            "password": "Secret123!",
            "confirm_password": "DifferentPassword",
        },
    )
    assert bad_reg.status_code == 400

    # Phone-only registration succeeds with dev verification code
    reg = await client.post(
        "/api/auth/register",
        json={
            "phone": "+91 98765-43210",
            "username": "phone_player",
            "password": "Secret123!",
            "confirm_password": "Secret123!",
        },
    )
    assert reg.status_code == 201
    data = reg.json()
    assert data["verification_required"] is True
    assert data["dev_verification_code"]
    assert data["user"]["phone"] == "+919876543210"
    assert data["user"]["is_verified"] is False

    # Wrong verification code fails
    bad_ver = await client.post(
        "/api/auth/verify",
        json={"contact_or_username": "+919876543210", "code": "000000"},
    )
    assert bad_ver.status_code == 400

    # Correct verification code succeeds
    ver = await client.post(
        "/api/auth/verify",
        json={
            "contact_or_username": "+919876543210",
            "code": data["dev_verification_code"],
        },
    )
    assert ver.status_code == 200
    assert ver.json()["verified"] is True
    assert ver.json()["user"]["is_verified"] is True

    # Forgot password -> verify reset code -> reset password -> login
    fp = await client.post(
        "/api/auth/forgot-password",
        json={"contact_or_username": "+919876543210"},
    )
    assert fp.status_code == 200
    reset_code = fp.json()["dev_reset_code"]
    assert reset_code

    vrc = await client.post(
        "/api/auth/verify-reset-code",
        json={"contact_or_username": "phone_player", "code": reset_code},
    )
    assert vrc.status_code == 200

    rp = await client.post(
        "/api/auth/reset-password",
        json={
            "contact_or_username": "phone_player",
            "code": reset_code,
            "new_password": "NewPassword456!",
            "confirm_password": "NewPassword456!",
        },
    )
    assert rp.status_code == 200

    login_res = await client.post(
        "/api/auth/login",
        json={"email_or_username": "+919876543210", "password": "NewPassword456!"},
    )
    assert login_res.status_code == 200


@pytest.mark.asyncio
async def test_v2_sorting_rating_chronology_and_training(async_db_session):
    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "v2@chesslab.dev",
            "username": "v2tester",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Import two games on the SAME date out of chronological order (later game imported first)
    pgn = """
[Event "Later Game"]
[Date "2026.10.10"]
[UTCTime "18:00:00"]
[White "v2tester"]
[Black "oppB"]
[WhiteElo "1520"]
[BlackElo "1510"]
[TimeControl "180+0"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0

[Event "Earlier Game"]
[Date "2026.10.10"]
[UTCTime "09:00:00"]
[White "oppA"]
[Black "v2tester"]
[WhiteElo "1490"]
[BlackElo "1500"]
[TimeControl "600+0"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1
"""
    imp = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": pgn},
    )
    assert imp.status_code == 201
    assert imp.json()["imported_count"] == 2

    # Test library sorting by time_control asc (180+0 < 600+0)
    sorted_tc = await client.get(
        "/api/games?sort_by=time_control&sort_dir=asc", headers=headers
    )
    assert sorted_tc.status_code == 200
    assert sorted_tc.json()[0]["time_control"] == "180+0"

    # Test analytics rating history is sorted chronologically (09:00 ELO 1500 before 18:00 ELO 1520)
    ana = await client.get("/api/analytics/player", headers=headers)
    assert ana.status_code == 200
    rh = ana.json()["rating_history"]
    assert len(rh) == 2
    assert [p["elo"] for p in rh] == [1500, 1520]
    assert "classification_tally" in ana.json()
    assert "brilliant" in ana.json()["classification_tally"]

    # Test offline coach move explanation
    coach = await client.post(
        "/api/coach/explain-move",
        headers=headers,
        json={
            "fen_before": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "move_uci": "d2d4",
            "classification": "book",
            "ply": 1,
        },
    )
    assert coach.status_code == 200
    assert "Book Move" in coach.json()["headline"]

    # Test repertoire, daily puzzle, general puzzles, patterns, curated GTM, validator
    rep = await client.get("/api/explorer/repertoire", headers=headers)
    assert rep.status_code == 200
    assert len(rep.json()) >= 5

    daily = await client.get("/api/training/daily", headers=headers)
    assert daily.status_code == 200
    assert daily.json()["best_move_uci"]

    gen = await client.get("/api/training/general-puzzles", headers=headers)
    assert gen.status_code == 200
    assert len(gen.json()) >= 15

    first_p = gen.json()[0]
    att = await client.post(
        f"/api/training/general-puzzles/{first_p['puzzle_key']}/attempt",
        headers=headers,
        json={"move_uci": first_p["best_move_uci"]},
    )
    assert att.status_code == 200
    assert att.json()["solved"] is True

    pats = await client.get("/api/training/patterns", headers=headers)
    assert pats.status_code == 200
    assert len(pats.json()) >= 8

    cur = await client.get("/api/training/curated-games", headers=headers)
    assert cur.status_code == 200
    assert len(cur.json()) >= 3

    val = await client.post(
        "/api/explorer/validate-pgn-fen",
        headers=headers,
        json={"kind": "fen", "text": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"},
    )
    assert val.status_code == 200
    assert val.json()["valid"] is True

    # Test full Lichess chess-openings database (100+ families, 3500+ lines)
    fams = await client.get("/api/explorer/families", headers=headers)
    assert fams.status_code == 200
    assert len(fams.json()) >= 100

    sic = await client.get("/api/explorer/families/sicilian-defense", headers=headers)
    assert sic.status_code == 200
    assert len(sic.json()["variations"]) >= 300


def test_offline_coach_tactical_detection():
    res = explain_move_offline(
        fen_before="r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1",
        move_uci="d5c7",
        classification="best",
    )
    assert "fork" in res["tags"]
    assert "check" in res["tags"]
    assert "king" in res["explanation"].lower()

    # Test blunder explanation compares against best move
    blunder = explain_move_offline(
        fen_before="r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
        move_uci="f3e5",
        classification="blunder",
        best_move_uci="f1b5",
    )
    assert "Blunder" in blunder["headline"]
    assert "Bb5" in blunder["explanation"]


@pytest.mark.asyncio
async def test_v3_analytics_exclusion_player_filter_and_estimated_rating(async_db_session):
    from app.services.review_engine import estimate_game_rating

    strong = estimate_game_rating(accuracy=94.0, acpl=12.0, move_count=30, opponent_elo=1800, result_for_side="win")
    weak = estimate_game_rating(accuracy=55.0, acpl=95.0, move_count=30, opponent_elo=1200, result_for_side="loss")
    assert strong > weak + 400

    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "v3@chesslab.dev",
            "username": "v3player",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Import 1 user game and 1 engine_vs_engine game
    await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={
            "pgn": '[Event "Rated"]\n[White "v3player"]\n[Black "humanOpp"]\n[WhiteElo "1620"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
            "source": "pgn_paste",
        },
    )
    eve = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={
            "pgn": '[Event "EvE"]\n[White "Stockfish A"]\n[Black "Stockfish B"]\n[WhiteElo "3100"]\n[Result "1/2-1/2"]\n\n1. d4 d5 1/2-1/2',
            "source": "engine_vs_engine",
        },
    )
    assert eve.status_code == 201

    ana = await client.get("/api/analytics/player", headers=headers)
    assert ana.status_code == 200
    body = ana.json()
    # Engine vs Engine game must be excluded automatically
    assert body["totals"]["games"] == 1
    assert body["engine_vs_engine_excluded"] == 1
    assert [p["elo"] for p in body["rating_history"]] == [1620]

    # Exclude the human game via analytics toggle
    gid = body["analytics_games"][0]["id"]
    toggle = await client.patch(
        f"/api/games/{gid}",
        headers=headers,
        json={"include_in_analytics": False},
    )
    assert toggle.status_code == 200
    assert toggle.json()["include_in_analytics"] is False

    ana_after = await client.get("/api/analytics/player", headers=headers)
    assert ana_after.json()["totals"]["games"] == 0
    assert ana_after.json()["excluded_count"] == 1

    # Re-include via bulk endpoint
    bulk = await client.post(
        "/api/games/analytics-bulk",
        headers=headers,
        json={"game_ids": [gid], "include_in_analytics": True},
    )
    assert bulk.status_code == 200
    assert bulk.json()["updated"] == 1

    by_player = await client.get("/api/analytics/player?player=humanOpp", headers=headers)
    assert by_player.status_code == 200
    assert by_player.json()["totals"]["games"] == 1
