"""add group_name to watchlists

Revision ID: 0006_add_watchlist_group
Revises: 0005_add_alert_rules
Create Date: 2026-12-20
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_add_watchlist_group"
down_revision: Union[str, None] = "0005_add_alert_rules"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "watchlists",
        sa.Column(
            "group_name",
            sa.String(length=30),
            nullable=True,
            comment="自选分组（null 归入默认分组）",
        ),
    )


def downgrade() -> None:
    op.drop_column("watchlists", "group_name")
