"""
股票相关API路由
负责处理HTTP请求和响应，不包含业务逻辑
"""

import asyncio
import json

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from app.schemas.stock import (
    StockSearchResponse,
    KlineResponse,
    CyqResponse,
    VolumeProfileResponse,
    DepthResponse,
    StockInfoResponse,
    BatchQuoteResponse,
    StudySpecsResponse,
)
from app.services.quote_stream import iter_quote_events
from app.services.study_specs import get_study_specs
from app.services.stock_service import stock_service

router = APIRouter(prefix="/stock", tags=["stock"])


@router.get("/studies", response_model=StudySpecsResponse)
def get_studies():
    """获取前端图表/选股/预警共用的指标注册表与默认参数。"""
    return StudySpecsResponse(**get_study_specs())


@router.get("/search", response_model=StockSearchResponse)
def search_stock(
    keyword: str = Query(..., description="股票代码或名称关键词", min_length=1)
):
    """
    搜索股票

    支持按代码或名称模糊搜索A股股票
    """
    try:
        results = stock_service.search_stocks(keyword)
        return StockSearchResponse(success=True, results=results)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/kline", response_model=KlineResponse)
def get_kline_data(
    symbol: str = Query(..., description="股票代码，例如：000001"),
    period: str = Query("5", description="K线周期: 1/5/15/30/60/101"),
    start_date: str = Query("", description="开始日期，格式：YYYY-MM-DD"),
    end_date: str = Query("", description="结束日期，格式：YYYY-MM-DD"),
    adjust: str = Query("qfq", description="复权类型: qfq/hfq/''"),
    offset: int = Query(0, description="数据偏移量（分页用，跳过前N根K线）"),
    count: int = Query(500, description="返回的最大K线数量"),
):
    """获取K线数据（支持多周期+分页）。offset/count 用于前端滚动动态加载。"""
    try:
        data = stock_service.get_kline_data(
            symbol=symbol,
            period=period,
            start_date=start_date,
            end_date=end_date,
            adjust=adjust,
            offset=offset,
            count=count,
        )
        return KlineResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/volume-profile", response_model=VolumeProfileResponse)
def get_volume_profile(
    symbol: str = Query(..., description="股票代码，例如：000001"),
    period: str = Query("5", description="K线周期: 1/5/15/30/60/101"),
    start_date: str = Query("", description="开始日期，格式：YYYY-MM-DD"),
    end_date: str = Query("", description="结束日期，格式：YYYY-MM-DD"),
    adjust: str = Query("qfq", description="复权类型"),
    bins: int = Query(100, description="价格bin数量"),
):
    """获取Volume Profile（成交量分布）。"""
    try:
        data = stock_service.get_volume_profile(
            symbol=symbol,
            period=period,
            start_date=start_date,
            end_date=end_date,
            adjust=adjust,
            bins=bins,
        )
        return VolumeProfileResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/cyq", response_model=CyqResponse)
def get_cyq_data(
    symbol: str = Query(..., description="股票代码，例如：000001"),
    adjust: str = Query("qfq", description="复权类型: qfq/hfq/''"),
):
    """按需获取筹码分布，避免它阻塞深度图的核心 K 线响应。"""
    try:
        data = stock_service.get_cyq_data(symbol=symbol, adjust=adjust)
        return CyqResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/depth", response_model=DepthResponse)
def get_depth_data(
    symbol: str = Query(..., description="股票代码，例如：000001"),
    period: str = Query("5", description="K线周期: 1/5/15/30/60/101"),
    start_date: str = Query("", description="开始日期，格式：YYYY-MM-DD"),
    end_date: str = Query("", description="结束日期，格式：YYYY-MM-DD"),
    adjust: str = Query("qfq", description="复权类型"),
    include_cyq: bool = Query(
        True, description="是否同步获取筹码分布；首屏可关闭并通过 /cyq 按需加载"
    ),
):
    """获取深度数据（K线 + Volume Profile + 筹码分布 + 个股信息）。"""
    try:
        data = stock_service.get_depth_data(
            symbol=symbol,
            period=period,
            start_date=start_date,
            end_date=end_date,
            adjust=adjust,
            include_cyq=include_cyq,
        )
        return DepthResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/info", response_model=StockInfoResponse)
def get_stock_info(
    symbol: str = Query(..., description="股票代码，例如：000001"),
):
    """获取个股基本信息 + 腾讯行情数据。"""
    try:
        data = stock_service.get_stock_info(symbol)
        return StockInfoResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/quotes/stream")
async def stream_quotes(
    request: Request,
    codes: str = Query(..., description="股票代码列表，逗号分隔"),
    interval: float = Query(3.0, ge=0.5, le=60.0, description="推送间隔（秒）"),
    max_events: int = Query(
        0, ge=0, le=100, description="测试用事件上限，0 表示不限制"
    ),
):
    """实时行情 SSE 推送（TradingView 风格订阅流）。"""
    code_list = [c.strip() for c in codes.split(",") if c.strip()]
    limit = max_events or None

    async def event_stream():
        gen = iter_quote_events(code_list, interval_seconds=interval, max_events=limit)
        try:
            async for chunk in gen:
                if await request.is_disconnected():
                    break
                yield chunk
        finally:
            await gen.aclose()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/quotes", response_model=BatchQuoteResponse)
def get_batch_quotes(
    codes: str = Query(..., description="股票代码列表，逗号分隔，例如：000001,600519"),
):
    """批量获取腾讯实时行情。"""
    try:
        code_list = [c.strip() for c in codes.split(",") if c.strip()]
        data = stock_service.get_batch_quotes(code_list)
        return BatchQuoteResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
