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

    def test_source_failure_not_masked_by_no_data(self):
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
        # 混合了源侧失败时不能把整条链路报成「市场无数据」，取最后一个非 NO_DATA 失败
        self.assertEqual(result.kind, DataErrorKind.NOT_CONFIGURED)
        self.assertNotEqual(result.kind, DataErrorKind.NO_DATA)
        self.assertIn("不可用", result.failure_reason())
        self.assertNotIn("全部数据源无数据", result.failure_reason())
        self.assertEqual(result.attempted_sources, ["mootdx", "eastmoney", "tushare"])
        self.assertEqual(len(result.failures), 3)

    def test_all_no_data_yields_no_data(self):
        def fail(source):
            def handler():
                raise DataError(DataErrorKind.NO_DATA, "empty", source=source)

            return handler

        result = route(
            DataCapability.DAILY,
            {
                "mootdx": fail("mootdx"),
                "eastmoney": fail("eastmoney"),
                "tushare": fail("tushare"),
            },
        )
        self.assertFalse(result.ok)
        self.assertEqual(result.kind, DataErrorKind.NO_DATA)
        self.assertIn("无数据", result.failure_reason())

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
        self.assertEqual(prov.failure_kind, "not_configured")
        self.assertNotEqual(prov.failure_kind, "no_data")
        self.assertIn("不可用", prov.failure_reason)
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

    def test_daily_tushare_configured_request_failure_is_not_no_data(self):
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline",
            side_effect=DataError(
                DataErrorKind.UNAVAILABLE, "eastmoney down", source="eastmoney"
            ),
        ), mock.patch.multiple(
            "app.providers.astock_provider.settings",
            TUSHARE_ENABLED=True,
            TUSHARE_TOKEN="test-token",
            TUSHARE_RETRY_TIMES=0,
        ), mock.patch.object(
            ap, "ts"
        ) as mock_ts, mock.patch.object(
            ap.time, "sleep"
        ):
            mock_ts.pro_bar.side_effect = RuntimeError("network boom")
            result = self.provider.fetch_daily_data_with_meta(
                "000001", "20260101", "20260110", max_retries=0
            )
        self.assertIsNone(result.df)
        prov = result.provenance
        self.assertNotEqual(prov.failure_kind, "no_data")
        self.assertEqual(prov.failure_kind, "unavailable")
        self.assertEqual(prov.failures[-1]["source"], "tushare")
        self.assertEqual(prov.failures[-1]["kind"], "unavailable")
        self.assertEqual(prov.attempted_sources, ["mootdx", "eastmoney", "tushare"])

    def test_fetch_daily_tushare_raise_errors_classifies_empty_and_failures(self):
        with mock.patch.multiple(
            "app.providers.astock_provider.settings",
            TUSHARE_ENABLED=True,
            TUSHARE_TOKEN="test-token",
        ), mock.patch.object(ap, "ts") as mock_ts, mock.patch.object(ap.time, "sleep"):
            mock_ts.pro_bar.return_value = pd.DataFrame()
            with self.assertRaises(DataError) as empty_ctx:
                self.provider._fetch_daily_tushare(
                    "000001", "20260101", "20260110", "qfq", 0, raise_errors=True
                )
            self.assertEqual(empty_ctx.exception.kind, DataErrorKind.NO_DATA)

            mock_ts.pro_bar.side_effect = RuntimeError(
                "抱歉，您每分钟最多访问该接口1次"
            )
            with self.assertRaises(DataError) as rate_ctx:
                self.provider._fetch_daily_tushare(
                    "000001", "20260101", "20260110", "qfq", 0, raise_errors=True
                )
            self.assertEqual(rate_ctx.exception.kind, DataErrorKind.RATE_LIMITED)

            mock_ts.pro_bar.side_effect = RuntimeError("invalid token")
            with self.assertRaises(DataError) as auth_ctx:
                self.provider._fetch_daily_tushare(
                    "000001", "20260101", "20260110", "qfq", 0, raise_errors=True
                )
            self.assertEqual(auth_ctx.exception.kind, DataErrorKind.REJECTED)

        with mock.patch.multiple(
            "app.providers.astock_provider.settings",
            TUSHARE_ENABLED=False,
            TUSHARE_TOKEN="",
        ):
            with self.assertRaises(DataError) as cfg_ctx:
                self.provider._fetch_daily_tushare(
                    "000001", "20260101", "20260110", "qfq", 0, raise_errors=True
                )
            self.assertEqual(cfg_ctx.exception.kind, DataErrorKind.NOT_CONFIGURED)

    def test_fetch_daily_tushare_empty_and_non_retryable_do_not_retry(self):
        with mock.patch.multiple(
            "app.providers.astock_provider.settings",
            TUSHARE_ENABLED=True,
            TUSHARE_TOKEN="test-token",
        ), mock.patch.object(ap, "ts") as mock_ts, mock.patch.object(
            ap._tushare_daily_rate_limiter, "acquire"
        ), mock.patch.object(
            ap.time, "sleep"
        ) as sleep:
            mock_ts.pro_bar.return_value = pd.DataFrame()
            with self.assertRaises(DataError) as empty_ctx:
                self.provider._fetch_daily_tushare(
                    "000001", "20260101", "20260110", "qfq", 2, raise_errors=True
                )
            self.assertEqual(empty_ctx.exception.kind, DataErrorKind.NO_DATA)
            self.assertEqual(mock_ts.pro_bar.call_count, 1)
            sleep.assert_not_called()

            mock_ts.pro_bar.reset_mock()
            mock_ts.pro_bar.side_effect = RuntimeError("invalid token")
            with self.assertRaises(DataError) as auth_ctx:
                self.provider._fetch_daily_tushare(
                    "000001", "20260101", "20260110", "qfq", 2, raise_errors=True
                )
            self.assertEqual(auth_ctx.exception.kind, DataErrorKind.REJECTED)
            self.assertEqual(mock_ts.pro_bar.call_count, 1)
            sleep.assert_not_called()

    def test_try_tushare_outer_exception_uses_tushare_classification(self):
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline", return_value=None
        ), mock.patch.object(
            ap.AStockDataProvider,
            "_fetch_daily_tushare",
            side_effect=RuntimeError("抱歉，您每分钟最多访问该接口1次"),
        ):
            result = self.provider.fetch_daily_data_with_meta(
                "000001", "20260101", "20260110", max_retries=0
            )
        self.assertIsNone(result.df)
        self.assertEqual(result.provenance.failure_kind, "rate_limited")
        self.assertEqual(result.provenance.failures[-1]["kind"], "rate_limited")

    def test_daily_retry_gating_by_error_kind(self):
        for retryable in (
            TimeoutError("timeout"),
            DataError(DataErrorKind.RATE_LIMITED, "429", source="eastmoney"),
        ):
            with mock.patch.object(
                ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
            ), mock.patch(
                "app.providers.astock_provider.eastmoney_kline",
                side_effect=[retryable, _daily_df()],
            ) as em, mock.patch.object(
                ap.time, "sleep"
            ) as sleep:
                result = self.provider.fetch_daily_data_with_meta(
                    "000001", "20260101", "20260110", max_retries=1
                )
            self.assertEqual(result.provenance.source, "eastmoney")
            self.assertEqual(em.call_count, 2)
            self.assertTrue(sleep.called)

        for non_retryable in (
            DataError(DataErrorKind.NO_DATA, "empty", source="eastmoney"),
            DataError(DataErrorKind.REJECTED, "403", source="eastmoney"),
        ):
            with mock.patch.object(
                ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
            ), mock.patch(
                "app.providers.astock_provider.eastmoney_kline",
                side_effect=[non_retryable, _daily_df()],
            ) as em, mock.patch.object(
                ap.AStockDataProvider, "_fetch_daily_tushare", return_value=_daily_df()
            ), mock.patch.object(
                ap.time, "sleep"
            ) as sleep:
                result = self.provider.fetch_daily_data_with_meta(
                    "000001", "20260101", "20260110", max_retries=2
                )
            self.assertEqual(result.provenance.source, "tushare")
            self.assertEqual(em.call_count, 1)
            sleep.assert_not_called()

    def test_minute_retry_gating_by_error_kind(self):
        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline",
            side_effect=[TimeoutError("timeout"), _minute_df()],
        ) as em, mock.patch.object(
            ap.time, "sleep"
        ):
            result = self.provider.fetch_minute_data(
                "000001",
                start_datetime="2026-09-30 09:00:00",
                end_datetime="2026-09-30 16:00:00",
                period="5",
            )
        self.assertIsNotNone(result)
        self.assertEqual(result.attrs["source"], "eastmoney")
        self.assertEqual(em.call_count, 2)

        with mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_mootdx", return_value=None
        ), mock.patch(
            "app.providers.astock_provider.eastmoney_kline",
            side_effect=[
                DataError(DataErrorKind.NO_DATA, "empty", source="eastmoney"),
                _minute_df(),
            ],
        ) as em, mock.patch.object(
            ap.AStockDataProvider, "_fetch_kline_tencent", return_value=_minute_df()
        ), mock.patch.object(
            ap.time, "sleep"
        ) as sleep:
            result = self.provider.fetch_minute_data(
                "000001",
                start_datetime="2026-09-30 09:00:00",
                end_datetime="2026-09-30 16:00:00",
                period="5",
            )
        self.assertIsNotNone(result)
        self.assertEqual(result.attrs["source"], "tencent")
        self.assertEqual(em.call_count, 1)
        sleep.assert_not_called()

    def test_tencent_minute_request_error_is_classified_not_empty(self):
        with mock.patch.object(
            ad.urllib.request, "urlopen", side_effect=OSError("network down")
        ):
            bars = ad.tencent_minute_bars("000001", "m5", _record=False)
        self.assertIsNotNone(bars.error)
        self.assertEqual(bars.error.kind, DataErrorKind.UNAVAILABLE)

        with mock.patch.object(
            ap,
            "tencent_minute_bars",
            return_value=ad.TencentMinuteBars(
                error=DataError(DataErrorKind.RATE_LIMITED, "429", source="tencent")
            ),
        ):
            with self.assertRaises(DataError) as ctx:
                self.provider._fetch_kline_tencent(
                    "000001", period="5", start_date="", end_date="", count=10
                )
        self.assertEqual(ctx.exception.kind, DataErrorKind.RATE_LIMITED)

    def test_eastmoney_rc_error_is_classified(self):
        with mock.patch.object(
            ad, "_http_get_json", return_value={"rc": 102, "data": None}
        ):
            with self.assertRaises(DataError) as kline_ctx:
                ad.eastmoney_kline("000001", raise_errors=True)
            self.assertEqual(kline_ctx.exception.kind, DataErrorKind.UNAVAILABLE)
            self.assertEqual(kline_ctx.exception.details["rc"], 102)
            self.assertIsNone(ad.eastmoney_kline("000001"))

            with self.assertRaises(DataError) as trends_ctx:
                ad.eastmoney_trends2("000001", raise_errors=True)
            self.assertEqual(trends_ctx.exception.kind, DataErrorKind.UNAVAILABLE)
            self.assertIsNone(ad.eastmoney_trends2("000001"))

    def test_eastmoney_all_stocks_raise_errors_classifies_transport_failure(self):
        ad._all_stocks_cache = None
        try:
            with mock.patch.object(
                ad, "_http_get_json", side_effect=OSError("network down")
            ):
                with self.assertRaises(DataError) as ctx:
                    ad.eastmoney_all_stocks(raise_errors=True)
            self.assertEqual(ctx.exception.kind, DataErrorKind.UNAVAILABLE)
        finally:
            ad._all_stocks_cache = None

    def test_eastmoney_cyq_raise_errors_classifies_transport_failure(self):
        with mock.patch.object(
            ad, "_http_get_json", side_effect=OSError("network down")
        ):
            with self.assertRaises(DataError) as ctx:
                ad.eastmoney_cyq("000001", raise_errors=True)
        self.assertEqual(ctx.exception.kind, DataErrorKind.UNAVAILABLE)

    def test_eastmoney_raise_errors_classifies_transport_failure(self):
        with mock.patch.object(
            ad, "_http_get_json", side_effect=urllib.error.URLError("down")
        ):
            with self.assertRaises(DataError) as ctx:
                ad.eastmoney_kline("000001", raise_errors=True)
            self.assertEqual(ctx.exception.kind, DataErrorKind.UNAVAILABLE)
            self.assertEqual(ctx.exception.source, "eastmoney")

            self.assertIsNone(ad.eastmoney_kline("000001"))


class StockServiceFallbackTests(unittest.TestCase):
    def setUp(self):
        from app.services.stock_service import StockService

        self.service = StockService()
        self.service.provider = mock.Mock()

    def test_data_error_preserves_source_kind_and_attempts(self):
        self.service.provider.fetch_daily_data_with_meta.side_effect = DataError(
            DataErrorKind.RATE_LIMITED, "429 from eastmoney", source="eastmoney"
        )
        result = self.service.get_daily_data_with_meta(
            "000001", "2026-01-01", "2026-01-10"
        )
        self.assertTrue(result.df.empty)
        prov = result.provenance
        self.assertEqual(prov.failure_kind, "rate_limited")
        self.assertEqual(prov.failure_reason, "429 from eastmoney")
        self.assertEqual(prov.attempted_sources, ["eastmoney"])
        self.assertEqual(prov.failures[0]["source"], "eastmoney")
        self.assertEqual(prov.failures[0]["kind"], "rate_limited")

    def test_generic_exception_uses_provider_source(self):
        self.service.provider.fetch_daily_data_with_meta.side_effect = RuntimeError(
            "boom"
        )
        result = self.service.get_daily_data_with_meta(
            "000001", "2026-01-01", "2026-01-10"
        )
        prov = result.provenance
        self.assertEqual(prov.failure_kind, "unavailable")
        self.assertEqual(prov.attempted_sources, ["provider"])
        self.assertEqual(prov.failures[0]["source"], "provider")
        self.assertEqual(prov.failure_reason, "boom")


if __name__ == "__main__":
    unittest.main()
