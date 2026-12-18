import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable

from app.core.database import Base
from app.services.gemini_coach import ask_gemini_coach


SAMPLE_GAME_1 = """
[Event "Saturday Rapid"]
[Site "ChessLab"]
[Date "2026.02.01"]
[White "magnus_fan"]
[Black "rival_one"]
[Result "1-0"]
[WhiteElo "1800"]
[BlackElo "1750"]
[TimeControl "600+5"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 1-0
"""

SAMPLE_GAME_2 = """
[Event "Sunday Rapid"]
[Site "ChessLab"]
[Date "2026.02.02"]
[White "rival_two"]
[Black "magnus_fan"]
[Result "0-1"]
[WhiteElo "1790"]
[BlackElo "1815"]
[TimeControl "600+5"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 e6 6. Be2 Be7 0-1
"""


@pytest.mark.asyncio
async def test_full_api_workflow(async_db_session, monkeypatch):
    client, _, _ = async_db_session

    # 1. Health check
    res = await client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

    # 2. Auth: Register, unauthorized check, login, preferences
    unauth = await client.get("/api/games")
    assert unauth.status_code == 401

    reg = await client.post(
        "/api/auth/register",
        json={
            "email": "player@chesslab.dev",
            "username": "magnus_fan",
            "password": "StrongPassword123!",
        },
    )
    assert reg.status_code == 201
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    login = await client.post(
        "/api/auth/login",
        json={"email_or_username": "magnus_fan", "password": "StrongPassword123!"},
    )
    assert login.status_code == 200

    pref = await client.patch(
        "/api/auth/preferences",
        headers=headers,
        json={"chesscom_username": "magnus_fan", "preferences": {"theme": "dark"}},
    )
    assert pref.status_code == 200
    assert pref.json()["chesscom_username"] == "magnus_fan"

    # 3. Collections CRUD
    cols = await client.get("/api/collections", headers=headers)
    assert cols.status_code == 200
    assert len(cols.json()) >= 1

    new_col = await client.post(
        "/api/collections",
        headers=headers,
        json={"name": "Sicilian Repertoire", "color": "#38bdf8"},
    )
    assert new_col.status_code == 201
    col_id = new_col.json()["id"]

    # 4. PGN paste import + duplicate detection
    imp1 = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": SAMPLE_GAME_1 + "\n\n" + SAMPLE_GAME_2, "collection_id": col_id},
    )
    assert imp1.status_code == 201
    assert imp1.json()["imported_count"] == 2
    game1_id = imp1.json()["games"][0]["id"]
    game2_id = imp1.json()["games"][1]["id"]

    dup = await client.post(
        "/api/games/import/pgn-paste",
        headers=headers,
        json={"pgn": SAMPLE_GAME_1, "collection_id": col_id, "skip_duplicates": True},
    )
    assert dup.status_code == 201
    assert dup.json()["imported_count"] == 0
    assert dup.json()["duplicates_skipped"] == 1

    # 5. PGN file upload & FEN import
    upload_res = await client.post(
        "/api/games/import/pgn-upload",
        headers=headers,
        files={"file": ("test.pgn", b'[Event "Upload"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 *\n', "text/plain")},
    )
    assert upload_res.status_code == 201
    assert upload_res.json()["imported_count"] == 1

    fen_res = await client.post(
        "/api/games/import/fen",
        headers=headers,
        json={
            "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
            "moves_san": ["c5", "Nf3"],
            "source": "manual",
        },
    )
    assert fen_res.status_code == 201

    # 6. Mocked Chess.com and Lichess importers
    async def mock_chesscom(**kwargs):
        return [{"pgn": '[Event "CC"]\n[White "cc_user"]\n[Black "opp"]\n[Date "2026.03.01"]\n[Result "1-0"]\n\n1. d4 d5 2. c4 1-0\n', "external_id": "https://chess.com/game/1", "time_class": "blitz", "source": "chesscom"}]

    async def mock_lichess(**kwargs):
        return [{"pgn": '[Event "LC"]\n[White "lc_user"]\n[Black "opp2"]\n[Date "2026.03.02"]\n[Result "0-1"]\n\n1. c4 e5 2. Nc3 0-1\n', "external_id": "https://lichess.org/abc12345", "time_class": "rapid", "source": "lichess"}]

    monkeypatch.setattr("app.api.routes.games.fetch_chesscom_games", mock_chesscom)
    monkeypatch.setattr("app.api.routes.games.fetch_lichess_games", mock_lichess)

    cc_res = await client.post("/api/games/import/chesscom", headers=headers, json={"username": "cc_user"})
    assert cc_res.status_code == 201
    assert cc_res.json()["imported_count"] == 1

    lc_res = await client.post("/api/games/import/lichess", headers=headers, json={"username": "lc_user"})
    assert lc_res.status_code == 201
    assert lc_res.json()["imported_count"] == 1

    # 7. Submit Game Review & Generate Puzzles
    game1 = (await client.get(f"/api/games/{game1_id}", headers=headers)).json()
    evals = []
    for ply in range(game1["ply_count"] + 1):
        # Introduce a clear mistake on ply 11 (Black's 6...e5 -> say eval jumps from 30 to 260)
        cp = 30 if ply < 12 else 270
        best = "e7e6" if ply == 11 else "e2e4"
        evals.append({"ply": ply, "eval_cp": cp, "best_move_uci": best, "pv_uci": [best]})

    rev_res = await client.post(
        f"/api/reviews/{game1_id}",
        headers=headers,
        json={"engine_name": "Stockfish 17 WASM", "depth": 14, "evaluations": evals, "generate_puzzles": True},
    )
    assert rev_res.status_code == 201
    assert rev_res.json()["review"]["summary"]["white_accuracy"] > 0

    # Export report
    rep_res = await client.get(f"/api/reviews/{game1_id}/report", headers=headers)
    assert rep_res.status_code == 200
    assert "ChessLab Analysis Report" in rep_res.text

    # 8. Variations CRUD & PGN export
    var_res = await client.post(
        f"/api/variations/{game1_id}",
        headers=headers,
        json={
            "name": "Bg5 Sideline",
            "tree_json": {
                "id": "root",
                "ply": 0,
                "children": [{"id": "n1", "ply": 1, "san": "e4", "comment": "Standard", "children": []}],
            },
        },
    )
    assert var_res.status_code == 201
    var_id = var_res.json()["id"]
    var_pgn = await client.get(f"/api/variations/{game1_id}/{var_id}/export/pgn", headers=headers)
    assert var_pgn.status_code == 200
    assert "1. e4" in var_pgn.text

    # 9. Public/Private sharing
    share_upd = await client.patch(
        f"/api/games/{game1_id}",
        headers=headers,
        json={"is_public": True, "tags": ["sicilian", "reviewed"]},
    )
    assert share_upd.status_code == 200
    slug = share_upd.json()["share_slug"]
    assert slug

    shared_view = await client.get(f"/api/games/shared/{slug}")
    assert shared_view.status_code == 200
    assert shared_view.json()["review"] is not None

    # 10. Opening Explorer, Recurring Position, Compare, Similarity, Analytics
    exp_res = await client.get("/api/explorer/opening", headers=headers)
    assert exp_res.status_code == 200
    assert exp_res.json()["total_games"] >= 4

    rec_res = await client.get(
        "/api/explorer/positions/search",
        headers=headers,
        params={"fen": "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"},
    )
    assert rec_res.status_code == 200
    assert rec_res.json()["total_matches"] >= 2

    cmp_res = await client.post(
        "/api/explorer/positions/compare",
        headers=headers,
        json={
            "fen_a": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "fen_b": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        },
    )
    assert cmp_res.status_code == 200

    sim_res = await client.get(f"/api/explorer/games/{game1_id}/similar", headers=headers)
    assert sim_res.status_code == 200
    assert any(item["id"] == game2_id for item in sim_res.json())

    ana_res = await client.get("/api/analytics/player", headers=headers)
    assert ana_res.status_code == 200
    assert ana_res.json()["totals"]["games"] >= 2

    # 11. Training puzzles + SM-2 + Guess-the-move
    puzzles_res = await client.get("/api/training/puzzles", headers=headers)
    assert puzzles_res.status_code == 200
    if puzzles_res.json():
        pid = puzzles_res.json()[0]["id"]
        best_uci = puzzles_res.json()[0]["best_move_uci"]
        att = await client.post(
            f"/api/training/puzzles/{pid}/attempt",
            headers=headers,
            json={"move_uci": best_uci, "time_spent_ms": 5000},
        )
        assert att.status_code == 200
        assert att.json()["solved"] is True

    gtm = await client.get(f"/api/training/guess-the-move/{game1_id}", headers=headers)
    assert gtm.status_code == 200
    assert len(gtm.json()["prompts"]) > 0

    # 12. Coach facts & status
    status_res = await client.get("/api/coach/status")
    assert status_res.status_code == 200
    facts_res = await client.post(
        "/api/coach/facts",
        headers=headers,
        json={"fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"},
    )
    assert facts_res.status_code == 200
    assert facts_res.json()["turn"] == "black"


@pytest.mark.asyncio
async def test_gemini_coach_grounding_with_mock():
    class FakeResponse:
        text = (
            "**Verified Engine & Board Facts**\n"
            "- Stockfish evaluates 1...c5 as near equal.\n"
            "**Coach Interpretation & Plans**\n"
            "Black challenges d4 with c5. You can also consider e5 or e6."
        )

    class FakeModels:
        def generate_content(self, **kwargs):
            assert "verified_board_facts" in kwargs["contents"]
            assert "verified_stockfish_analysis" in kwargs["contents"]
            return FakeResponse()

    class FakeClient:
        models = FakeModels()

    result = await ask_gemini_coach(
        fen="rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        user_message="What should Black play here?",
        skill_level="intermediate",
        stockfish_data={
            "depth": 16,
            "eval_cp": 25,
            "best_move_uci": "c7c5",
            "multipv": [{"eval_cp": 25, "pv_uci": ["c7c5", "g1f3"]}],
        },
        client_override=FakeClient(),
    )
    assert "Verified Engine & Board Facts" in result["reply"]
    verified_sans = [m["san"] for m in result["verified_facts"]["mentioned_moves_verified"]]
    assert "c5" in verified_sans
    assert "e5" in verified_sans


def test_postgresql_ddl_compilation():
    dialect = postgresql.dialect()
    for table in Base.metadata.sorted_tables:
        ddl = str(CreateTable(table).compile(dialect=dialect))
        assert "CREATE TABLE" in ddl
        if "jsonb" in ddl.lower() or table.name in ("users", "games", "game_reviews"):
            assert len(ddl) > 20
