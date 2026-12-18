"""ChessLab v4 schema upgrade: opening_explorer_cache table

Revision ID: 0004_v4_explorer_cache
Revises: 0003_v3_analytics_flag
Create Date: 2026-12-18 16:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0004_v4_explorer_cache"
down_revision: Union[str, None] = "0003_v3_analytics_flag"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "opening_explorer_cache",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("cache_key", sa.String(length=220), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("epd", sa.String(length=128), nullable=False),
        sa.Column("fen", sa.String(length=128), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_opening_explorer_cache_cache_key",
        "opening_explorer_cache",
        ["cache_key"],
        unique=True,
    )
    op.create_index(
        "ix_opening_explorer_cache_source",
        "opening_explorer_cache",
        ["source"],
        unique=False,
    )
    op.create_index(
        "ix_opening_explorer_cache_epd",
        "opening_explorer_cache",
        ["epd"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_opening_explorer_cache_epd", table_name="opening_explorer_cache")
    op.drop_index("ix_opening_explorer_cache_source", table_name="opening_explorer_cache")
    op.drop_index("ix_opening_explorer_cache_cache_key", table_name="opening_explorer_cache")
    op.drop_table("opening_explorer_cache")
