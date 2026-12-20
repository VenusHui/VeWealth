"""
预警相关 Schema：历史记录 + TradingView 风格条件规则。
"""

from typing import Literal, Optional
from datetime import datetime
from pydantic import BaseModel, Field, model_validator

from app.services.study_specs import GMM_DEFAULT_THRESHOLD

AlertCondition = Literal["price_above", "price_below", "gmm_buy", "gmm_sell"]
AlertTimeframe = Literal["1min", "5min", "15min", "30min", "60min", "daily"]


class AlertHistoryItem(BaseModel):
    """预警历史记录项"""

    id: int
    user_id: int
    stock_code: str
    stock_name: Optional[str]
    alert_threshold: Optional[float]
    current_price: float
    change_pct: Optional[float]
    alert_direction: Optional[str] = Field(None, description="预警方向: buy / sell")
    density_value: Optional[float] = Field(None, description="触发时的密度百分位")
    peak_price: Optional[float] = Field(None, description="最近的GMM峰值价格")
    created_at: datetime

    class Config:
        from_attributes = True


class AlertHistoryResponse(BaseModel):
    """预警历史响应"""

    success: bool
    data: list[AlertHistoryItem]
    total: int


class AlertRuleCreateRequest(BaseModel):
    """创建预警规则请求"""

    stock_code: str = Field(..., min_length=6, max_length=6, description="股票代码")
    stock_name: Optional[str] = Field(None, max_length=50, description="股票名称")
    condition: AlertCondition = Field(..., description="预警条件")
    threshold: Optional[float] = Field(
        None, description="价格条件为目标价；GMM 条件为密度阈值(0-1)"
    )
    timeframe: AlertTimeframe = Field("1min", description="评估周期")
    enabled: bool = Field(True, description="是否启用")
    note: Optional[str] = Field(None, max_length=200, description="备注")

    @model_validator(mode="after")
    def _validate_threshold(self):
        if self.condition in ("price_above", "price_below"):
            if self.threshold is None or self.threshold <= 0:
                raise ValueError("价格条件必须提供大于 0 的 threshold")
        else:
            if self.threshold is None:
                self.threshold = GMM_DEFAULT_THRESHOLD
            if not 0 < self.threshold <= 1:
                raise ValueError("GMM 条件 threshold 必须在 (0, 1] 之间")
        return self


class AlertRuleUpdateRequest(BaseModel):
    """更新预警规则请求（字段均可选）"""

    stock_name: Optional[str] = Field(None, max_length=50)
    condition: Optional[AlertCondition] = None
    threshold: Optional[float] = None
    timeframe: Optional[AlertTimeframe] = None
    enabled: Optional[bool] = None
    note: Optional[str] = Field(None, max_length=200)

    @model_validator(mode="after")
    def _validate_threshold(self):
        if self.condition in ("price_above", "price_below"):
            if self.threshold is not None and self.threshold <= 0:
                raise ValueError("价格条件 threshold 必须大于 0")
        if self.condition in ("gmm_buy", "gmm_sell") and self.threshold is not None:
            if not 0 < self.threshold <= 1:
                raise ValueError("GMM 条件 threshold 必须在 (0, 1] 之间")
        return self


class AlertRuleItem(BaseModel):
    """预警规则项"""

    id: int
    user_id: int
    stock_code: str
    stock_name: Optional[str] = None
    condition: str
    threshold: Optional[float] = None
    timeframe: str
    enabled: bool
    note: Optional[str] = None
    last_triggered_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class AlertRuleResponse(BaseModel):
    success: bool
    data: AlertRuleItem


class AlertRuleListResponse(BaseModel):
    success: bool
    data: list[AlertRuleItem]
    total: int


class AlertRuleDeleteResponse(BaseModel):
    success: bool
    message: str
