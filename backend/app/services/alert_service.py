"""
价格预警服务
"""

import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, date
from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session
from sqlalchemy import and_, func
import numpy as np
from app.providers import get_data_provider
from app.providers.astock_data import tencent_quote
from app.models.user import User
from app.models.watchlist import WatchList
from app.models.stock_data import DEFAULT_MINUTE_PERIOD, StockMinuteData
from app.models.alert_history import AlertHistory
from app.models.alert_rule import AlertRule
from app.utils.data_processor import DataProcessor
from app.services.wechat_service import wechat_service
from app.core.logger import get_module_logger
from app.services.study_specs import GMM_DEFAULT_THRESHOLD

# 获取logger
logger = get_module_logger("alert_service")

# 自定义规则 timeframe → stock_minute_data.period（daily 走日线数据源）
_RULE_TIMEFRAME_PERIOD = {
    "1min": "1",
    "5min": "5",
    "15min": "15",
    "30min": "30",
    "60min": "60",
}

# GMM 拟合结果缓存：key=(stock_code, 最新 trade_time, 行数)，数据不变时跨轮次复用。
# 告警每 5 分钟检查一轮，而在线分钟表按日采集，同一交易日内拟合结果可以复用。
_fit_cache: Dict[tuple, Optional[dict]] = {}
_fit_cache_lock = threading.Lock()
_FIT_CACHE_MAX_SIZE = 256


class AlertDirection:
    BUY = "buy"
    SELL = "sell"


@dataclass
class AlertCheckResult:
    """单次预警检查结果"""

    direction: Optional[str] = None  # None, "buy", "sell"
    density_value: Optional[float] = None
    peak_price: Optional[float] = None
    fit_result: Optional[dict] = None


class AlertService:
    """价格预警服务"""

    def __init__(self, db: Session):
        self.db = db
        self.data_processor = DataProcessor()

    def check_stock_alert(
        self, user: User, watchlist_item: WatchList, current_price: float
    ) -> AlertCheckResult:
        """
        检查单个股票是否需要预警，返回方向性结果

        Args:
            user: 用户对象
            watchlist_item: 监控项
            current_price: 当前价格

        Returns:
            AlertCheckResult 包含方向、密度、峰值信息
        """
        # 获取预警阈值
        threshold = watchlist_item.alert_threshold or user.alert_threshold

        # 获取历史数据（最近5个交易日）
        end_date = date.today()
        start_date = end_date - timedelta(days=7)

        historical_data = (
            self.db.query(StockMinuteData)
            .filter(
                and_(
                    StockMinuteData.stock_code == watchlist_item.stock_code,
                    # 表内可存多周期，读路径限定 1 分钟，避免不同粒度混入同一序列
                    StockMinuteData.period == DEFAULT_MINUTE_PERIOD,
                    StockMinuteData.trade_date >= start_date,
                    StockMinuteData.trade_date <= end_date,
                )
            )
            .order_by(StockMinuteData.trade_time)
            .all()
        )

        if not historical_data:
            return AlertCheckResult()

        fit_result = self._fit_from_rows(watchlist_item.stock_code, historical_data)

        if not fit_result:
            return AlertCheckResult()

        # 计算当前价格在分布中的位置
        price_density = self._calculate_price_density(current_price, fit_result)

        # 找最近的GMM峰值价格
        nearest_peak = self._get_nearest_peak_price(current_price, fit_result)

        # 双向判断
        upper = threshold
        lower = 1.0 - threshold

        if price_density >= upper:
            return AlertCheckResult(
                direction=AlertDirection.SELL,
                density_value=price_density,
                peak_price=nearest_peak,
                fit_result=fit_result,
            )
        elif price_density <= lower:
            return AlertCheckResult(
                direction=AlertDirection.BUY,
                density_value=price_density,
                peak_price=nearest_peak,
                fit_result=fit_result,
            )

        return AlertCheckResult(
            density_value=price_density,
            peak_price=nearest_peak,
            fit_result=fit_result,
        )

    def _calculate_price_density(self, price: float, fit_result: dict) -> float:
        """
        计算价格在正态分布中的密度百分位

        Args:
            price: 价格
            fit_result: GMM拟合结果

        Returns:
            密度百分位（0-1）
        """
        if not fit_result or "fit_curve" not in fit_result:
            return 0.0

        fit_curve = fit_result["fit_curve"]
        if not fit_curve:
            return 0.0

        # 找到当前价格对应的拟合密度
        prices = [point["price"] for point in fit_curve]
        densities = [point["fitVolume"] for point in fit_curve]

        # 使用线性插值
        current_density = np.interp(price, prices, densities)

        # 计算百分位
        max_density = max(densities)
        if max_density > 0:
            percentile = current_density / max_density
            return percentile

        return 0.0

    def _get_nearest_peak_price(
        self, current_price: float, fit_result: dict
    ) -> Optional[float]:
        """
        找当前价格最近的GMM峰值价格

        Args:
            current_price: 当前价格
            fit_result: GMM拟合结果

        Returns:
            最近的峰值价格，获取失败返回None
        """
        if not fit_result or "components" not in fit_result:
            return None
        components = fit_result["components"]
        if not components:
            return None
        nearest = min(components, key=lambda c: abs(c["mean"] - current_price))
        return nearest["mean"]

    def _fit_from_rows(
        self, stock_code: str, historical_data: List[StockMinuteData]
    ) -> Optional[dict]:
        """按数据指纹缓存 GMM 拟合结果，避免每轮告警对同一份数据重复拟合。"""
        if not historical_data:
            return None
        key = (stock_code, str(historical_data[-1].trade_time), len(historical_data))
        with _fit_cache_lock:
            if key in _fit_cache:
                return _fit_cache[key]

        chart_data = [
            {
                "datetime": str(item.trade_time),
                "price": item.close_price,
                "volume": item.volume,
                "open": item.open_price,
                "high": item.high_price,
                "low": item.low_price,
            }
            for item in historical_data
        ]
        fit_result = self.data_processor.fit_gaussian_mixture(chart_data)

        with _fit_cache_lock:
            if len(_fit_cache) >= _FIT_CACHE_MAX_SIZE:
                _fit_cache.clear()
            _fit_cache[key] = fit_result
        return fit_result

    def check_all_alerts(self) -> Dict[str, Any]:
        """检查全部预警：自选股 GMM 双向信号 + 自定义条件规则。

        两类检查共用同一份结果统计；规则表缺失（旧库/精简测试库）时静默跳过规则部分。
        """
        results = {
            "total_checks": 0,
            "alerts_triggered": 0,
            "alerts_sent": 0,
            "details": [],
        }
        self._check_watchlist_alerts(results)
        self._check_rule_alerts(results)
        return results

    def _check_watchlist_alerts(self, results: Dict[str, Any]) -> Dict[str, Any]:
        """检查自选股 GMM 双向信号预警。"""
        # 获取所有启用预警的监控项
        watchlist_items = (
            self.db.query(WatchList).filter(WatchList.alert_enabled == True).all()
        )
        if not watchlist_items:
            return results

        # 批量获取用户，避免逐项查询（N+1）
        user_ids = {item.user_id for item in watchlist_items}
        users = {
            user.id: user
            for user in self.db.query(User).filter(User.id.in_(user_ids)).all()
        }

        pending: List[tuple[WatchList, User]] = []
        for item in watchlist_items:
            results["total_checks"] += 1

            user = users.get(item.user_id)
            if not user or not user.is_active:
                continue

            # 检查是否最近已经预警过（1小时内不重复预警）
            if item.last_alerted_at:
                time_since_alert = datetime.utcnow() - item.last_alerted_at
                if time_since_alert < timedelta(hours=1):
                    continue

            pending.append((item, user))

        if not pending:
            return results

        # 批量获取当前价格：今日分钟收盘价一次查出，缺失部分再统一拉一次实时行情
        prices = self._get_current_prices([item.stock_code for item, _ in pending])

        triggered: List[tuple[WatchList, User, float, AlertCheckResult]] = []
        for item, user in pending:
            try:
                current_price = prices.get(item.stock_code)
                if current_price is None:
                    continue

                result = self.check_stock_alert(user, item, current_price)
                if result.direction:
                    results["alerts_triggered"] += 1
                    triggered.append((item, user, current_price, result))
            except Exception as e:
                logger.error(f"检查预警失败 {item.stock_code}: {str(e)}", exc_info=True)
                continue

        if not triggered:
            return results

        # 仅对触发预警的标的批量拉一次腾讯行情（用于名称/涨跌幅）
        trigger_codes = list({item.stock_code for item, *_ in triggered})
        try:
            quotes = tencent_quote(trigger_codes)
        except Exception:
            quotes = {}

        now = datetime.utcnow()
        for item, user, current_price, result in triggered:
            try:
                direction_label = (
                    "买入" if result.direction == AlertDirection.BUY else "卖出"
                )
                q = quotes.get(item.stock_code, {})

                # 记录预警历史
                try:
                    alert_record = AlertHistory(
                        user_id=user.id,
                        stock_code=item.stock_code,
                        stock_name=item.stock_name or q.get("name", ""),
                        alert_threshold=item.alert_threshold or user.alert_threshold,
                        current_price=current_price,
                        change_pct=q.get("change_pct"),
                        alert_direction=result.direction,
                        density_value=result.density_value,
                        peak_price=result.peak_price,
                    )
                    self.db.add(alert_record)
                except Exception:
                    logger.warning(f"记录预警历史失败 {item.stock_code}")

                # 发送微信通知
                if user.wechat_openid:
                    threshold = item.alert_threshold or user.alert_threshold
                    peak_str = (
                        f" (峰值 ¥{result.peak_price:.2f})"
                        if result.peak_price is not None
                        else ""
                    )
                    density_str = (
                        f"密度 {(result.density_value * 100):.0f}%/{threshold*100:.0f}%"
                        if result.density_value is not None
                        else ""
                    )
                    alert_reason = (
                        f"{direction_label}信号 | "
                        f"当前价格 ¥{current_price:.2f} | "
                        f"{density_str}{peak_str}"
                    )

                    sent = wechat_service.send_price_alert(
                        openid=user.wechat_openid,
                        stock_code=item.stock_code,
                        stock_name=item.stock_name or item.stock_code,
                        current_price=current_price,
                        alert_reason=alert_reason,
                        alert_direction=result.direction,
                    )

                    if sent:
                        results["alerts_sent"] += 1

                    results["details"].append(
                        {
                            "user_id": user.id,
                            "stock_code": item.stock_code,
                            "current_price": current_price,
                            "alert_sent": sent,
                            "direction": result.direction,
                        }
                    )

                # 更新最后预警时间（无论微信是否发送成功）
                item.last_alerted_at = now
            except Exception as e:
                logger.error(
                    f"处理预警结果失败 {item.stock_code}: {str(e)}", exc_info=True
                )
                continue

        try:
            self.db.commit()
        except Exception as e:
            self.db.rollback()
            logger.error(f"提交预警结果失败: {str(e)}", exc_info=True)

        return results

    def _get_rule_gmm_fit(
        self, stock_code: str, timeframe: str = "1min"
    ) -> Optional[dict]:
        """按规则周期获取历史数据并拟合 GMM（复用行指纹缓存）。"""
        if timeframe == "daily":
            return self._get_rule_daily_fit(stock_code)
        period = _RULE_TIMEFRAME_PERIOD.get(timeframe, DEFAULT_MINUTE_PERIOD)
        end_date = date.today()
        start_date = end_date - timedelta(days=7)
        rows = (
            self.db.query(StockMinuteData)
            .filter(
                and_(
                    StockMinuteData.stock_code == stock_code,
                    StockMinuteData.period == period,
                    StockMinuteData.trade_date >= start_date,
                    StockMinuteData.trade_date <= end_date,
                )
            )
            .order_by(StockMinuteData.trade_time)
            .all()
        )
        if not rows:
            return None
        return self._fit_from_rows(stock_code, rows)

    def _get_rule_daily_fit(self, stock_code: str) -> Optional[dict]:
        """日线周期规则：从数据源取近 120 个自然日活跃日线并拟合 GMM。"""
        end_date = date.today()
        start_date = end_date - timedelta(days=120)
        df = get_data_provider().fetch_daily_data(
            stock_code,
            start_date.strftime("%Y-%m-%d"),
            end_date.strftime("%Y-%m-%d"),
        )
        if df is None or df.empty:
            return None
        chart_data = []
        for _, row in df.iterrows():
            close = float(row["close"])
            chart_data.append(
                {
                    "datetime": str(row.get("datetime", "")),
                    "price": close,
                    "volume": float(row.get("volume", 0.0)),
                    "open": float(row.get("open", close)),
                    "high": float(row.get("high", close)),
                    "low": float(row.get("low", close)),
                }
            )
        return self.data_processor.fit_gaussian_mixture(chart_data)

    def _check_rule_alerts(self, results: Dict[str, Any]) -> Dict[str, Any]:
        """评估用户自定义条件预警规则（价格突破 / GMM 买卖区）。"""
        try:
            rules = self.db.query(AlertRule).filter(AlertRule.enabled.is_(True)).all()
        except Exception:
            # 旧库或精简测试库尚未创建 alert_rules 表：不影响原有自选股预警
            self.db.rollback()
            return results
        if not rules:
            return results

        user_ids = {rule.user_id for rule in rules}
        users = {
            user.id: user
            for user in self.db.query(User).filter(User.id.in_(user_ids)).all()
        }
        now = datetime.utcnow()
        pending: List[tuple] = []
        for rule in rules:
            results["total_checks"] += 1
            user = users.get(rule.user_id)
            if not user or not user.is_active:
                continue
            if rule.last_triggered_at:
                if now - rule.last_triggered_at < timedelta(hours=1):
                    continue
            pending.append((rule, user))

        if not pending:
            return results

        codes = list({rule.stock_code for rule, _ in pending})
        try:
            quotes = tencent_quote(codes)
        except Exception:
            quotes = {}

        triggered: List[tuple] = []
        fit_cache: Dict[tuple, Optional[dict]] = {}
        for rule, user in pending:
            quote = quotes.get(rule.stock_code) or {}
            current_price = quote.get("price")
            if current_price is None or float(current_price) <= 0:
                continue
            current_price = float(current_price)
            direction: Optional[str] = None
            density: Optional[float] = None
            peak_price: Optional[float] = None
            condition = rule.condition
            if condition == "price_above":
                if rule.threshold is not None and current_price >= rule.threshold:
                    direction = AlertDirection.SELL
            elif condition == "price_below":
                if rule.threshold is not None and current_price <= rule.threshold:
                    direction = AlertDirection.BUY
            elif condition in ("gmm_buy", "gmm_sell"):
                fit_key = (rule.stock_code, rule.timeframe)
                if fit_key not in fit_cache:
                    try:
                        fit = self._get_rule_gmm_fit(rule.stock_code, rule.timeframe)
                        fit_cache[fit_key] = fit
                    except Exception:
                        fit_cache[fit_key] = None
                fit = fit_cache[fit_key]
                if fit:
                    density = self._calculate_price_density(current_price, fit)
                    peak_price = self._get_nearest_peak_price(current_price, fit)
                    threshold = rule.threshold or GMM_DEFAULT_THRESHOLD
                    if condition == "gmm_sell" and density >= threshold:
                        direction = AlertDirection.SELL
                    elif condition == "gmm_buy" and density <= 1.0 - threshold:
                        direction = AlertDirection.BUY
            if direction:
                results["alerts_triggered"] += 1
                triggered.append(
                    (rule, user, current_price, quote, direction, density, peak_price)
                )

        if not triggered:
            return results

        for (
            rule,
            user,
            current_price,
            quote,
            direction,
            density,
            peak_price,
        ) in triggered:
            try:
                direction_label = "买入" if direction == AlertDirection.BUY else "卖出"
                try:
                    self.db.add(
                        AlertHistory(
                            user_id=user.id,
                            stock_code=rule.stock_code,
                            stock_name=rule.stock_name or quote.get("name", ""),
                            alert_threshold=rule.threshold
                            or user.alert_threshold
                            or GMM_DEFAULT_THRESHOLD,
                            current_price=current_price,
                            change_pct=quote.get("change_pct"),
                            alert_direction=direction,
                            density_value=density,
                            peak_price=peak_price,
                        )
                    )
                except Exception:
                    logger.warning(f"记录规则预警历史失败 {rule.stock_code}")

                if user.wechat_openid:
                    alert_reason = (
                        f"{direction_label}规则触发 | 当前价格 ¥{current_price:.2f}"
                    )
                    if density is not None:
                        alert_reason += f" | 密度 {density * 100:.0f}%"
                    sent = wechat_service.send_price_alert(
                        openid=user.wechat_openid,
                        stock_code=rule.stock_code,
                        stock_name=rule.stock_name or rule.stock_code,
                        current_price=current_price,
                        alert_reason=alert_reason,
                        alert_direction=direction,
                    )
                    if sent:
                        results["alerts_sent"] += 1
                    results["details"].append(
                        {
                            "user_id": user.id,
                            "rule_id": rule.id,
                            "stock_code": rule.stock_code,
                            "current_price": current_price,
                            "alert_sent": sent,
                            "direction": direction,
                            "condition": rule.condition,
                        }
                    )
                rule.last_triggered_at = now
            except Exception as e:
                logger.error(
                    f"处理规则预警结果失败 {rule.stock_code}: {str(e)}",
                    exc_info=True,
                )
                continue

        try:
            self.db.commit()
        except Exception as e:
            self.db.rollback()
            logger.error(f"提交规则预警结果失败: {str(e)}", exc_info=True)
        return results

    def _get_current_prices(self, stock_codes: List[str]) -> Dict[str, float]:
        """批量获取当前价格：优先今日最新分钟收盘价，缺失标的统一补拉一次实时行情。"""
        codes = list(dict.fromkeys(stock_codes))
        if not codes:
            return {}

        prices: Dict[str, float] = {}
        today = date.today()
        try:
            latest_subq = (
                self.db.query(
                    StockMinuteData.stock_code.label("stock_code"),
                    func.max(StockMinuteData.trade_time).label("max_trade_time"),
                )
                .filter(
                    StockMinuteData.stock_code.in_(codes),
                    StockMinuteData.period == DEFAULT_MINUTE_PERIOD,
                    StockMinuteData.trade_date == today,
                )
                .group_by(StockMinuteData.stock_code)
                .subquery()
            )
            rows = (
                self.db.query(StockMinuteData.stock_code, StockMinuteData.close_price)
                .join(
                    latest_subq,
                    and_(
                        StockMinuteData.stock_code == latest_subq.c.stock_code,
                        StockMinuteData.trade_time == latest_subq.c.max_trade_time,
                        StockMinuteData.period == DEFAULT_MINUTE_PERIOD,
                        StockMinuteData.trade_date == today,
                    ),
                )
                .all()
            )
            prices = {str(code): float(price) for code, price in rows}
        except Exception as e:
            logger.error(f"批量获取分钟最新价失败: {str(e)}", exc_info=True)

        missing = [code for code in codes if code not in prices]
        if missing:
            try:
                df = get_data_provider().fetch_realtime_data()
                if df is not None and not df.empty and "code" in df.columns:
                    sub = df[df["code"].isin(missing)]
                    for _, row in sub.iterrows():
                        prices[str(row["code"])] = float(row["price"])
            except Exception as e:
                logger.error(f"批量获取实时行情失败: {str(e)}", exc_info=True)

        return prices

    def _get_current_price(self, stock_code: str) -> Optional[float]:
        """获取单只股票当前价格（兼容单标的调用，内部走批量实现）。"""
        return self._get_current_prices([stock_code]).get(stock_code)
