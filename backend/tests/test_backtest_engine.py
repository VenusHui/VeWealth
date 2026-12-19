"""测试回测执行引擎的容错逻辑"""

from __future__ import annotations

import unittest

import pandas as pd

from app.services.backtest.costs import CostModel
from app.services.backtest.engine import run_portfolio


def _frame(opens: list[float], closes: list[float]) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "datetime": pd.date_range("2026-01-01", periods=len(opens), freq="D"),
            "open": opens,
            "close": closes,
            "high": [max(o, c) + 0.5 for o, c in zip(opens, closes)],
            "low": [min(o, c) - 0.5 for o, c in zip(opens, closes)],
            "volume": [1000.0] * len(opens),
        }
    )


def _orders(signal_date, symbol: str = "000001") -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                "trade_date": signal_date,
                "symbol": symbol,
                "position_size_pct": 1.0,
                "reason": "fixture",
            }
        ]
    )


class BacktestEngineFaultToleranceTests(unittest.TestCase):
    def test_zero_open_price_on_buy_execution_is_skipped(self):
        """次日开盘价为 0 时买入应被跳过并告警，而不是除零崩溃。"""
        df = _frame([10.0, 0.0, 11.0], [10.0, 10.0, 11.0])

        result = run_portfolio(
            {"000001": df},
            _orders(df.iloc[0]["datetime"]),
            initial_cash=100000.0,
            cost_model=CostModel(),
            default_position_size_pct=1.0,
        )

        self.assertEqual(result.trades, [])
        self.assertTrue(
            any("开盘价异常" in w for w in result.warnings),
            msg=f"expected zero-open warning, got {result.warnings}",
        )
        # 未成交，持仓与资金不变
        self.assertEqual(result.final_positions, [])
        self.assertEqual(result.equity_curve[-1]["equity"], 100000.0)

    def test_buy_signal_with_insufficient_cash_warns(self):
        """开盘价过高导致现金不足时应跳过并告警。"""
        df = _frame([1000.0, 1000.0, 1000.0], [1000.0, 1000.0, 1000.0])

        result = run_portfolio(
            {"000001": df},
            _orders(df.iloc[0]["datetime"]),
            initial_cash=100000.0,
            cost_model=CostModel(),
            default_position_size_pct=1.0,
        )

        self.assertEqual(result.trades, [])
        self.assertTrue(
            any("现金或仓位额度不足" in w for w in result.warnings),
            msg=f"expected insufficient-cash warning, got {result.warnings}",
        )
        self.assertEqual(result.final_positions, [])

    def test_normal_buy_execution_still_works(self):
        """容错逻辑不应破坏正常的买入路径。"""
        df = _frame([10.0, 10.0, 11.0], [10.0, 10.0, 11.0])

        result = run_portfolio(
            {"000001": df},
            _orders(df.iloc[0]["datetime"]),
            initial_cash=100000.0,
            cost_model=CostModel(),
            default_position_size_pct=1.0,
        )

        buys = [trade for trade in result.trades if trade["side"] == "buy"]
        self.assertEqual(len(buys), 1)
        self.assertGreater(result.final_positions[0]["shares"], 0)
        self.assertFalse(any("开盘价异常" in w for w in result.warnings))


if __name__ == "__main__":
    unittest.main()
