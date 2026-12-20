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

const PERIOD_SECONDS: Record<string, number> = {
  '1min': 60,
  '5min': 300,
  '15min': 900,
  '30min': 1800,
  '60min': 3600,
}

/** 计算当前时刻所属 K 线的时间戳（北京时间日线 / 分钟边界对齐）。 */
export function currentBarTime(period: string, nowMs: number = Date.now()): number {
  const shifted = new Date(nowMs + 8 * 3600 * 1000)
  if (period === 'daily') {
    const y = shifted.getUTCFullYear()
    const m = shifted.getUTCMonth()
    const d = shifted.getUTCDate()
    // 北京时间当日 00:00 对应的 UTC 秒（即前一日 16:00 UTC）
    return Math.floor(Date.UTC(y, m, d) / 1000) - 8 * 3600
  }
  const step = PERIOD_SECONDS[period] || 60
  const nowSec = Math.floor(nowMs / 1000)
  return Math.floor(nowSec / step) * step
}

/** 防止 quote 价格污染已收盘的历史 K 线：跨周期时开启一根新的实时 bar。 */
export function buildLiveBar(
  lastBar: Bar,
  price: number,
  period: string,
  nowMs: number = Date.now(),
): Bar {
  const barTime = currentBarTime(period, nowMs)
  if (barTime > lastBar.time) {
    return {
      time: barTime,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: 0,
    }
  }
  return buildUpdatedBar(lastBar, price)
}

export function toBeijingTimeParts(unixSeconds: number): {
  month: string
  day: string
  hour: string
  minute: string
} {
  // 先把 timestamp 平移到北京时间再读取所有字段，避免 UTC+8 跨日时日期仍取到前一天。
  const d = new Date((unixSeconds + 8 * 3600) * 1000)
  const hour = String(d.getUTCHours()).padStart(2, '0')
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
