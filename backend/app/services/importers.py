"""External Game Importers for Chess.com Published Data API and Lichess API."""
import json
from typing import Any, Dict, List, Optional
import httpx

from app.core.config import get_settings


class ImporterError(Exception):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


async def fetch_chesscom_games(
    username: str,
    max_games: int = 40,
    year: Optional[int] = None,
    month: Optional[int] = None,
    months_back: Optional[int] = None,
) -> List[Dict[str, Any]]:
    settings = get_settings()
    clean_user = username.strip().lower()
    if not clean_user:
        raise ImporterError("Chess.com username is required", status_code=400)

    cap = max(1, min(5000, max_games))
    headers = {"User-Agent": settings.chesscom_user_agent, "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=30.0, headers=headers, follow_redirects=True) as client:
        if year and month:
            archive_urls = [
                f"{settings.chesscom_base_url}/player/{clean_user}/games/{year}/{month:02d}"
            ]
        else:
            archives_url = f"{settings.chesscom_base_url}/player/{clean_user}/games/archives"
            resp = await client.get(archives_url)
            if resp.status_code == 404:
                raise ImporterError(f"Chess.com user '{username}' not found", status_code=404)
            if resp.status_code == 429:
                raise ImporterError("Chess.com API rate limit reached; try again shortly", status_code=429)
            if resp.status_code != 200:
                raise ImporterError(f"Chess.com API returned status {resp.status_code}")
            archive_urls = list(reversed(resp.json().get("archives", [])))
            if months_back and months_back > 0:
                archive_urls = archive_urls[:months_back]

        collected: List[Dict[str, Any]] = []
        for url in archive_urls:
            if len(collected) >= cap:
                break
            r = await client.get(url)
            if r.status_code != 200:
                continue
            games = r.json().get("games", [])
            for g in reversed(games):
                pgn = g.get("pgn")
                if not pgn:
                    continue
                collected.append({
                    "pgn": pgn,
                    "external_id": g.get("url"),
                    "time_class": g.get("time_class", "unknown"),
                    "source": "chesscom",
                })
                if len(collected) >= cap:
                    break
        return collected


async def fetch_lichess_games(
    username: str,
    max_games: int = 40,
    perf_type: Optional[str] = None,
    rated: Optional[bool] = None,
    color: Optional[str] = None,
) -> List[Dict[str, Any]]:
    settings = get_settings()
    clean_user = username.strip()
    if not clean_user:
        raise ImporterError("Lichess username is required", status_code=400)

    cap = max(1, min(5000, max_games))
    params: Dict[str, Any] = {
        "max": cap,
        "pgnInJson": "true",
        "clocks": "true",
        "opening": "true",
    }
    if perf_type:
        params["perfType"] = perf_type
    if rated is not None:
        params["rated"] = "true" if rated else "false"
    if color in ("white", "black"):
        params["color"] = color

    headers = {"Accept": "application/x-ndjson"}
    url = f"{settings.lichess_base_url}/api/games/user/{clean_user}"

    async with httpx.AsyncClient(timeout=120.0, headers=headers, follow_redirects=True) as client:
        collected: List[Dict[str, Any]] = []
        async with client.stream("GET", url, params=params) as resp:
            if resp.status_code == 404:
                raise ImporterError(f"Lichess user '{username}' not found", status_code=404)
            if resp.status_code == 429:
                raise ImporterError("Lichess API rate limit reached; try again shortly", status_code=429)
            if resp.status_code != 200:
                raise ImporterError(f"Lichess API returned status {resp.status_code}")

            async for line in resp.aiter_lines():
                line = line.strip()
                if not line:
                    continue
                try:
                    item = json.loads(line)
                except json.JSONDecodeError:
                    continue
                pgn = item.get("pgn")
                if not pgn:
                    continue
                game_id = item.get("id")
                collected.append({
                    "pgn": pgn,
                    "external_id": f"https://lichess.org/{game_id}" if game_id else None,
                    "time_class": item.get("speed", "unknown"),
                    "source": "lichess",
                })
                if len(collected) >= cap:
                    break
        return collected
