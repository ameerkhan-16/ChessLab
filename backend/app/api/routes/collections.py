from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.collection import Collection
from app.models.game import Game
from app.models.user import User
from app.schemas.schemas import CollectionCreate, CollectionResponse, CollectionUpdate

router = APIRouter(prefix="/api/collections", tags=["collections"])


@router.get("", response_model=List[CollectionResponse])
async def list_collections(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Collection).where(Collection.user_id == current_user.id).order_by(Collection.created_at.asc())
    collections = (await db.execute(stmt)).scalars().all()

    counts_stmt = (
        select(Game.collection_id, func.count(Game.id))
        .where(Game.user_id == current_user.id, Game.collection_id.is_not(None))
        .group_by(Game.collection_id)
    )
    counts = dict((await db.execute(counts_stmt)).all())

    result = []
    for col in collections:
        item = CollectionResponse.model_validate(col)
        item.game_count = counts.get(col.id, 0)
        result.append(item)
    return result


@router.post("", response_model=CollectionResponse, status_code=status.HTTP_201_CREATED)
async def create_collection(
    payload: CollectionCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.parent_id:
        parent = (
            await db.execute(
                select(Collection).where(
                    Collection.id == payload.parent_id,
                    Collection.user_id == current_user.id,
                )
            )
        ).scalar_one_or_none()
        if not parent:
            raise HTTPException(status_code=404, detail="Parent collection not found")

    col = Collection(
        user_id=current_user.id,
        name=payload.name.strip(),
        description=payload.description,
        color=payload.color,
        parent_id=payload.parent_id,
    )
    db.add(col)
    await db.commit()
    await db.refresh(col)
    resp = CollectionResponse.model_validate(col)
    resp.game_count = 0
    return resp


@router.patch("/{collection_id}", response_model=CollectionResponse)
async def update_collection(
    collection_id: str,
    payload: CollectionUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    col = (
        await db.execute(
            select(Collection).where(
                Collection.id == collection_id, Collection.user_id == current_user.id
            )
        )
    ).scalar_one_or_none()
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")

    if payload.name is not None:
        col.name = payload.name.strip()
    if payload.description is not None:
        col.description = payload.description
    if payload.color is not None:
        col.color = payload.color
    if payload.parent_id is not None:
        col.parent_id = payload.parent_id or None

    await db.commit()
    await db.refresh(col)
    count = (
        await db.execute(
            select(func.count(Game.id)).where(
                Game.user_id == current_user.id, Game.collection_id == col.id
            )
        )
    ).scalar_one()
    resp = CollectionResponse.model_validate(col)
    resp.game_count = count
    return resp


@router.delete("/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_collection(
    collection_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    col = (
        await db.execute(
            select(Collection).where(
                Collection.id == collection_id, Collection.user_id == current_user.id
            )
        )
    ).scalar_one_or_none()
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")
    await db.delete(col)
    await db.commit()
