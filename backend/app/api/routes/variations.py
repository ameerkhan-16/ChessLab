from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.game import Game
from app.models.user import User
from app.models.variation import GameVariation
from app.schemas.schemas import VariationUpsert

router = APIRouter(prefix="/api/variations", tags=["variations"])


def _render_tree_pgn_lines(node: dict, is_root: bool = True) -> str:
    parts = []
    if not is_root and node.get("san"):
        ply = node.get("ply", 1)
        move_no = (ply + 1) // 2
        if ply % 2 == 1:
            parts.append(f"{move_no}. {node['san']}")
        else:
            parts.append(f"{move_no}... {node['san']}")
        if node.get("comment"):
            parts.append(f"{{{node['comment']}}}")

    children = node.get("children") or []
    if children:
        main = children[0]
        parts.append(_render_tree_pgn_lines(main, is_root=False))
        for alt in children[1:]:
            alt_text = _render_tree_pgn_lines(alt, is_root=False)
            if alt_text:
                parts.append(f"({alt_text})")
    return " ".join(p for p in parts if p)


@router.get("/{game_id}")
async def list_variations(
    game_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    rows = (
        await db.execute(
            select(GameVariation)
            .where(GameVariation.game_id == game_id, GameVariation.user_id == current_user.id)
            .order_by(GameVariation.updated_at.desc())
        )
    ).scalars().all()

    return [
        {
            "id": v.id,
            "game_id": v.game_id,
            "name": v.name,
            "tree_json": v.tree_json,
            "notes": v.notes,
            "created_at": v.created_at,
            "updated_at": v.updated_at,
        }
        for v in rows
    ]


@router.post("/{game_id}", status_code=status.HTTP_201_CREATED)
async def save_variation(
    game_id: str,
    payload: VariationUpsert,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    variation = GameVariation(
        game_id=game.id,
        user_id=current_user.id,
        name=payload.name.strip(),
        tree_json=payload.tree_json,
        notes=payload.notes,
    )
    db.add(variation)
    await db.commit()
    await db.refresh(variation)
    return {
        "id": variation.id,
        "game_id": variation.game_id,
        "name": variation.name,
        "tree_json": variation.tree_json,
        "notes": variation.notes,
        "created_at": variation.created_at,
        "updated_at": variation.updated_at,
    }


@router.put("/{game_id}/{variation_id}")
async def update_variation(
    game_id: str,
    variation_id: str,
    payload: VariationUpsert,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    variation = (
        await db.execute(
            select(GameVariation).where(
                GameVariation.id == variation_id,
                GameVariation.game_id == game_id,
                GameVariation.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not variation:
        raise HTTPException(status_code=404, detail="Variation tree not found")

    variation.name = payload.name.strip()
    variation.tree_json = payload.tree_json
    variation.notes = payload.notes
    await db.commit()
    await db.refresh(variation)
    return {
        "id": variation.id,
        "game_id": variation.game_id,
        "name": variation.name,
        "tree_json": variation.tree_json,
        "notes": variation.notes,
        "updated_at": variation.updated_at,
    }


@router.get("/{game_id}/{variation_id}/export/pgn")
async def export_variation_pgn(
    game_id: str,
    variation_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    game = (
        await db.execute(select(Game).where(Game.id == game_id, Game.user_id == current_user.id))
    ).scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    variation = (
        await db.execute(
            select(GameVariation).where(
                GameVariation.id == variation_id,
                GameVariation.game_id == game_id,
                GameVariation.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not variation:
        raise HTTPException(status_code=404, detail="Variation tree not found")

    headers = (
        f'[Event "{game.event} - {variation.name}"]\n'
        f'[Site "ChessLab"]\n'
        f'[Date "{game.date_played}"]\n'
        f'[White "{game.white_player}"]\n'
        f'[Black "{game.black_player}"]\n'
        f'[Result "{game.result}"]\n\n'
    )
    body = _render_tree_pgn_lines(variation.tree_json, is_root=True)
    pgn = f"{headers}{body} {game.result}\n"
    return Response(
        content=pgn,
        media_type="application/x-chess-pgn",
        headers={
            "Content-Disposition": f'attachment; filename="chesslab-variation-{variation.id[:8]}.pgn"'
        },
    )


@router.delete("/{game_id}/{variation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_variation(
    game_id: str,
    variation_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    variation = (
        await db.execute(
            select(GameVariation).where(
                GameVariation.id == variation_id,
                GameVariation.game_id == game_id,
                GameVariation.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not variation:
        raise HTTPException(status_code=404, detail="Variation tree not found")
    await db.delete(variation)
    await db.commit()
