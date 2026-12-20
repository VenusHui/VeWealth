"""
监控列表路由
"""

import threading
import time
from datetime import date, timedelta
from typing import Optional, Dict, Tuple
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import and_, func
import numpy as np
from app.core.database import get_db
from app.core.deps import get_current_active_user
from app.models.user import User
from app.models.watchlist import WatchList
from app.models.stock_data import DEFAULT_MINUTE_PERIOD, StockMinuteData
from app.schemas.watchlist import (
    AddWatchListRequest,
    UpdateWatchListRequest,
    WatchListResponse,
    WatchListItemResponse,
    DeleteResponse,
)
from app.providers.astock_data import tencent_quote
from app.utils.data_processor import DataProcessor
from app.services.study_specs import GMM_DEFAULT_THRESHOLD

router = APIRouter(prefix="/watchlist", tags=["监控列表"])


def _recent_closes(
    db: Session, codes: list[str], limit: int = 20
) -> Dict[str, list[float]]:
    """批量取每只股票最近 N 个 1 分钟收盘价，用于自选列表迷你走势图。"""
    if not codes:
        return {}
    since = date.today() - timedelta(days=7)
    savepoint = db.begin_nested()
    try:
        ranked = (
            db.query(
                StockMinuteData.stock_code.label("stock_code"),
                StockMinuteData.close_price.label("close_price"),
                StockMinuteData.trade_time.label("trade_time"),
                func.row_number()
                .over(
                    partition_by=StockMinuteData.stock_code,
                    order_by=StockMinuteData.trade_time.desc(),
                )
                .label("rn"),
            )
            .filter(
                StockMinuteData.stock_code.in_(codes),
                StockMinuteData.period == DEFAULT_MINUTE_PERIOD,
                StockMinuteData.trade_date >= since,
            )
            .subquery()
        )
        rows = (
            db.query(ranked.c.stock_code, ranked.c.close_price)
            .filter(ranked.c.rn <= limit)
            .order_by(ranked.c.stock_code.asc(), ranked.c.trade_time.asc())
            .all()
        )
        result: Dict[str, list[float]] = {}
        for code, price in rows:
            result.setdefault(str(code), []).append(float(price))
        savepoint.commit()
        return result
    except Exception:
        savepoint.rollback()
        return {}


# GMM 拟合结果缓存：key=stock_code，value=(timestamp, fit_result)。
# 只缓存与价格/阈值无关的拟合结果，信号在请求时按当前价与用户阈值即时计算，
# 避免不同用户共享同一阈值结果，以及价格变动后 60s 内信号陈旧。
_fit_cache: Dict[str, Tuple[float, Optional[dict]]] = {}
_fit_cache_lock = threading.Lock()
_FIT_CACHE_TTL = 60
_FIT_CACHE_MAX_SIZE = 256


def _get_gmm_fit(stock_code: str, db: Session) -> Optional[dict]:
    """获取（带 60s TTL 与容量上限的）GMM 拟合结果。"""
    now = time.time()
    with _fit_cache_lock:
        cached = _fit_cache.get(stock_code)
    if cached is not None and now - cached[0] < _FIT_CACHE_TTL:
        return cached[1]

    fit: Optional[dict] = None
    try:
        end_date = date.today()
        start_date = end_date - timedelta(days=3)
        rows = (
            db.query(StockMinuteData)
            .filter(
                and_(
                    StockMinuteData.stock_code == stock_code,
                    # 表内可存多周期，读路径限定 1 分钟，避免不同粒度混入同一序列
                    StockMinuteData.period == DEFAULT_MINUTE_PERIOD,
                    StockMinuteData.trade_date >= start_date,
                    StockMinuteData.trade_date <= end_date,
                )
            )
            .order_by(StockMinuteData.trade_time)
            .all()
        )
        if rows:
            chart_data = [
                {
                    "datetime": str(r.trade_time),
                    "price": r.close_price,
                    "volume": r.volume,
                    "open": r.open_price,
                    "high": r.high_price,
                    "low": r.low_price,
                }
                for r in rows
            ]
            fit = DataProcessor.fit_gaussian_mixture(chart_data)
            if fit and "fit_curve" not in fit:
                fit = None
    except Exception:
        fit = None

    with _fit_cache_lock:
        if stock_code not in _fit_cache and len(_fit_cache) >= _FIT_CACHE_MAX_SIZE:
            expired = [
                key for key, (ts, _) in _fit_cache.items() if now - ts >= _FIT_CACHE_TTL
            ]
            for key in expired:
                _fit_cache.pop(key, None)
            if len(_fit_cache) >= _FIT_CACHE_MAX_SIZE:
                _fit_cache.clear()
        _fit_cache[stock_code] = (now, fit)
    return fit


def _compute_gmm_signal(
    stock_code: str,
    current_price: float,
    db: Session,
    threshold: float = GMM_DEFAULT_THRESHOLD,
) -> Optional[dict]:
    """按当前价与用户阈值计算 GMM 信号（拟合结果带缓存）。"""
    fit = _get_gmm_fit(stock_code, db)
    if not fit or "fit_curve" not in fit:
        return None

    try:
        prices = [p["price"] for p in fit["fit_curve"]]
        densities = [p["fitVolume"] for p in fit["fit_curve"]]
        if not densities:
            return None
        max_den = max(densities)
        if max_den <= 0:
            return None

        cur_den = float(np.interp(current_price, prices, densities))
        percentile = cur_den / max_den

        upper = threshold
        lower = 1.0 - threshold
        if percentile >= upper:
            signal = "sell"
        elif percentile <= lower:
            signal = "buy"
        else:
            signal = "neutral"

        components = fit.get("components", [])
        nearest_peak = None
        if components:
            nearest = min(components, key=lambda c: abs(c["mean"] - current_price))
            nearest_peak = nearest["mean"]

        return {
            "signal": signal,
            "density": round(percentile, 4),
            "peak_price": nearest_peak,
        }
    except Exception:
        return None


@router.get("", response_model=WatchListResponse)
def get_watchlist(
    current_user: User = Depends(get_current_active_user), db: Session = Depends(get_db)
):
    """
    获取当前用户的监控列表
    """
    watchlist = (
        db.query(WatchList)
        .filter(WatchList.user_id == current_user.id)
        .order_by(WatchList.created_at.desc())
        .all()
    )

    # Batch-fetch real-time quotes and attach to each item
    if watchlist:
        codes = [item.stock_code for item in watchlist]
        try:
            quotes = tencent_quote(codes)
        except Exception:
            quotes = {}
        sparklines = _recent_closes(db, codes)

        for item in watchlist:
            item.sparkline = sparklines.get(item.stock_code, [])
            q = quotes.get(item.stock_code, {})
            if q:
                item.current_price = q.get("price")
                item.change_pct = q.get("change_pct")
                item.change_amt = q.get("change_amt")

            # Compute GMM signal for alert-enabled stocks with valid price
            if item.alert_enabled and item.current_price is not None:
                threshold = item.alert_threshold or current_user.alert_threshold or 0.7
                sig = _compute_gmm_signal(
                    item.stock_code, item.current_price, db, threshold
                )
                if sig:
                    item.gmm_signal = sig["signal"]
                    item.gmm_density = sig["density"]
                    item.gmm_peak_price = sig["peak_price"]

    return WatchListResponse(success=True, data=watchlist, total=len(watchlist))


@router.post("", response_model=WatchListItemResponse)
def add_to_watchlist(
    request: AddWatchListRequest,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    添加股票到监控列表
    """
    # 检查是否已存在
    existing = (
        db.query(WatchList)
        .filter(
            WatchList.user_id == current_user.id,
            WatchList.stock_code == request.stock_code,
        )
        .first()
    )

    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="该股票已在监控列表中"
        )

    # 创建监控项
    watchlist_item = WatchList(
        user_id=current_user.id,
        stock_code=request.stock_code,
        stock_name=request.stock_name,
        group_name=request.group_name,
        alert_enabled=request.alert_enabled,
        alert_threshold=request.alert_threshold,
    )

    db.add(watchlist_item)
    db.commit()
    db.refresh(watchlist_item)

    return WatchListItemResponse(success=True, data=watchlist_item)


@router.put("/{item_id}", response_model=WatchListItemResponse)
def update_watchlist_item(
    item_id: int,
    request: UpdateWatchListRequest,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    更新监控列表项
    """
    # 查询监控项
    watchlist_item = (
        db.query(WatchList)
        .filter(WatchList.id == item_id, WatchList.user_id == current_user.id)
        .first()
    )

    if not watchlist_item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="监控项不存在"
        )

    # 更新字段
    if request.stock_name is not None:
        watchlist_item.stock_name = request.stock_name
    if "group_name" in request.model_fields_set:
        watchlist_item.group_name = request.group_name or None
    if request.alert_enabled is not None:
        watchlist_item.alert_enabled = request.alert_enabled
    if request.alert_threshold is not None:
        watchlist_item.alert_threshold = request.alert_threshold

    db.commit()
    db.refresh(watchlist_item)

    return WatchListItemResponse(success=True, data=watchlist_item)


@router.delete("/{item_id}", response_model=DeleteResponse)
def delete_watchlist_item(
    item_id: int,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    删除监控列表项
    """
    # 查询监控项
    watchlist_item = (
        db.query(WatchList)
        .filter(WatchList.id == item_id, WatchList.user_id == current_user.id)
        .first()
    )

    if not watchlist_item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="监控项不存在"
        )

    db.delete(watchlist_item)
    db.commit()

    return DeleteResponse(success=True, message="删除成功")
