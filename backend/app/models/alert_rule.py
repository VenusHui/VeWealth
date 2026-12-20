"""预警规则模型（TradingView 风格的条件预警）。"""

from datetime import datetime
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
)
from app.core.database import Base


class AlertRule(Base):
    """用户自定义条件预警规则。

    condition:
      - price_above: 价格 >= threshold
      - price_below: 价格 <= threshold
      - gmm_buy:     GMM 密度百分位 <= 1 - threshold
      - gmm_sell:    GMM 密度百分位 >= threshold
    """

    __tablename__ = "alert_rules"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="用户ID",
    )
    stock_code = Column(String(10), nullable=False, index=True, comment="股票代码")
    stock_name = Column(String(50), nullable=True, comment="股票名称")
    condition = Column(String(20), nullable=False, comment="预警条件")
    threshold = Column(Float, nullable=True, comment="价格阈值或 GMM 密度阈值")
    timeframe = Column(String(8), nullable=False, default="1min", comment="评估周期")
    enabled = Column(Boolean, nullable=False, default=True, comment="是否启用")
    note = Column(String(200), nullable=True, comment="备注")
    last_triggered_at = Column(DateTime, nullable=True, comment="最后触发时间")
    created_at = Column(
        DateTime, default=datetime.utcnow, nullable=False, comment="创建时间"
    )
    updated_at = Column(
        DateTime,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
        nullable=False,
        comment="更新时间",
    )

    def __repr__(self):
        return (
            f"<AlertRule(id={self.id}, user_id={self.user_id}, "
            f"stock_code={self.stock_code}, condition={self.condition})>"
        )
