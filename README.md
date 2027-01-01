# ChessLab
https://chess-lab-snowy.vercel.app/#/analysis

A full-stack personal chess analysis, playing, game review, opening exploration, analytics, and AI coaching platform.

## Features Implemented
- **Game Importing & Management**: Single/multi-game PGN upload & paste, FEN import, interactive drag-and-drop Manual Position Setup, Chess.com Published Data API import, Lichess API import, collections & nested folders, search & multi-filter library, SHA-256 duplicate detection, metadata/tags, PGN export, and public/private shareable analysis links (`?share=<slug>`).
- **Stockfish 19 WASM Engine**: Web Worker UCI integration (`stockfish-19-lite-single` by default, optional multithreaded `stockfish-19-lite` when `crossOriginIsolated` is active), configurable depth/thinking time/MultiPV (1–5), evaluation bar, Play vs Stockfish (Skill 0–20 + Hints), and Engine vs Engine mode.
- **Chess.com-Style Game Review**: Move-by-move classification (`Brilliant`, `Great`, `Best`, `Excellent`, `Good`, `Book`, `Inaccuracy`, `Mistake`, `Blunder`, `Missed Win`, `Missed Opportunity`) using a documented logistic win-probability & sacrifice-detection algorithm, accuracy %, ACPL, clickable evaluation graph, opening/middlegame/endgame phase breakdown, critical moments, strongest/weakest moves, and Markdown/JSON analysis report export.
- **Grounded Gemini AI Chess Coach**: Secure backend integration using `google-genai`. Every prompt is grounded with `python-chess` computed board facts (material, king safety, hanging pieces, pins, forks, pawn structure, outposts, legal moves) and live Stockfish MultiPV lines. Supports Beginner, Intermediate, and Advanced explanations and verifies mentioned moves against legal moves.
- **Variation Explorer**: Branching variation trees, engine line insertion, move annotations & NAGs, variation comparison, persistent save/load, PGN export with variations, and preservation of the original game.
- **Opening Explorer & Player Analytics**: ECO code & opening recognition, personal move continuations & W/D/L statistics, rating history, accuracy & ACPL trends, blunder tally, White vs Black splits, time-control performance, automated weakness detection, and historical comparisons.
- **Personal Training & Tools**: Spaced-repetition (SM-2) puzzles auto-generated from personal mistakes & missed wins, Guess-the-Move drills, practice vs Stockfish, AI puzzle explanations, side-by-side Position Comparison, Recurring Position Search, and Game Similarity matching.

## Architecture
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, `react-chessboard`, `chess.js`, Zustand, Recharts
- **Backend**: Python 3.11+, FastAPI, SQLAlchemy 2.0 async, Alembic, `python-chess` (`chess`), `google-genai`, `httpx`, PyJWT + `bcrypt`
- **Database**: PostgreSQL 16 (`asyncpg`, JSONB) with SQLite async (`aiosqlite`) fallback for zero-dependency local dev
- **Engine**: Stockfish 19 WASM via Web Workers (GPLv3 — see `THIRD_PARTY_LICENSES.md`)

## Local Setup

### 1. Environment Configuration
Copy `.env.example` to `backend/.env` and configure your values:
```bash
cp .env.example backend/.env
```
Set `GEMINI_API_KEY` in `backend/.env` to enable the Gemini AI Coach. Never place API keys in `frontend/`.

### 2. Backend Setup & Database Migrations
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt

# Run Alembic migrations (uses DATABASE_URL from backend/.env)
alembic upgrade head

# Start API server
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.

## Deployment (Docker Compose + PostgreSQL 16)
```bash
cp .env.example .env
# Edit .env with strong SECRET_KEY, POSTGRES_PASSWORD, and GEMINI_API_KEY
docker compose up --build -d
```
- Frontend (Nginx with COOP/COEP headers for multithreaded Stockfish WASM): `http://localhost:8080`
- Backend API: `http://localhost:8000`
- PostgreSQL 16: port `5432`

## Running Tests
### Backend
```bash
cd backend
python -m pytest -v
```
### Frontend
```bash
cd frontend
npm run build
npm test
```

## Known Limitations
- **Local PostgreSQL Service**: PostgreSQL/Docker were not installed in the verification environment, so live server and API integration tests ran against `sqlite+aiosqlite` while PostgreSQL DDL compilation and `0001_initial` Alembic schema compatibility were verified separately.
- **Gemini AI Coach**: Requires a valid `GEMINI_API_KEY` in `backend/.env`. When unset, the UI displays clear setup instructions and `/api/coach/status` reports `gemini_configured: false`.
- **Multithreaded Stockfish WASM**: Browsers require `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (`SharedArrayBuffer`). Standard local Vite dev uses single-threaded `stockfish-19-lite-single.js` by default; the Docker Nginx config enables COOP/COEP headers automatically.
- **External Imports**: Chess.com and Lichess importers rely on public user game archives; private games or rate-limited requests return descriptive status errors.

## Disclaimer & Privacy
- **Independent Open-Source Project**: ChessLab is a personal and educational open-source project provided "as-is" without warranty. It is **not affiliated with, endorsed by, or sponsored by Chess.com or Lichess**.
- **Engine License**: ChessLab bundles Stockfish / Fairy-Stockfish WASM under the **GNU General Public License v3 (GPLv3)** (see `THIRD_PARTY_LICENSES.md`).
- **Local-Only Privacy**: All games, reviews, puzzle progress, and settings are stored locally on your device (`localStorage`, `IndexedDB`, or Android app storage). No user data is collected or stored on any developer server. If you optionally enter a Gemini API key in Settings, coaching prompts are sent directly from your browser/device to Google's Gemini API.
