import { describe, it, expect } from 'vitest'
import { formatOptionalNumber, orderedSummaryKeys, summaryMetricMeta } from './format'

describe('backtest format helpers', () => {
  it('maps known summary keys to Chinese labels', () => {
    expect(summaryMetricMeta('total_return')).toEqual({ label: '总收益', kind: 'pct' })
    expect(summaryMetricMeta('max_drawdown')).toEqual({ label: '最大回撤', kind: 'drawdown' })
    expect(summaryMetricMeta('unknown_key')).toEqual({ label: 'unknown_key', kind: 'text' })
  })

  it('orders summary keys and hides internal payload fields', () => {
    expect(
      orderedSummaryKeys({
        diagnostics: {},
        positions_snapshot: [],
        total_trades: 12,
        total_return: 0.1,
        sharpe: 1.2,
        custom_metric: 1,
      }),
    ).toEqual(['total_return', 'sharpe', 'total_trades', 'custom_metric'])
  })
})

describe('formatOptionalNumber', () => {
  it('returns dash for nullish and non-numeric values', () => {
    expect(formatOptionalNumber(null)).toBe('-')
    expect(formatOptionalNumber(undefined)).toBe('-')
    expect(formatOptionalNumber('')).toBe('-')
    expect(formatOptionalNumber('n/a')).toBe('-')
  })

  it('formats decimals and integers', () => {
    expect(formatOptionalNumber(1.2)).toBe('1.20')
    expect(formatOptionalNumber(0)).toBe('0.00')
    expect(formatOptionalNumber(12.6, 0)).toBe('13')
  })

  it('classifies count metrics as integers', () => {
    expect(summaryMetricMeta('total_trades').kind).toBe('integer')
    expect(summaryMetricMeta('max_drawdown_duration').kind).toBe('integer')
  })
})
