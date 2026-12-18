"""ChessLab v3 schema upgrade: include_in_analytics flag on games

Revision ID: 0003_v3_analytics_flag
Revises: 0002_v2_features
Create Date: 2026-12-18 15:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0003_v3_analytics_flag"
down_revision: Union[str, None] = "0002_v2_features"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("games") as batch_op:
        batch_op.add_column(
            sa.Column(
                "include_in_analytics",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            )
        )

    op.execute(
        "UPDATE games SET include_in_analytics = 0 WHERE source IN ('engine_vs_engine', 'bot', 'vs_engine', 'opening_bot')"
    )


def downgrade() -> None:
    with op.batch_alter_table("games") as batch_op:
        batch_op.drop_column("include_in_analytics")
