/**
 * 全站共享行情 store：合并订阅、自动去重、单定时器轮询 + SSE 增量推送。
 * 对应 TradingView Datafeed 的 subscribeBars 底层数据源。
 */
import { apiClient } from './apiClient'
import { getApiBaseUrl } from './api'

export interface Quote {
  name?: string
  price?: number
  last_close?: number
  open?: number
  change_amt?: number
  change_pct?: number
  high?: number
  low?: number
  amount_wan?: number
  turnover_pct?: number
  pe_ttm?: number
  amplitude_pct?: number
  mcap_yi?: number
  float_mcap_yi?: number
  pb?: number
  limit_up?: number
  limit_down?: number
  vol_ratio?: number
  pe_static?: number
  [key: string]: unknown
}

export interface QuoteSubscriptionOptions {
  intervalMs?: number
  sse?: boolean
}

type Listener = (quotes: Record<string, Quote>) => void

interface Subscription {
  codes: string[]
  listener: Listener
  intervalMs: number
  sse: boolean
}

const cache: Record<string, Quote> = {}
const subscriptions = new Set<Subscription>()
let pollTimer: ReturnType<typeof setInterval> | null = null
let pollIntervalMs = 15000
let inFlight = false
let eventSource: EventSource | null = null
let streamCodesKey = ''
let sseDisabledUntil = 0
let visibilityBound = false

export function mergeQuotes(
  previous: Record<string, Quote>,
  incoming: Record<string, Quote>,
): Record<string, Quote> {
  const next = { ...previous }
  for (const [code, quote] of Object.entries(incoming || {})) {
    next[code] = { ...(previous[code] || {}), ...quote }
  }
  return next
}

export function getCachedQuote(code: string): Quote | undefined {
  return cache[code]
}

export function pickQuotes(codes: string[]): Record<string, Quote> {
  const result: Record<string, Quote> = {}
  for (const code of codes) {
    if (cache[code]) result[code] = cache[code]
  }
  return result
}

function notify(): void {
  for (const sub of subscriptions) {
    sub.listener(pickQuotes(sub.codes))
  }
}

function allCodes(): string[] {
  const set = new Set<string>()
  for (const sub of subscriptions) {
    for (const code of sub.codes) set.add(code)
  }
  return Array.from(set).sort()
}

async function refresh(): Promise<void> {
  if (inFlight) return
  if (typeof document !== 'undefined' && document.hidden) return
  const codes = allCodes()
  if (codes.length === 0) return
  inFlight = true
  try {
    const resp = await apiClient.get('/stock/quotes', {
      params: { codes: codes.join(',') },
    })
    if (resp.data?.success && resp.data.quotes) {
      Object.assign(cache, mergeQuotes(cache, resp.data.quotes as Record<string, Quote>))
      notify()
    }
  } catch {
    /* silent: 下次轮询/SSE 重试 */
  } finally {
    inFlight = false
  }
}

function closeStream(): void {
  if (eventSource) {
    eventSource.close()
    eventSource = null
  }
  streamCodesKey = ''
}

function connectStream(): void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return
  if (typeof document !== 'undefined' && document.hidden) return
  if (Date.now() < sseDisabledUntil) return
  const codes = allCodes()
  const wantsSse = Array.from(subscriptions).some((s) => s.sse)
  if (!wantsSse || codes.length === 0) {
    closeStream()
    return
  }
  const key = codes.join(',')
  if (eventSource && streamCodesKey === key) return
  closeStream()
  streamCodesKey = key
  const es = new EventSource(`${getApiBaseUrl()}/api/stock/quotes/stream?codes=${encodeURIComponent(key)}`)
  eventSource = es
  es.addEventListener('quotes', (event) => {
    try {
      const payload = JSON.parse((event as MessageEvent).data)
      if (payload?.quotes) {
        Object.assign(cache, mergeQuotes(cache, payload.quotes as Record<string, Quote>))
        notify()
      }
    } catch {
      /* ignore malformed event */
    }
  })
  es.onerror = () => {
    sseDisabledUntil = Date.now() + 60000
    closeStream()
  }
}

function schedulePoll(): void {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  if (subscriptions.size === 0) return
  pollTimer = setInterval(() => {
    void refresh()
    connectStream()
  }, pollIntervalMs)
}

function handleVisibility(): void {
  if (typeof document === 'undefined') return
  if (document.hidden) {
    closeStream()
  } else {
    void refresh()
    connectStream()
  }
}

function bindVisibility(): void {
  if (visibilityBound || typeof document === 'undefined') return
  visibilityBound = true
  document.addEventListener('visibilitychange', handleVisibility)
}

export function subscribeQuotes(
  codes: string[],
  listener: Listener,
  options: QuoteSubscriptionOptions = {},
): () => void {
  const normalized = Array.from(new Set(codes.map((c) => String(c).trim()).filter(Boolean))).sort()
  const sub: Subscription = {
    codes: normalized,
    listener,
    intervalMs: options.intervalMs ?? 15000,
    sse: options.sse !== false,
  }
  subscriptions.add(sub)
  pollIntervalMs = Math.min(...Array.from(subscriptions).map((s) => s.intervalMs))
  bindVisibility()
  listener(pickQuotes(normalized))
  void refresh()
  connectStream()
  schedulePoll()

  return () => {
    subscriptions.delete(sub)
    if (subscriptions.size === 0) {
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
      closeStream()
    } else {
      pollIntervalMs = Math.min(...Array.from(subscriptions).map((s) => s.intervalMs))
      schedulePoll()
      connectStream()
    }
  }
}

/** 测试辅助：清空模块级状态。 */
export function resetQuoteStoreForTests(): void {
  subscriptions.clear()
  Object.keys(cache).forEach((key) => delete cache[key])
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  closeStream()
  sseDisabledUntil = 0
  inFlight = false
}
