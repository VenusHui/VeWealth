"""统一数据源错误分类与能力路由测试。

覆盖：
- DataErrorKind 的可回退/可重试集合与异常→分类映射；
- route() 的回退顺序、INVALID/NO_DATA 终止策略、失败类型优先级与回退事件；
- 日线 provenance / 分钟与 CYQ attrs 记录路由失败分类；
- source_monitor 记录 last_failure_kind / error_kind；
- /api/health/routes 路由表快照。
"""

from __future__ import annotations

import json
import unittest
import urllib.error
from unittest import mock

import pandas as pd

from app.core.source_health import EVENT_FALLBACK, SourceHealthMonitor, source_monitor
from app.providers import astock_data as ad
from app.providers import astock_provider as ap
from app.providers.data_errors import (
    FALLBACK_KINDS,
    RETRYABLE_KINDS,
    STOP_KINDS,
    DataError,
    DataErrorKind,
    classify_exception,
    classify_http_status,
    is_fallback_kind,
    is_retryable,
)
from app.providers.routing import (
    FALLBACK_ON_NO_DATA,
    ROUTES,
    DataCapability,
    route,
    routes_snapshot,
)
from app.routers.health import data_routes


def _daily_df() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "datetime": ["2026-01-05 00:00:00", "2026-01-06 00:00:00"],
            "open": [10.0, 10.2],
            "close": [10.1, 10.4],
            "high": [10.3, 10.5],
            "low": [9.9, 10.1],
            "volume": [100.0, 120.0],
            "amount": [1000.0, 1200.0],
        }
    )


def _minute_df() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "datetime": ["2026-09-30 09:30:00", "2026-09-30 09:31:00"],
            "open": [10.0, 10.1],
            "close": [10.1, 10.2],
            "high": [10.2, 10.3],
            "low": [9.9, 10.0],
            "volume": [100.0, 200.0],
        }
    )


class ErrorClassificationTests(unittest.TestCase):
    def test_kind_sets(self):
        self.assertIn(DataErrorKind.UNAVAILABLE, FALLBACK_KINDS)
        self.assertIn(DataErrorKind.UNSUPPORTED, FALLBACK_KINDS)
        self.assertIn(DataErrorKind.NOT_CONFIGURED, FALLBACK_KINDS)
        self.assertIn(DataErrorKind.RATE_LIMITED, FALLBACK_KINDS)
        self.assertIn(DataErrorKind.QUOTA, FALLBACK_KINDS)
        self.assertIn(DataErrorKind.REJECTED, FALLBACK_KINDS)
        self.assertNotIn(DataErrorKind.NO_DATA, FALLBACK_KINDS)
        self.assertNotIn(DataErrorKind.INVALID, FALLBACK_KINDS)

        self.assertIn(DataErrorKind.NO_DATA, STOP_KINDS)
        self.assertIn(DataErrorKind.INVALID, STOP_KINDS)

        self.assertIn(DataErrorKind.UNAVAILABLE, RETRYABLE_KINDS)
        self.assertIn(DataErrorKind.RATE_LIMITED, RETRYABLE_KINDS)
        self.assertNotIn(DataErrorKind.NO_DATA, RETRYABLE_KINDS)
        self.assertNotIn(DataErrorKind.INVALID, RETRYABLE_KINDS)

        self.assertTrue(is_fallback_kind(DataErrorKind.UNAVAILABLE))
        self.assertTrue(is_fallback_kind("rate_limited"))
        self.assertFalse(is_fallback_kind(DataErrorKind.NO_DATA))
        self.assertTrue(is_retryable(DataErrorKind.UNAVAILABLE))
        self.assertFalse(is_retryable(DataErrorKind.QUOTA))

    def test_http_status_mapping(self):
        self.assertEqual(
            classify_http_status(429, source="eastmoney").kind,
            DataErrorKind.RATE_LIMITED,
        )
        self.assertEqual(
            classify_http_status(401, source="eastmoney").kind,
            DataErrorKind.REJECTED,
        )
        self.assertEqual(
            classify_http_status(403, source="eastmoney").kind,
            DataErrorKind.REJECTED,
        )
        self.assertEqual(
            classify_http_status(404, source="eastmoney").kind,
            DataErrorKind.UNSUPPORTED,
        )
        self.assertEqual(
            classify_http_status(400, source="eastmoney").kind,
            DataErrorKind.INVALID,
        )
        self.assertEqual(
            classify_http_status(500, source="eastmoney").kind,
            DataErrorKind.UNAVAILABLE,
        )

    def test_classify_exception_variants(self):
        http_429 = urllib.error.HTTPError(
            "https://example.test", 429, "Too Many Requests", None, None
        )
        err = classify_exception(http_429, source="eastmoney", context="kline")
        self.assertEqual(err.kind, DataErrorKind.RATE_LIMITED)
        self.assertEqual(err.source, "eastmoney")
        self.assertEqual(err.details["status"], 429)
        self.assertEqual(err.details["context"], "kline")

        err = classify_exception(
            urllib.error.URLError("connection refused"), source="tencent"
        )
        self.assertEqual(err.kind, DataErrorKind.UNAVAILABLE)

        err = classify_exception(TimeoutError("timed out"), source="mootdx")
        self.assertEqual(err.kind, DataErrorKind.UNAVAILABLE)

        err = classify_exception(
            json.JSONDecodeError("bad json", "x", 0), source="eastmoney"
        )
        self.assertEqual(err.kind, DataErrorKind.UNAVAILABLE)

        err = classify_exception(RuntimeError("boom"), source="mootdx")
        self.assertEqual(err.kind, DataErrorKind.UNAVAILABLE)
        self.assertEqual(err.details["error_type"], "RuntimeError")

    def test_classify_exception_fills_source_on_data_error(self):
        original = DataError(DataErrorKind.NO_DATA, "empty")
        err = classify_exception(original, source="eastmoney")
        self.assertEqual(err.kind, DataErrorKind.NO_DATA)
        self.assertEqual(err.source, "eastmoney")


class RouteTests(unittest.TestCase):
    def test_fallback_on_unavailable_and_record_fallback_event(self):
        monitor = SourceHealthMonitor()
        called: list[str] = []

        def mootdx():
            called.append("mootdx")
            raise DataError(DataErrorKind.UNAVAILABLE, "mirror dead", source="mootdx")

        def eastmoney():
            called.append("eastmoney")
            return "ok"

        result = route(
            DataCapability.DAILY,
            {"mootdx": mootdx, "eastmoney": eastmoney},
            monitor=monitor,
            context="daily:000001",
        )
        self.assertTrue(result.ok)
        self.assertEqual(result.value, "ok")
        self.assertEqual(result.source, "eastmoney")
        self.assertEqual(called, ["mootdx", "eastmoney"])
        self.assertEqual(result.attempted_sources, ["mootdx", "eastmoney"])
        self.assertEqual(len(result.failures), 1)
        self.assertEqual(result.failures[0].kind, DataErrorKind.UNAVAILABLE)
        self.assertTrue(result.notes)
        events = monitor.events_recent()
        self.assertEqual(events[0]["event_type"], EVENT_FALLBACK)
        self.assertEqual(events[0]["source"], "mootdx")
        self.assertEqual(events[0]["error_kind"], "unavailable")
        self.assertIn("eastmoney", events[0]["message"])

    def test_invalid_stops_chain_without_fallback(self):
        called: list[str] = []

        def mootdx():
            called.append("mootdx")
            raise DataError(DataErrorKind.INVALID, "bad stock code", source="mootdx")

        def eastmoney():
            called.append("eastmoney")
            return "ok"

        result = route(
            DataCapability.DAILY,
            {"mootdx": mootdx, "eastmoney": eastmoney},
        )
        self.assertFalse(result.ok)
        self.assertIsNone(result.source)
        self.assertEqual(called, ["mootdx"])
        self.assertEqual(result.kind, DataErrorKind.INVALID)
        self.assertEqual(result.attempted_sources, ["mootdx"])

    def test_no_data_falls_back_for_daily_by_default(self):
        called: list[str] = []

        def mootdx():
            called.append("mootdx")
            return None

        def eastmoney():
            called.append("eastmoney")
            return "ok"

        self.assertIn(DataCapability.DAILY, FALLBACK_ON_NO_DATA)
        result = route(
            DataCapability.DAILY,
            {"mootdx": mootdx, "eastmoney": eastmoney},
        )
        self.assertTrue(result.ok)
        self.assertEqual(called, ["mootdx", "eastmoney"])
        self.assertEqual(result.failures[0].kind, DataErrorKind.NO_DATA)

    def test_no_data_stops_when_policy_disallows(self):
        called: list[str] = []

        def mootdx():
            called.append("mootdx")
            return None

        def eastmoney():
            called.append("eastmoney")
            return "ok"

        result = route(
            DataCapability.DAILY,
            {"mootdx": mootdx, "eastmoney": eastmoney},
            fallback_on_no_data=False,
        )
        self.assertFalse(result.ok)
        self.assertEqual(called, ["mootdx"])
        self.assertEqual(result.kind, DataErrorKind.NO_DATA)
        self.assertTrue(any("终止回退" in note for note in result.notes))

    def test_missing_handler_is_not_configured_and_chain_continues(self):
        result = route(DataCapability.DAILY, {"tushare": lambda: "ok"})
        self.assertTrue(result.ok)
        self.assertEqual(result.source, "tushare")
        self.assertEqual(
            [f.kind for f in result.failures],
            [DataErrorKind.NOT_CONFIGURED, DataErrorKind.NOT_CONFIGURED],
        )

    def test_failure_kind_priority_and_reason(self):
        def mootdx():
            raise DataError(DataErrorKind.UNAVAILABLE, "mirror dead", source="mootdx")

        def eastmoney():
            raise DataError(DataErrorKind.NO_DATA, "no bars", source="eastmoney")

        def tushare():
            raise DataError(DataErrorKind.NOT_CONFIGURED, "no token", source="tushare")

        result = route(
            DataCapability.DAILY,
            {"mootdx": mootdx, "eastmoney": eastmoney, "tushare": tushare},
        )
        self.assertFalse(result.ok)
        # 有源明确回答 NO_DATA 时，整体失败类型取 NO_DATA（而非最后一个源的未配置）
        self.assertEqual(result.kind, DataErrorKind.NO_DATA)
        self.assertIn("无数据", result.failure_reason())
        self.assertEqual(result.attempted_sources, ["mootdx", "eastmoney", "tushare"])
        self.assertEqual(len(result.failures), 3)

    def test_last_fallback_kind_when_no_invalid_or_no_data(self):
        def mootdx():
            raise DataError(DataErrorKind.UNAVAILABLE, "down", source="mootdx")

        def eastmoney():
            raise DataError(DataErrorKind.RATE_LIMITED, "429", source="eastmoney")

        def tushare():
            raise DataError(DataErrorKind.REJECTED, "401", source="tushare")

        result = route(
            DataCapability.DAILY,
            {"mootdx": mootdx, "eastmoney": eastmoney, "tushare": tushare},
        )
        self.assertFalse(result.ok)
        self.assertEqual(result.kind, DataErrorKind.REJECTED)
        self.assertIn("不可用", result.failure_reason())

    def test_raw_exception_is_classified_unavailable(self):
        def mootdx():
            raise RuntimeError("boom")

        result = route(DataCapability.REALTIME, {"eastmoney": mootdx})
        self.assertFalse(result.ok)
        self.assertEqual(result.failures[0].kind, DataErrorKind.UNAVAILABLE)
        self.assertEqual(result.failures[0].details["error_type"], "RuntimeError")

    def test_routes_snapshot_exposes_policy(self):
        snap = routes_snapshot()
        self.assertEqual(snap["daily"]["sources"], ["mootdx", "eastmoney", "tushare"])
        self.assertTrue(snap["daily"]["fallback_on_no_data"])
        self.assertEqual(snap["minute"]["sources"], ["mootdx", "eastmoney", "tencent"])
        self.assertEqual(snap["cyq"]["sources"], ["eastmoney", "mootdx"])
        self.assertEqual(snap["realtime"]["sources"], ["eastmoney"])
        self.assertEqual(data_routes(), {"routes": snap})
        self.assertIn(DataCapability.DAILY, ROUTES)


class SourceHealthKindTests(unittest.TestCase):
    def test_last_failure_kind_and_event_error_kind(self):
        monitor = SourceHealthMonitor(fail_threshold=2)
        monitor.record_attempt(
            "eastmoney",
            ok=False,
            error="429",
            kind=DataErrorKind.RATE_LIMITED,
            context="kline",
        )
        state = monitor.snapshot()["sources"]["eastmoney"]
        self.assertEqual(state["last_failure_kind"], "rate_limited")
        event = monitor.events_recent()[0]
        self.assertEqual(event["error_kind"], "rate_limited")
        self.assertEqual(
            monitor.metrics()["sources"]["eastmoney"]["last_failure_kind"],
            "rate_limited",
        )

        monitor.record_attempt("eastmoney", ok=True, duration_ms=5.0)
        self.assertIsNone(
            monitor.snapshot()["sources"]["eastmoney"]["last_failure_kind"]
        )

    def test_record_fallback_carries_kind(self):
        monitor = SourceHealthMonitor()
        monitor.record_fallback(
            "eastmoney",
            "tushare",
            reason="429",
            context="daily",
            kind=DataErrorKind.RATE_LIMITED,
        )
        event = monitor.events_recent()[0]
        self.assertEqual(event["event_type"], EVENT_FALLBACK)
        self.assertEqual(event["error_kind"], "rate_limited")


class ProviderRoutingTests(unittest.TestCase):
    def setUp(self):
        source_monitor.reset()
        source_monitor.configure(fail_threshold=3)
        self.provider = ap.AStockDataProvider()

    def tearDown(self):
        source_monitor.reset()

    def test_daily_provenance_records_fallback_attempts(self):
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline", return_value=None
        ), mock.patch.object(
            ap.AStockDataProvider, "_fetch_daily_tushare", return_value=_daily_df()
        ):
            result = self.provider.fetch_daily_data_with_meta(
                "000001", "20260101", "20260110", max_retries=0
            )
        self.assertIsNotNone(result.df)
        prov = result.provenance
        self.assertEqual(prov.source, "tushare")
        self.assertIsNone(prov.failure_kind)
        self.assertIsNone(prov.failure_reason)
        self.assertEqual(prov.attempted_sources, ["mootdx", "eastmoney", "tushare"])
        self.assertEqual([f["kind"] for f in prov.failures], ["unavailable", "no_data"])
        self.assertTrue(prov.notes)
        events = source_monitor.events_recent()
        fallback_events = [e for e in events if e["event_type"] == EVENT_FALLBACK]
        self.assertTrue(fallback_events)

    def test_daily_all_fail_sets_failure_kind_and_attempts(self):
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline", return_value=None
        ), mock.patch.object(
            ap.AStockDataProvider, "_fetch_daily_tushare", return_value=None
        ), mock.patch.multiple(
            "app.providers.astock_provider.settings",
            TUSHARE_ENABLED=False,
            TUSHARE_TOKEN="",
        ):
            result = self.provider.fetch_daily_data_with_meta(
                "000001", "20260101", "20260110", max_retries=0
            )
        self.assertIsNone(result.df)
        prov = result.provenance
        self.assertEqual(prov.failure_kind, "no_data")
        self.assertIn("无数据", prov.failure_reason)
        self.assertEqual(prov.attempted_sources, ["mootdx", "eastmoney", "tushare"])
        self.assertEqual(
            [f["kind"] for f in prov.failures],
            ["unavailable", "no_data", "not_configured"],
        )

    def test_daily_invalid_stops_before_tushare(self):
        tushare_mock = mock.Mock(return_value=_daily_df())
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline",
            side_effect=DataError(
                DataErrorKind.INVALID, "bad stock code", source="eastmoney"
            ),
        ), mock.patch.object(
            ap.AStockDataProvider, "_fetch_daily_tushare", tushare_mock
        ):
            result = self.provider.fetch_daily_data_with_meta(
                "000001", "20260101", "20260110", max_retries=0
            )
        self.assertIsNone(result.df)
        self.assertEqual(result.provenance.failure_kind, "invalid")
        self.assertEqual(result.provenance.attempted_sources, ["mootdx", "eastmoney"])
        tushare_mock.assert_not_called()

    def test_minute_success_attaches_route_attrs(self):
        df = _minute_df()
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline", return_value=None
        ), mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_tencent", return_value=df
        ):
            result = self.provider.fetch_minute_data(
                "000001",
                start_datetime="2026-09-30 09:00:00",
                end_datetime="2026-09-30 16:00:00",
                period="5",
            )
        self.assertIsNotNone(result)
        self.assertEqual(result.attrs["source"], "tencent")
        self.assertEqual(
            [f["kind"] for f in result.attrs["source_failures"]],
            ["unavailable", "no_data"],
        )
        self.assertTrue(result.attrs["source_notes"])

    def test_cyq_falls_back_to_mootdx_with_attrs(self):
        local = {
            "date": "2026-01-05",
            "profit_ratio": 0.5,
            "avg_cost": 10.0,
            "cost_90_low": 9.0,
            "cost_90_high": 11.0,
            "concentration_90": 0.2,
            "cost_70_low": 9.5,
            "cost_70_high": 10.5,
            "concentration_70": 0.1,
        }
        with mock.patch(
            "app.providers.astock_provider.eastmoney_cyq", return_value=None
        ), mock.patch.object(self.provider, "_compute_cyq_locally", return_value=local):
            df = self.provider.fetch_cyq_data("000001")
        self.assertIsNotNone(df)
        self.assertEqual(df.attrs["source"], "mootdx")
        self.assertEqual(df.attrs["source_failures"][0]["kind"], "no_data")

    def test_eastmoney_raise_errors_classifies_transport_failure(self):
        with mock.patch.object(
            ad, "_http_get_json", side_effect=urllib.error.URLError("down")
        ):
            with self.assertRaises(DataError) as ctx:
                ad.eastmoney_kline("000001", raise_errors=True)
            self.assertEqual(ctx.exception.kind, DataErrorKind.UNAVAILABLE)
            self.assertEqual(ctx.exception.source, "eastmoney")

            self.assertIsNone(ad.eastmoney_kline("000001"))


if __name__ == "__main__":
    unittest.main()
