"""本次性能/安全优化改动的回归测试。

覆盖：
- 告警检查批量取价（缺失标的只拉一次实时行情）与 GMM 拟合结果复用；
- 自选股 GMM 信号按用户阈值计算、拟合结果缓存；
- 股票搜索优先命中本地 universe 维表；
- 全市场行情短 TTL 缓存；
- 生产环境默认密钥启动校验。
"""

from __future__ import annotations

import unittest
from datetime import date, datetime
from unittest.mock import MagicMock, patch

import pandas as pd
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.database import Base
from app.models.alert_history import AlertHistory
from app.models.security_universe import SecurityUniverse
from app.models.stock_data import StockMinuteData
from app.models.user import User
from app.models.watchlist import WatchList
from app.routers import watchlist as watchlist_router
from app.services import alert_service as alert_module
from app.services.alert_service import AlertService
from app.services import stock_service as stock_service_module
from app.utils.data_processor import DataProcessor


class AlertBatchAndCacheTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        Base.metadata.create_all(
            self.engine,
            tables=[
                User.__table__,
                WatchList.__table__,
                StockMinuteData.__table__,
                AlertHistory.__table__,
            ],
        )
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()
        now = datetime.utcnow()
        self.db.add(
            User(
                id=1,
                username="u1",
                hashed_password="x",
                is_active=True,
                alert_threshold=0.7,
                created_at=now,
                updated_at=now,
            )
        )
        self.db.add_all(
            [
                WatchList(user_id=1, stock_code="000001", alert_enabled=True),
                WatchList(user_id=1, stock_code="000002", alert_enabled=True),
            ]
        )
        self.db.commit()
        alert_module._fit_cache.clear()
        self.addCleanup(self._cleanup)

    def _cleanup(self):
        self.db.close()
        self.engine.dispose()
        alert_module._fit_cache.clear()

    def test_realtime_fetched_once_for_all_missing_codes(self):
        provider = MagicMock()
        provider.fetch_realtime_data.return_value = pd.DataFrame(
            {"code": ["000001", "000002"], "price": [10.0, 20.0]}
        )
        with patch.object(alert_module, "get_data_provider", return_value=provider):
            results = AlertService(self.db).check_all_alerts()

        self.assertEqual(results["total_checks"], 2)
        provider.fetch_realtime_data.assert_called_once()

    def test_fit_result_reused_for_unchanged_rows(self):
        today = date.today()
        self.db.add_all(
            [
                StockMinuteData(
                    stock_code="000001",
                    period="1",
                    trade_date=today,
                    trade_time=datetime(today.year, today.month, today.day, 9, 31),
                    open_price=10.0,
                    high_price=10.1,
                    low_price=9.9,
                    close_price=10.0,
                    volume=100.0,
                )
            ]
        )
        self.db.commit()
        rows = (
            self.db.query(StockMinuteData)
            .filter_by(stock_code="000001")
            .order_by(StockMinuteData.trade_time)
            .all()
        )
        with patch.object(
            DataProcessor, "fit_gaussian_mixture", return_value=None
        ) as fit:
            svc = AlertService(self.db)
            svc._fit_from_rows("000001", rows)
            svc._fit_from_rows("000001", rows)

        fit.assert_called_once()


class WatchlistSignalTests(unittest.TestCase):
    def setUp(self):
        watchlist_router._fit_cache.clear()
        self.addCleanup(watchlist_router._fit_cache.clear)

    def test_threshold_is_applied_per_request(self):
        fake_fit = {
            "fit_curve": [
                {"price": 9.0, "fitVolume": 0.0},
                {"price": 10.0, "fitVolume": 0.75},
                {"price": 11.0, "fitVolume": 1.0},
            ],
            "components": [{"mean": 10.0, "std": 0.5, "weight": 1.0}],
        }
        with patch.object(watchlist_router, "_get_gmm_fit", return_value=fake_fit):
            sell = watchlist_router._compute_gmm_signal(
                "000001", 10.0, None, threshold=0.7
            )
            neutral = watchlist_router._compute_gmm_signal(
                "000001", 10.0, None, threshold=0.8
            )

        self.assertEqual(sell["signal"], "sell")
        self.assertEqual(neutral["signal"], "neutral")

    def test_gmm_fit_cached_by_symbol(self):
        engine = create_engine("sqlite://")
        Base.metadata.create_all(engine, tables=[StockMinuteData.__table__])
        Session = sessionmaker(bind=engine)
        db = Session()
        today = date.today()
        db.add(
            StockMinuteData(
                stock_code="000001",
                period="1",
                trade_date=today,
                trade_time=datetime(today.year, today.month, today.day, 9, 31),
                open_price=10.0,
                high_price=10.1,
                low_price=9.9,
                close_price=10.0,
                volume=100.0,
            )
        )
        db.commit()
        fake_fit = {"fit_curve": [], "components": []}
        try:
            with patch.object(
                DataProcessor, "fit_gaussian_mixture", return_value=fake_fit
            ) as fit:
                watchlist_router._get_gmm_fit("000001", db)
                watchlist_router._get_gmm_fit("000001", db)
            fit.assert_called_once()
        finally:
            db.close()
            engine.dispose()


class SearchStocksTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        Base.metadata.create_all(self.engine, tables=[SecurityUniverse.__table__])
        self.Session = sessionmaker(bind=self.engine)
        with self.Session() as db:
            db.add(
                SecurityUniverse(
                    stock_code="000001",
                    stock_name="平安银行",
                    market="SZ",
                    board="main",
                    is_st=False,
                    is_active=True,
                )
            )
            db.commit()
        self.addCleanup(self.engine.dispose)

    def test_universe_hit_skips_full_market_fetch(self):
        provider = MagicMock()
        provider.fetch_realtime_data.return_value = None
        with (
            patch.object(stock_service_module, "SessionLocal", self.Session),
            patch.object(
                stock_service_module,
                "tencent_quote",
                return_value={"000001": {"price": 12.3}},
            ) as quote,
            patch.object(stock_service_module.stock_service, "provider", provider),
        ):
            results = stock_service_module.stock_service.search_stocks("平安")

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].code, "000001")
        self.assertEqual(results[0].current_price, 12.3)
        provider.fetch_realtime_data.assert_not_called()
        quote.assert_called_once_with(["000001"])

    def test_universe_miss_falls_back_to_realtime_source(self):
        provider = MagicMock()
        provider.fetch_realtime_data.return_value = pd.DataFrame(
            {"code": ["600519"], "name": ["贵州茅台"], "price": [1500.0]}
        )
        with (
            patch.object(stock_service_module, "SessionLocal", self.Session),
            patch.object(stock_service_module.stock_service, "provider", provider),
        ):
            results = stock_service_module.stock_service.search_stocks("茅台")

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].code, "600519")
        provider.fetch_realtime_data.assert_called_once()


class EastmoneyCacheTests(unittest.TestCase):
    def test_all_stocks_snapshot_is_cached_and_copied(self):
        from app.providers import astock_data

        astock_data._all_stocks_cache = None
        calls = []

        def fake_paginate(fs, fields, pz=500):
            calls.append(1)
            yield [{"f12": "000001", "f14": "平安银行", "f2": 10.0}], 1

        try:
            with patch.object(
                astock_data, "_paginate_clist", side_effect=fake_paginate
            ):
                df1 = astock_data.eastmoney_all_stocks()
                df2 = astock_data.eastmoney_all_stocks()
            self.assertEqual(len(calls), 1)
            self.assertEqual(df1.iloc[0]["code"], "000001")
            df1.loc[0, "code"] = "XXXXXX"
            self.assertEqual(df2.iloc[0]["code"], "000001")
        finally:
            astock_data._all_stocks_cache = None


class ProductionSettingsValidationTests(unittest.TestCase):
    def test_rejects_default_keys_in_prod(self):
        import main as app_main

        with (
            patch.object(app_main.settings, "ENV", "prod"),
            patch.object(app_main.settings, "SECRET_KEY", app_main.DEFAULT_SECRET_KEY),
            patch.object(app_main.settings, "MASTER_KEY", app_main.DEFAULT_MASTER_KEY),
        ):
            with self.assertRaises(RuntimeError):
                app_main._validate_production_settings()

    def test_allows_custom_keys_in_prod(self):
        import main as app_main

        with (
            patch.object(app_main.settings, "ENV", "prod"),
            patch.object(app_main.settings, "SECRET_KEY", "strong-secret"),
            patch.object(app_main.settings, "MASTER_KEY", "strong-master"),
        ):
            app_main._validate_production_settings()


if __name__ == "__main__":
    unittest.main()
