import pytest


def _make_pgn(white: str, black: str, result: str) -> str:
    return (
        f'[Event "Test"]\n[White "{white}"]\n[Black "{black}"]\n'
        f'[Result "{result}"]\n\n1. e4 e5 {result}'
    )


def _make_morphy_pgn() -> str:
    return (
        '[Event "Paris 1858"]\n[White "Morphy"]\n[Black "Duke Karl"]\n'
        '[BlackElo "0"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Nf6 1-0'
    )


@pytest.mark.asyncio
async def test_auto_mode_filters_to_main_player(async_db_session):
    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "test@chesslab.dev",
            "username": "Ameer",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Import 22 games with Ameer (20 wins, 1 draw, 1 loss) plus 1 Morphy game
    # Ameer plays White in all of these games
    for i in range(20):
        pgn = _make_pgn("Ameer", f"Opp{i}", "1-0")
        res = await client.post(
            "/api/games/import/pgn-paste",
            headers=headers,
            json={"pgn": pgn, "source": "pgn_paste"},
        )
        assert res.status_code == 201, res.text

    # 1 draw
    pgn = _make_pgn("Ameer", "DrawOpp", "1/2-1/2")
    res = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": pgn, "source": "pgn_paste"},
    )
    assert res.status_code == 201, res.text

    # 1 loss (Ameer as White loses)
    pgn = _make_pgn("Ameer", "LossOpp", "0-1")
    res = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": pgn, "source": "pgn_paste"},
    )
    assert res.status_code == 201, res.text

    # Morphy game (Ameer not in it)
    pgn = _make_morphy_pgn()
    res = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": pgn, "source": "pgn_paste"},
    )
    assert res.status_code == 201, res.text

    # Auto mode (no player filter)
    ana = await client.get("/api/analytics/player", headers=headers)
    assert ana.status_code == 200
    body = ana.json()
    assert body["totals"]["games"] == 22
    assert body["totals"]["wins"] == 20
    assert body["totals"]["draws"] == 1
    assert body["totals"]["losses"] == 1
    # The Morphy game must not appear in opening_performance
    opening_names = [o["opening_name"] for o in body["opening_performance"]]
    assert "Philidor Defense" not in opening_names

    # Choosing Ameer by hand must give the same result
    ana2 = await client.get(
        "/api/analytics/player", headers=headers, params={"player": "Ameer"}
    )
    assert ana2.status_code == 200
    body2 = ana2.json()
    assert body2["totals"]["games"] == 22
    assert body2["totals"]["wins"] == 20
    assert body2["totals"]["draws"] == 1
    assert body2["totals"]["losses"] == 1
    opening_names2 = [o["opening_name"] for o in body2["opening_performance"]]
    assert "Philidor Defense" not in opening_names2


@pytest.mark.asyncio
async def test_auto_mode_falls_back_to_most_frequent_player(async_db_session):
    client, _, _ = async_db_session
    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "test2@chesslab.dev",
            "username": "someoneElse",
            "password": "Password123!",
            "confirm_password": "Password123!",
        },
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Games: Bob plays 2, Alice plays 1 (plus an unrelated game)
    for i in range(2):
        pgn = _make_pgn("Bob", f"Opp{i}", "1-0")
        res = await client.post(
            "/api/games/import/pgn-paste",
            headers=headers,
            json={"pgn": pgn, "source": "pgn_paste"},
        )
        assert res.status_code == 201, res.text
    pgn = _make_pgn("Alice", "OppX", "1/2-1/2")
    res = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": pgn, "source": "pgn_paste"},
    )
    assert res.status_code == 201, res.text
    pgn = _make_pgn("Stranger", "OppY", "1-0")
    res = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": pgn, "source": "pgn_paste"},
    )
    assert res.status_code == 201, res.text

    # Auto mode: profile name "someoneElse" does not match any player,
    # so the most frequent player (Bob) should be detected.
    ana = await client.get("/api/analytics/player", headers=headers)
    assert ana.status_code == 200
    body = ana.json()
    # Bob has 2 games, Alice 1, Stranger 1; auto should count only Bob's 2 games
    assert body["totals"]["games"] == 2
    assert body["primary_account"] == "bob"
