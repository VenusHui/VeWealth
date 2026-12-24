"""候选生成多进程并行路径回归测试。"""

from __future__ import annotations

from datetime import date
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import pandas as pd

from app.core.config import settings
from app.services.backtest import service as service_module
from app.services.backtest.registry import STRATEGY_REGISTRY
from app.services.backtest.service import BacktestService

# 仅在主进程串行回退时递增；worker 子进程里的副本不会回传，用来断言取消后没有
# 误触发主进程串行补算。
_SERIAL_CALL_COUNT = 0


class _ParallelTestStrategy:
    strategy_id = "parallel_test_v1"
    name = "parallel test"
    description = "test only"
    min_history_bars = 0

    @classmethod
    def param_schema(cls):
        return []

    @classmethod
    def required_columns(cls):
        return {"datetime", "open", "close", "volume"}

    @classmethod
    def default_policy_profile(cls):
        return "vsd_v1_default"

    @staticmethod
    def generate_candidates(work: pd.DataFrame, params: dict) -> pd.DataFrame:
        global _SERIAL_CALL_COUNT
        _SERIAL_CALL_COUNT += 1
        symbol = str(work["symbol"].iloc[0])
        if params.get("raise_symbol") == symbol:
            raise ValueError("boom")
        # 用 symbol 末位区分信号强度，验证并行结果与串行完全一致且不串号。
        return pd.DataFrame(
            [
                {
                    "trade_date": work["datetime"].iloc[0],
                    "symbol": symbol,
                    "signal_strength": 0.5 + (int(symbol[-1]) % 5) / 10,
                    "reason": "parallel_test",
                }
            ]
        )


def _make_frame(symbol: str) -> pd.DataFrame:
    base = 10.0 + int(symbol[-1]) * 0.1
    return pd.DataFrame(
        {
            "datetime": pd.date_range("2026-01-05", periods=6, freq="B"),
            "open": [base + i * 0.01 for i in range(6)],
            "close": [base + i * 0.01 for i in range(6)],
            "volume": [1000.0] * 6,
        }
    )


def _make_request(strategy_params: dict | None = None) -> SimpleNamespace:
    params = {"top_k_per_day": 2, "position_size_pct": 0.2, "hold_days": 1}
    if strategy_params:
        params.update(strategy_params)
    return SimpleNamespace(
        strategy_id=_ParallelTestStrategy.strategy_id,
        strategy_params=params,
        mode="strategy_select",
        symbols=[],
        pool_symbols=[],
        universe_type="custom",
        start_date=date(2026, 1, 5),
        end_date=date(2026, 1, 12),
        initial_cash=100_000.0,
        cost_config=SimpleNamespace(
            model_dump=lambda: {
                "commission_rate": 0.0,
                "min_commission": 0.0,
                "stamp_tax_rate": 0.0,
                "slippage_rate": 0.0,
            }
        ),
    )


def _run(
    workers: int,
    *,
    symbols: list[str] | None = None,
    strategy_params: dict | None = None,
    fetch_errors: set[str] | None = None,
    progress_callback=None,
    patch_context=None,
):
    symbols = symbols or [f"00000{i}" for i in range(1, 9)]
    frames = {symbol: _make_frame(symbol) for symbol in symbols}
    fetch_errors = fetch_errors or set()

    def fake_fetch(self, symbol, **kwargs):
        if symbol in fetch_errors:
            raise ValueError("fetch fail")
        return frames[symbol].copy(), "2026-01-05"

    svc = BacktestService()
    with patch.dict(
        STRATEGY_REGISTRY,
        {_ParallelTestStrategy.strategy_id: _ParallelTestStrategy},
        clear=False,
    ), patch.object(settings, "BACKTEST_SCAN_WORKERS", workers), patch.object(
        BacktestService, "_fetch_daily_with_warmup", fake_fetch
    ):
        if patch_context is not None:
            with patch_context:
                return svc._run_unified_portfolio(
                    request=_make_request(strategy_params),
                    symbols=symbols,
                    strategy=_ParallelTestStrategy(),
                    progress_callback=progress_callback,
                    db=None,
                    include_diagnostics=True,
                    universe_filter={"boards": ["main"], "exclude_st": True},
                )
        return svc._run_unified_portfolio(
            request=_make_request(strategy_params),
            symbols=symbols,
            strategy=_ParallelTestStrategy(),
            progress_callback=progress_callback,
            db=None,
            include_diagnostics=True,
            universe_filter={"boards": ["main"], "exclude_st": True},
        )


class ParallelScanTests(unittest.TestCase):
    def tearDown(self):
        self.assertEqual(service_module._SCAN_ACTIVE_WORKERS, 0)

    def test_parallel_scan_matches_serial_output(self):
        serial = _run(workers=1)
        parallel = _run(workers=4)
        self.assertEqual(parallel["trades"], serial["trades"])
        self.assertEqual(parallel["equity_curve"], serial["equity_curve"])
        self.assertEqual(
            parallel["diagnostics"]["candidate_count"],
            serial["diagnostics"]["candidate_count"],
        )
        self.assertEqual(parallel["diagnostics"]["candidate_count"], 8)
        self.assertEqual(parallel["warnings"], serial["warnings"])

    def test_parallel_warning_order_matches_serial_on_mixed_failures(self):
        symbols = [f"00000{i}" for i in range(1, 7)]
        kwargs = dict(
            symbols=symbols,
            strategy_params={"raise_symbol": "000002"},
            fetch_errors={"000004"},
        )
        serial = _run(workers=1, **kwargs)
        parallel = _run(workers=4, **kwargs)
        self.assertEqual(parallel["warnings"], serial["warnings"])
        self.assertTrue(
            any("000002: 策略生成候选失败(boom)" in w for w in parallel["warnings"])
        )
        self.assertTrue(
            any("000004: 获取行情失败(fetch fail)" in w for w in parallel["warnings"])
        )
        self.assertEqual(
            parallel["diagnostics"]["candidate_count"],
            serial["diagnostics"]["candidate_count"],
        )

    def test_pool_init_failure_falls_back_to_serial(self):
        class _FailingContext:
            def get_start_method(self):
                return "spawn"

            def Pool(self, *args, **kwargs):
                raise RuntimeError("pool init failed")

        serial = _run(workers=1)
        parallel = _run(
            workers=4,
            patch_context=patch.object(
                service_module, "_get_scan_mp_context", return_value=_FailingContext()
            ),
        )
        self.assertEqual(parallel["trades"], serial["trades"])
        self.assertEqual(parallel["warnings"], serial["warnings"])

    def test_cancel_callback_releases_worker_budget(self):
        calls = 0

        def cancel_on_second(update):
            nonlocal calls
            calls += 1
            if calls >= 2:
                raise RuntimeError("任务已取消")

        with self.assertRaisesRegex(RuntimeError, "任务已取消"):
            _run(workers=4, progress_callback=cancel_on_second)
        self.assertEqual(service_module._SCAN_ACTIVE_WORKERS, 0)

    def test_cancel_during_drain_does_not_trigger_serial_fallback(self):
        global _SERIAL_CALL_COUNT
        _SERIAL_CALL_COUNT = 0
        calls = 0

        def cancel_on_ninth(update):
            nonlocal calls
            calls += 1
            if calls >= 9:
                raise RuntimeError("任务已取消")

        symbols = [f"00000{i}" for i in range(1, 9)]
        with self.assertRaisesRegex(RuntimeError, "任务已取消"):
            _run(workers=4, symbols=symbols, progress_callback=cancel_on_ninth)
        self.assertEqual(_SERIAL_CALL_COUNT, 0)
        self.assertEqual(service_module._SCAN_ACTIVE_WORKERS, 0)

    def test_resolve_scan_workers_auto_and_clamp(self):
        svc = BacktestService()
        with patch.dict(
            STRATEGY_REGISTRY,
            {_ParallelTestStrategy.strategy_id: _ParallelTestStrategy},
            clear=False,
        ), patch.object(
            service_module, "_detect_cpu_budget", return_value=8
        ), patch.object(
            settings, "BACKTEST_SCAN_WORKERS", 0
        ):
            strategy = _ParallelTestStrategy()
            self.assertEqual(
                svc._resolve_scan_workers(
                    10, _ParallelTestStrategy.strategy_id, strategy
                ),
                7,
            )
            self.assertEqual(
                svc._resolve_scan_workers(
                    4, _ParallelTestStrategy.strategy_id, strategy
                ),
                4,
            )
            self.assertEqual(
                svc._resolve_scan_workers(
                    3, _ParallelTestStrategy.strategy_id, strategy
                ),
                1,
            )
        with patch.object(settings, "BACKTEST_SCAN_WORKERS", 1):
            self.assertEqual(
                svc._resolve_scan_workers(
                    10, _ParallelTestStrategy.strategy_id, _ParallelTestStrategy()
                ),
                1,
            )
        with patch.object(settings, "BACKTEST_SCAN_WORKERS", 4):
            self.assertEqual(
                svc._resolve_scan_workers(8, "missing_strategy", object()),
                1,
            )


if __name__ == "__main__":
    unittest.main()
