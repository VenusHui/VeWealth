"""回归测试：北交所 920xxx 代码识别/路由、静态股票池统计兜底、Tushare 节流。"""

from __future__ import annotations

import unittest
from unittest import mock

import pandas as pd
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.models.security_universe import SecurityUniverse
from app.providers import astock_data
from app.providers import astock_provider as ap
from app.providers.astock_provider import AStockDataProvider
from app.services import universe_service
from app.services.backtest.service import BacktestService
from app.services.stock_service import stock_service


class Bse920DetectionTests(unittest.TestCase):
    def test_stock_service_detects_920_as_bse(self):
        self.assertEqual(stock_service._detect_board("920876"), "bse")
        self.assertEqual(stock_service._detect_board("600519"), "main")

    def test_universe_service_detects_920_board_and_market(self):
        self.assertEqual(universe_service._detect_board("920876"), "bse")
        self.assertEqual(universe_service._detect_market("920876"), "BJ")
        self.assertEqual(universe_service._detect_market("600519"), "SH")
        self.assertEqual(universe_service._detect_market("000001"), "SZ")

    def test_tencent_prefix_routes_920_to_bj(self):
        self.assertEqual(astock_data.get_prefix("920876"), "bj")
        self.assertEqual(astock_data.get_prefix("830799"), "bj")
        self.assertEqual(astock_data.get_prefix("600519"), "sh")
        self.assertEqual(astock_data.get_prefix("000001"), "sz")

    def test_tushare_code_suffix_for_bse(self):
        self.assertEqual(AStockDataProvider._to_tushare_code("920876"), "920876.BJ")
        self.assertEqual(AStockDataProvider._to_tushare_code("830799"), "830799.BJ")
        self.assertEqual(AStockDataProvider._to_tushare_code("600519"), "600519.SH")
        self.assertEqual(AStockDataProvider._to_tushare_code("000001"), "000001.SZ")


class MootdxBseRoutingTests(unittest.TestCase):
    class _FakeApi:
        def __init__(self):
            self.calls = []

        def get_security_bars(self, freq, market, code, start, count):
            self.calls.append((freq, market, code, start, count))
            return []

    class _FakeClient:
        def __init__(self):
            self.client = MootdxBseRoutingTests._FakeApi()
            self.bars_called = False

        def bars(self, **kwargs):
            self.bars_called = True
            raise AssertionError("BSE 920 should not use mootdx's own market routing")

    def test_920_uses_market_bj_underlying_api(self):
        client = self._FakeClient()
        df = ap._mootdx_get_bars_page(client, "920876", 4, 0, 500)
        self.assertIsInstance(df, pd.DataFrame)
        self.assertEqual(client.client.calls, [(4, 2, "920876", 0, 500)])
        self.assertFalse(client.bars_called)

    def test_other_codes_keep_default_mootdx_bars(self):
        class _Client:
            def bars(self, **kwargs):
                self.kwargs = kwargs
                return pd.DataFrame({"datetime": ["2026-01-02 15:00:00"]})

        client = _Client()
        df = ap._mootdx_get_bars_page(client, "600519", 4, 0, 500)
        self.assertAlmostEqual(len(df), 1)
        self.assertEqual(client.kwargs["symbol"], "600519")


class TushareRateLimiterTests(unittest.TestCase):
    def test_enforces_minimum_spacing(self):
        limiter = ap._TushareDailyRateLimiter()
        with mock.patch.object(
            ap.time, "monotonic", return_value=1000.0
        ), mock.patch.object(ap.time, "sleep") as sleep:
            limiter.acquire(60)
            sleep.assert_not_called()
            limiter.acquire(60)
            sleep.assert_called_once()
            self.assertAlmostEqual(sleep.call_args[0][0], 1.0, places=3)

    def test_daily_fetch_acquires_rate_limit(self):
        raw = pd.DataFrame(
            {
                "trade_date": ["20260105"],
                "open": [10.0],
                "close": [10.1],
                "high": [10.2],
                "low": [9.9],
                "vol": [1000],
                "amount": [1e6],
            }
        )
        provider = AStockDataProvider()
        with mock.patch.multiple(
            "app.providers.astock_provider.settings",
            TUSHARE_ENABLED=True,
            TUSHARE_TOKEN="test-token",
            TUSHARE_DAILY_MAX_CALLS_PER_MINUTE=45,
        ), mock.patch("app.providers.astock_provider.ts") as mock_ts, mock.patch(
            "app.providers.astock_provider._tushare_daily_rate_limiter"
        ) as limiter:
            mock_ts.pro_bar.return_value = raw
            df = provider._fetch_daily_tushare(
                "600519", "20260101", "20260110", "", max_retries=0
            )
        self.assertIsNotNone(df)
        limiter.acquire.assert_called_once_with(45)


class StaticUniverseStatsFallbackTests(unittest.TestCase):
    def test_empty_universe_falls_back_to_static_counts(self):
        engine = create_engine("sqlite://")
        SecurityUniverse.__table__.create(engine)
        session = sessionmaker(bind=engine)()
        try:
            stats = BacktestService().get_universe_stats(session)
        finally:
            session.close()
            engine.dispose()

        self.assertGreater(stats["total_active"], 0)
        self.assertEqual(
            stats["total_active"],
            sum(stats["by_board"].values()),
        )
        # 静态清单包含北交所 920xxx，修复后必须计入 bse 而非 main
        self.assertGreater(stats["by_board"]["bse"], 0)
        self.assertEqual(stats["by_board_exclude_st"], stats["by_board"])


if __name__ == "__main__":
    unittest.main()
