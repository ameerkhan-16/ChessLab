"""Gemini AI Chess Coach Service.

Integrates Google's Gemini via the official `google-genai` SDK on the secure backend.
Every prompt is strictly grounded with authoritative `python-chess` board facts
and real Stockfish UCI analysis so the AI never fabricates evaluations or illegal moves.
"""
import json
import re
from typing import Any, Dict, List, Optional

import chess
from google import genai
from google.genai import types

from app.core.config import get_settings
from app.services.chess_parser import extract_position_facts, validate_move_list


SKILL_INSTRUCTIONS = {
    "beginner": (
        "Explain concepts in clear, encouraging plain language. Define tactical terms briefly "
        "(e.g., pin, fork, hanging piece), focus on 1-2 immediate threats, material safety, "
        "king safety, and simple piece development goals."
    ),
    "intermediate": (
        "Provide structured club-level coaching (~1200-1800 Elo). Discuss imbalances, pawn breaks, "
        "piece activity, tactical motifs, candidate moves, and concrete 2-4 ply variations "
        "grounded strictly in the provided Stockfish lines."
    ),
    "advanced": (
        "Provide master-level analytical depth. Evaluate subtle positional nuances, prophylaxis, "
        "pawn-structure long-term plans, weak-square complexes, exact move-order subtleties, "
        "and compare the top MultiPV candidate moves precisely."
    ),
}


def _uci_pv_to_san(fen: str, pv_uci: List[str], limit: int = 8) -> List[str]:
    board = chess.Board(fen)
    sans: List[str] = []
    for uci in pv_uci[:limit]:
        try:
            move = chess.Move.from_uci(uci)
            if move in board.legal_moves:
                sans.append(board.san(move))
                board.push(move)
            else:
                break
        except Exception:
            break
    return sans


def format_stockfish_context(fen: str, stockfish_data: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not stockfish_data:
        return {
            "available": False,
            "note": "No Stockfish evaluation supplied for this position; do not state numerical engine scores.",
        }

    lines = []
    for idx, line in enumerate(stockfish_data.get("multipv") or [], start=1):
        pv_uci = line.get("pv_uci") or []
        pv_san = _uci_pv_to_san(fen, pv_uci, limit=8)
        lines.append({
            "rank": idx,
            "eval_cp": line.get("eval_cp"),
            "mate": line.get("mate"),
            "pv_uci": pv_uci[:8],
            "pv_san": pv_san,
        })

    best_uci = stockfish_data.get("best_move_uci")
    best_san = None
    if best_uci:
        converted = _uci_pv_to_san(fen, [best_uci], limit=1)
        best_san = converted[0] if converted else None

    return {
        "available": True,
        "depth": stockfish_data.get("depth"),
        "eval_cp_white_perspective": stockfish_data.get("eval_cp"),
        "mate_white_perspective": stockfish_data.get("mate"),
        "best_move_uci": best_uci,
        "best_move_san": best_san,
        "multipv_lines": lines,
    }


def is_gemini_configured() -> bool:
    settings = get_settings()
    return bool(settings.gemini_api_key and settings.gemini_api_key.strip())


def _extract_san_tokens(text: str) -> List[str]:
    # Extract plausible SAN chess move tokens from text for verification against legal moves
    pattern = r"\b(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\b"
    return list(dict.fromkeys(re.findall(pattern, text)))


async def ask_gemini_coach(
    fen: str,
    user_message: str,
    skill_level: str = "intermediate",
    stockfish_data: Optional[Dict[str, Any]] = None,
    selected_move: Optional[Dict[str, Any]] = None,
    move_history_san: Optional[List[str]] = None,
    conversation_history: Optional[List[Dict[str, str]]] = None,
    client_override: Any = None,
) -> Dict[str, Any]:
    """Generate a grounded Gemini chess coaching response."""
    settings = get_settings()
    if client_override is None and not is_gemini_configured():
        raise ValueError(
            "GEMINI_API_KEY is not configured on the backend. Add GEMINI_API_KEY to your backend .env file."
        )

    facts = extract_position_facts(fen)
    engine_ctx = format_stockfish_context(fen, stockfish_data)
    level = skill_level if skill_level in SKILL_INSTRUCTIONS else "intermediate"

    system_prompt = (
        "You are ChessLab AI Coach, a rigorous, truthful chess grandmaster and teacher.\n"
        f"Coaching level: {level.upper()}. {SKILL_INSTRUCTIONS[level]}\n\n"
        "STRICT GROUNDING RULES:\n"
        "1. NEVER fabricate Stockfish centipawn scores, mate counts, legal moves, or tactical claims.\n"
        "2. Use ONLY the verified python-chess board facts and Stockfish analysis provided in the JSON context.\n"
        "3. Every move you suggest as legal MUST come from `legal_moves_san_sample` or `multipv_lines`.\n"
        "4. Explicitly structure your response with two clearly labeled sections:\n"
        "   - **Verified Engine & Board Facts**: Cite exact Stockfish eval/best moves and verified board facts.\n"
        "   - **Coach Interpretation & Plans**: Explain who is better and why (material balance, piece activity, "
        "king safety, tactical threats, hanging pieces, pins/forks, weak squares, pawn structure, strategic plans, "
        "candidate moves, what the opponent threatens, why the selected move is good/bad, and how the position may develop).\n"
        "5. If Stockfish data is unavailable, state that no engine score is attached rather than inventing one."
    )

    context_payload = {
        "verified_board_facts": {
            k: v for k, v in facts.items() if k != "legal_moves_uci_all"
        },
        "verified_stockfish_analysis": engine_ctx,
        "selected_move": selected_move,
        "recent_game_history_san": (move_history_san or [])[-24:],
    }

    history_text = ""
    if conversation_history:
        turns = conversation_history[-6:]
        history_text = "\n".join(
            f"{t.get('role', 'user').upper()}: {t.get('content', '')}" for t in turns
        )

    full_prompt = (
        f"GROUNDED POSITION CONTEXT (JSON):\n{json.dumps(context_payload, indent=2)}\n\n"
        + (f"RECENT CONVERSATION:\n{history_text}\n\n" if history_text else "")
        + f"USER QUESTION:\n{user_message}"
    )

    client = client_override or genai.Client(api_key=settings.gemini_api_key)
    response = client.models.generate_content(
        model=settings.gemini_model,
        contents=full_prompt,
        config=types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=0.35,
            max_output_tokens=1200,
        ),
    )

    reply_text = (getattr(response, "text", None) or "").strip()
    if not reply_text:
        reply_text = "Gemini returned an empty response. Please try rephrasing your question."

    mentioned_tokens = _extract_san_tokens(reply_text)
    move_check = validate_move_list(fen, mentioned_tokens)

    return {
        "reply": reply_text,
        "model": settings.gemini_model,
        "skill_level": level,
        "verified_facts": {
            "turn": facts["turn"],
            "material_balance_cp": facts["material"]["balance_cp_white_perspective"],
            "hanging_pieces": facts["hanging_pieces"],
            "pinned_pieces": facts["pinned_pieces"],
            "tactical_forks": facts["tactical_forks_for_side_to_move"],
            "king_safety": facts["king_safety"],
            "pawn_structure": facts["pawn_structure"],
            "stockfish": engine_ctx,
            "mentioned_moves_verified": move_check["valid"],
            "mentioned_moves_unverified_or_future": move_check["invalid"],
        },
    }
