"""add alert_rules table

Revision ID: 0005_add_alert_rules
Revises: 0004_add_minute_period
Create Date: 2026-12-20
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_add_alert_rules"
down_revision: Union[str, None] = "0004_add_minute_period"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "alert_rules",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False, comment="用户ID"),
        sa.Column(
            "stock_code", sa.String(length=10), nullable=False, comment="股票代码"
        ),
        sa.Column(
            "stock_name", sa.String(length=50), nullable=True, comment="股票名称"
        ),
        sa.Column(
            "condition", sa.String(length=20), nullable=False, comment="预警条件"
        ),
        sa.Column(
            "threshold", sa.Float(), nullable=True, comment="价格阈值或 GMM 密度阈值"
        ),
        sa.Column(
            "timeframe",
            sa.String(length=8),
            nullable=False,
            server_default="1min",
            comment="评估周期",
        ),
        sa.Column(
            "enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
            comment="是否启用",
        ),
        sa.Column("note", sa.String(length=200), nullable=True, comment="备注"),
        sa.Column(
            "last_triggered_at", sa.DateTime(), nullable=True, comment="最后触发时间"
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False, comment="创建时间"),
        sa.Column("updated_at", sa.DateTime(), nullable=False, comment="更新时间"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_alert_rules_id", "alert_rules", ["id"], unique=False)
    op.create_index("ix_alert_rules_user_id", "alert_rules", ["user_id"], unique=False)
    op.create_index(
        "ix_alert_rules_stock_code", "alert_rules", ["stock_code"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_alert_rules_stock_code", table_name="alert_rules")
    op.drop_index("ix_alert_rules_user_id", table_name="alert_rules")
    op.drop_index("ix_alert_rules_id", table_name="alert_rules")
    op.drop_table("alert_rules")
