import { describe, expect, it } from 'vitest'
import type { KlineDataPoint } from '../lib/depthChartUtils'
import {
  barsToKlines,
  buildUpdatedBar,
  computeMAFromBars,
  computeVWAPFromBars,
  klinesToBars,
  toBeijingTimeParts,
  type Bar,
} from './bars'
import { normalizePeriod, periodToApi } from './periods'

const klines: KlineDataPoint[] = [
  { datetime: '2024-01-01 09:30:00', open: 10, close: 10, high: 10, low: 10, volume: 100 },
  { datetime: '2024-01-02 09:30:00', open: 11, close: 11, high: 11, low: 11, volume: 100 },
  { datetime: '2024-01-03 09:30:00', open: 12, close: 12, high: 12, low: 12, volume: 200 },
]

describe('chart bars', () => {
  it('converts klines to unix bars sorted by time with Beijing timezone', () => {
    const bars = klinesToBars(klines)
    expect(bars).toHaveLength(3)
    expect(bars[0].time).toBe(1704072600)
    expect(bars.every((b, i) => i === 0 || b.time > bars[i - 1].time)).toBe(true)
    const parts = toBeijingTimeParts(bars[0].time)
    expect(parts).toEqual({ month: '01', day: '01', hour: '09', minute: '30' })
  })

  it('updates the last bar using realtime price while preserving OHLC bounds', () => {
    const bar: Bar = { time: 100, open: 10, high: 10.5, low: 9.8, close: 10.1, volume: 50 }
    expect(buildUpdatedBar(bar, 11).high).toBe(11)
    expect(buildUpdatedBar(bar, 11).close).toBe(11)
    expect(buildUpdatedBar(bar, 9).low).toBe(9)
  })

  it('computes MA / VWAP directly from unix bars', () => {
    const bars = klinesToBars(klines)
    expect(computeMAFromBars(bars, 3).map((p) => p.value)).toEqual([11])
    const vwap = computeVWAPFromBars(bars)
    expect(vwap).toHaveLength(3)
    expect(vwap[2].value).toBeCloseTo((10 * 100 + 11 * 100 + 12 * 200) / 400)
  })

  it('maps bars back to kline shape for volume profile computation', () => {
    const bars = klinesToBars(klines)
    const mapped = barsToKlines(bars)
    expect(mapped[1]).toMatchObject({ high: 11, low: 11, close: 11, volume: 100 })
  })

  it('normalizes period keys and maps to API values', () => {
    expect(normalizePeriod('15')).toBe('15min')
    expect(normalizePeriod('101')).toBe('daily')
    expect(normalizePeriod('unknown')).toBe('daily')
    expect(periodToApi('30min')).toBe('30')
  })
})
