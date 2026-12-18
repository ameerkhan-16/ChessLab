"""ChessLab v2 schema upgrades: phone/verification/reset auth fields & puzzle keys

Revision ID: 0002_v2_features
Revises: 0001_initial
Create Date: 2026-12-18 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0002_v2_features"
down_revision: Union[str, None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column("email", existing_type=sa.String(length=255), nullable=True)
        batch_op.add_column(sa.Column("phone", sa.String(length=32), nullable=True))
        batch_op.add_column(
            sa.Column("is_verified", sa.Boolean(), nullable=False, server_default=sa.true())
        )
        batch_op.add_column(
            sa.Column("verification_code_hash", sa.String(length=128), nullable=True)
        )
        batch_op.add_column(
            sa.Column("verification_expires_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column("reset_code_hash", sa.String(length=128), nullable=True)
        )
        batch_op.add_column(
            sa.Column("reset_expires_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.create_index("ix_users_phone", ["phone"], unique=True)

    with op.batch_alter_table("training_puzzles") as batch_op:
        batch_op.add_column(sa.Column("rating", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("puzzle_key", sa.String(length=64), nullable=True))
        batch_op.create_index("ix_training_puzzles_puzzle_key", ["puzzle_key"])


def downgrade() -> None:
    with op.batch_alter_table("training_puzzles") as batch_op:
        batch_op.drop_index("ix_training_puzzles_puzzle_key")
        batch_op.drop_column("puzzle_key")
        batch_op.drop_column("rating")

    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_index("ix_users_phone")
        batch_op.drop_column("reset_expires_at")
        batch_op.drop_column("reset_code_hash")
        batch_op.drop_column("verification_expires_at")
        batch_op.drop_column("verification_code_hash")
        batch_op.drop_column("is_verified")
        batch_op.drop_column("phone")
        batch_op.alter_column("email", existing_type=sa.String(length=255), nullable=False)
