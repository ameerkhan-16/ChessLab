from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.coach import CoachConversation
from app.models.user import User
from app.schemas.schemas import CoachAskRequest, OfflineMoveExplainRequest, PositionFactsRequest
from app.services.chess_parser import extract_position_facts
from app.services.gemini_coach import ask_gemini_coach, is_gemini_configured
from app.services.offline_coach import explain_move_offline

router = APIRouter(prefix="/api/coach", tags=["coach"])


@router.get("/status")
async def coach_status():
    settings = get_settings()
    configured = is_gemini_configured()
    return {
        "gemini_configured": configured,
        "model": settings.gemini_model,
        "setup_hint": (
            None
            if configured
            else "Set GEMINI_API_KEY in backend/.env and restart the backend server to enable Gemini AI coaching."
        ),
    }


@router.post("/facts")
async def position_facts(
    payload: PositionFactsRequest,
    current_user: User = Depends(get_current_user),
):
    try:
        facts = extract_position_facts(payload.fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")
    return facts


@router.post("/explain-move")
async def explain_move(
    payload: OfflineMoveExplainRequest,
    current_user: User = Depends(get_current_user),
):
    try:
        return explain_move_offline(
            fen_before=payload.fen_before,
            move_uci=payload.move_uci,
            move_san=payload.move_san,
            classification=payload.classification,
            best_move_uci=payload.best_move_uci,
            best_move_san=payload.best_move_san,
            eval_before_cp=payload.eval_before_cp,
            eval_after_cp=payload.eval_after_cp,
            ply=payload.ply,
            move_history_san=payload.move_history_san,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")


@router.post("/ask")
async def ask_coach(
    payload: CoachAskRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        extract_position_facts(payload.fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")

    conv = None
    history = []
    if payload.conversation_id:
        conv = (
            await db.execute(
                select(CoachConversation).where(
                    CoachConversation.id == payload.conversation_id,
                    CoachConversation.user_id == current_user.id,
                )
            )
        ).scalar_one_or_none()
        if conv:
            history = list(conv.messages_json or [])

    try:
        result = await ask_gemini_coach(
            fen=payload.fen,
            user_message=payload.question,
            skill_level=payload.skill_level,
            stockfish_data=payload.stockfish_data,
            selected_move=payload.selected_move,
            move_history_san=payload.move_history_san,
            conversation_history=history,
        )
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Gemini API error: {exc}")

    now_iso = datetime.now(timezone.utc).isoformat()
    new_messages = history + [
        {"role": "user", "content": payload.question, "created_at": now_iso},
        {
            "role": "assistant",
            "content": result["reply"],
            "verified_facts": result["verified_facts"],
            "created_at": now_iso,
        },
    ]

    if conv is None:
        conv = CoachConversation(
            user_id=current_user.id,
            game_id=payload.game_id,
            fen=payload.fen,
            skill_level=payload.skill_level,
            messages_json=new_messages,
        )
        db.add(conv)
    else:
        conv.fen = payload.fen
        conv.skill_level = payload.skill_level
        conv.messages_json = new_messages

    await db.commit()
    await db.refresh(conv)

    return {
        "conversation_id": conv.id,
        "reply": result["reply"],
        "model": result["model"],
        "skill_level": result["skill_level"],
        "verified_facts": result["verified_facts"],
    }


@router.get("/conversations")
async def list_conversations(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(CoachConversation)
            .where(CoachConversation.user_id == current_user.id)
            .order_by(CoachConversation.updated_at.desc())
            .limit(30)
        )
    ).scalars().all()
    return [
        {
            "id": c.id,
            "game_id": c.game_id,
            "fen": c.fen,
            "skill_level": c.skill_level,
            "message_count": len(c.messages_json or []),
            "messages": c.messages_json,
            "updated_at": c.updated_at,
        }
        for c in rows
    ]
