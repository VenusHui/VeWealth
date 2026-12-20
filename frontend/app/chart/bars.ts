/**
 * K 线 ↔ Bar 转换与时区处理（A 股统一按北京时间 UTC+8 展示）。
 */
import type { KlineDataPoint } from '../lib/depthChartUtils'

export interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export function klineDateTimeToUnix(datetime: string): number {
  return Math.floor(new Date(datetime.replace(' ', 'T') + '+08:00').getTime() / 1000)
}

export function klinesToBars(klines: KlineDataPoint[]): Bar[] {
  return klines
    .map((k) => ({
      time: klineDateTimeToUnix(k.datetime),
      open: k.open,
      high: k.high,
      low: k.low,
      close: k.close,
      volume: k.volume,
    }))
    .filter((bar) => Number.isFinite(bar.time))
    .sort((a, b) => a.time - b.time)
}

export function buildUpdatedBar(
  lastBar: Bar,
  price: number,
): Bar {
  return {
    ...lastBar,
    close: price,
    high: Math.max(lastBar.high, price),
    low: Math.min(lastBar.low, price),
  }
}

export function toBeijingTimeParts(unixSeconds: number): {
  month: string
  day: string
  hour: string
  minute: string
} {
  const d = new Date(unixSeconds * 1000)
  const hour = String((d.getUTCHours() + 8) % 24).padStart(2, '0')
  const minute = String(d.getUTCMinutes()).padStart(2, '0')
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return { month, day, hour, minute }
}

export interface LinePoint {
  time: number
  value: number
}

export function computeMAFromBars(bars: Bar[], period: number): LinePoint[] {
  if (period <= 0 || bars.length < period) return []
  const result: LinePoint[] = []
  let sum = 0
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close
    if (i >= period) sum -= bars[i - period].close
    if (i >= period - 1) result.push({ time: bars[i].time, value: sum / period })
  }
  return result
}

export function computeVWAPFromBars(bars: Bar[]): LinePoint[] {
  let cumVol = 0
  let cumVP = 0
  const result: LinePoint[] = []
  for (const bar of bars) {
    const typical = (bar.high + bar.low + bar.close) / 3
    cumVol += bar.volume
    cumVP += typical * bar.volume
    result.push({
      time: bar.time,
      value: cumVol > 0 ? cumVP / cumVol : bar.close,
    })
  }
  return result
}

export function barsToKlines(bars: Bar[]): KlineDataPoint[] {
  return bars.map((bar) => ({
    datetime: '',
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }))
}
