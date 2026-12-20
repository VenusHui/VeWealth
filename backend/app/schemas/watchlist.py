"""
监控列表相关Schema
"""

from typing import List, Optional
from datetime import datetime
from pydantic import BaseModel, Field


class AddWatchListRequest(BaseModel):
    """添加监控请求"""

    stock_code: str = Field(..., min_length=6, max_length=6, description="股票代码")
    stock_name: Optional[str] = Field(None, description="股票名称")
    group_name: Optional[str] = Field(None, max_length=30, description="自选分组")
    alert_enabled: bool = Field(True, description="是否启用预警")
    alert_threshold: Optional[float] = Field(
        None, ge=0, le=1, description="个性化预警阈值（null则使用用户默认值）"
    )


class UpdateWatchListRequest(BaseModel):
    """更新监控请求"""

    stock_name: Optional[str] = Field(None, description="股票名称")
    group_name: Optional[str] = Field(None, max_length=30, description="自选分组")
    alert_enabled: Optional[bool] = Field(None, description="是否启用预警")
    alert_threshold: Optional[float] = Field(
        None, ge=0, le=1, description="个性化预警阈值"
    )


class WatchListItem(BaseModel):
    """监控列表项"""

    id: int
    stock_code: str
    stock_name: Optional[str]
    group_name: Optional[str] = None
    alert_enabled: bool
    alert_threshold: Optional[float]
    last_alerted_at: Optional[datetime]
    created_at: datetime
    updated_at: datetime
    current_price: Optional[float] = Field(None, description="最新价（来自腾讯行情）")
    change_pct: Optional[float] = Field(None, description="涨跌幅（来自腾讯行情）")
    change_amt: Optional[float] = Field(None, description="涨跌额（来自腾讯行情）")
    gmm_signal: Optional[str] = Field(None, description="GMM信号: buy/sell/neutral")
    gmm_density: Optional[float] = Field(None, description="GMM密度百分位(0-1)")
    gmm_peak_price: Optional[float] = Field(None, description="最近GMM峰值价格")
    sparkline: List[float] = Field(
        default_factory=list, description="最近20个分钟收盘价（迷你走势）"
    )

    class Config:
        from_attributes = True


class WatchListResponse(BaseModel):
    """监控列表响应"""

    success: bool
    data: list[WatchListItem]
    total: int


class WatchListItemResponse(BaseModel):
    """单个监控项响应"""

    success: bool
    data: WatchListItem


class DeleteResponse(BaseModel):
    """删除响应"""

    success: bool
    message: str
