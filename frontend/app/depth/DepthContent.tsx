'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  Alert,
  Button,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Select,
  Spin,
  Tag,
  Tooltip,
  message,
} from 'antd'
import DepthToolbar from '../components/DepthToolbar'
import DepthStatistics from '../components/DepthStatistics'
import { EmptyState, InfoPill, MetricCard, SurfaceCard } from '../components/ui-shell'
import { formatPct, marketClassByValue } from '../lib/marketColors'
import { isAuthenticated } from '../lib/auth'
import { apiGet, getApiErrorMessage } from '../lib/apiClient'
import { usePersistentState } from '../lib/persistentState'
import { useQuotes } from '../lib/useQuotes'
import type { Quote } from '../lib/quoteStore'
import {
  ALERT_CONDITIONS,
  conditionThresholdKind,
  createAlertRule,
  fetchAlertRules,
  ruleToAlertLevel,
  type AlertCondition,
  type AlertRule,
} from '../lib/alertRules'
import { createVeWealthDatafeed } from '../chart/datafeed/vewealthDatafeed'
import { normalizePeriod, type PeriodKey } from '../chart/periods'
import type { StockSearchResult } from '../chart/types'
import type { TradingChartHandle } from '../chart/TradingChart'
import {
  GMM_DEFAULT_MAX_COMPONENTS,
  GMM_DEFAULT_THRESHOLD,
  MA_DEFAULT_PERIODS,
  VOLUME_PROFILE_DEFAULT_BINS,
  loadStudySpecs,
} from '../chart/studies/registry'
import type {
  CyqInfo,
  KlineDataPoint,
  VolumeProfileData,
} from '../lib/depthChartUtils'

const TradingChart = dynamic(
  () => import('../chart/TradingChart'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[520px] items-center justify-center">
        <Spin tip="图表加载中..." />
      </div>
    ),
  },
) as unknown as typeof import('../chart/TradingChart').default

interface WorkspaceLayout {
  period: PeriodKey
  adjust: string
  showMA: boolean
  showVWAP: boolean
  showVolumeProfile: boolean
  showGMM: boolean
  showCYQ: boolean
  sidebarCollapsed: boolean
  gmmThreshold?: number
  maPeriods?: number[]
  vpBins?: number
  gmmMaxComponents?: number
}

const LAYOUT_STORAGE_KEY = 'vewealth_workspace_layout_v2'
const RECENT_SYMBOLS_KEY = 'vewealth_recent_symbols'
const MAX_RECENT = 8

const DEFAULT_LAYOUT: WorkspaceLayout = {
  period: 'daily',
  adjust: 'qfq',
  showMA: true,
  showVWAP: true,
  showVolumeProfile: true,
  showGMM: false,
  showCYQ: false,
  sidebarCollapsed: false,
}

interface WatchItem {
  id: number
  stock_code: string
  stock_name?: string | null
  current_price?: number | null
  change_pct?: number | null
  gmm_signal?: string | null
}

interface RecentSymbol {
  code: string
  name: string
}

function optionalNumber(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

export default function DepthContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const datafeed = useMemo(() => createVeWealthDatafeed(), [])

  const [layout, setLayout, hydrated] = usePersistentState<WorkspaceLayout>(
    LAYOUT_STORAGE_KEY,
    DEFAULT_LAYOUT,
  )
  const [recentSymbols, setRecentSymbols] = usePersistentState<RecentSymbol[]>(
    RECENT_SYMBOLS_KEY,
    [],
  )

  // URL is the source of truth for symbol / period / adjust.
  const codeParam = searchParams.get('code') || ''
  const stockCode = /^\d{6}$/.test(codeParam) ? codeParam : ''
  const urlPeriod = searchParams.get('period')
  const period = normalizePeriod(urlPeriod ?? (hydrated ? layout.period : DEFAULT_LAYOUT.period))
  const urlAdjust = searchParams.has('adjust') ? searchParams.get('adjust') : null
  const adjust = urlAdjust ?? (hydrated ? layout.adjust : DEFAULT_LAYOUT.adjust)

  const showMA = layout.showMA
  const showVWAP = layout.showVWAP
  const showVolumeProfile = layout.showVolumeProfile
  const showGMM = layout.showGMM
  const showCYQ = layout.showCYQ

  const [specDefaults, setSpecDefaults] = useState({
    gmmThreshold: GMM_DEFAULT_THRESHOLD,
    maPeriods: MA_DEFAULT_PERIODS,
    vpBins: VOLUME_PROFILE_DEFAULT_BINS,
    gmmMaxComponents: GMM_DEFAULT_MAX_COMPONENTS,
  })
  const gmmThreshold = layout.gmmThreshold ?? specDefaults.gmmThreshold
  const maPeriods = layout.maPeriods ?? specDefaults.maPeriods
  const vpBins = layout.vpBins ?? specDefaults.vpBins
  const gmmMaxComponents = layout.gmmMaxComponents ?? specDefaults.gmmMaxComponents

  useEffect(() => {
    let active = true
    loadStudySpecs().then((specs) => {
      if (!active) return
      const pick = (id: string, key: string, fallback: number) => {
        const spec = specs.find((s) => s.id === id)
        const param = spec?.params.find((p) => p.key === key)
        const value = Number(param?.default)
        return Number.isFinite(value) ? value : fallback
      }
      const maSpec = specs.find((s) => s.id === 'ma')
      const periods = maSpec?.params.find((p) => p.key === 'periods')?.default
      setSpecDefaults({
        gmmThreshold: pick('gmm', 'threshold', GMM_DEFAULT_THRESHOLD),
        maPeriods: Array.isArray(periods) ? (periods as number[]) : MA_DEFAULT_PERIODS,
        vpBins: pick('volume_profile', 'bins', VOLUME_PROFILE_DEFAULT_BINS),
        gmmMaxComponents: pick('gmm', 'max_components', GMM_DEFAULT_MAX_COMPONENTS),
      })
    })
    return () => {
      active = false
    }
  }, [])

  const updateUrl = useCallback(
    (next: { code?: string; period?: PeriodKey; adjust?: string }) => {
      const params = new URLSearchParams(searchParams.toString())
      if (next.code !== undefined) {
        if (next.code) params.set('code', next.code)
        else params.delete('code')
      }
      if (next.period !== undefined) params.set('period', next.period)
      if (next.adjust !== undefined) params.set('adjust', next.adjust)
      router.replace(`/depth?${params.toString()}`, { scroll: false })
    },
    [router, searchParams],
  )

  // ---------- Symbol search ----------
  const [searchKeyword, setSearchKeyword] = useState('')
  const [searchResults, setSearchResults] = useState<StockSearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [showSearchResults, setShowSearchResults] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  // 视口放大到桌面宽度时自动关闭移动端自选抽屉
  useEffect(() => {
    if (!mobileSidebarOpen) return
    const media = window.matchMedia('(min-width: 1024px)')
    const handleChange = () => {
      if (media.matches) setMobileSidebarOpen(false)
    }
    if (media.matches) {
      setMobileSidebarOpen(false)
      return
    }
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [mobileSidebarOpen])

  const saveRecentSymbol = useCallback(
    (code: string, name: string) => {
      setRecentSymbols((prev) => {
        const filtered = prev.filter((item) => item.code !== code)
        return [{ code, name: name || code }, ...filtered].slice(0, MAX_RECENT)
      })
    },
    [setRecentSymbols],
  )

  const handleSelectSymbol = useCallback(
    (code: string, name?: string) => {
      updateUrl({ code })
      setSearchKeyword('')
      setSearchResults([])
      setShowSearchResults(false)
      if (name) saveRecentSymbol(code, name)
    },
    [updateUrl, saveRecentSymbol],
  )

  const handleSearch = useCallback(
    async (keyword?: string) => {
      const kw = (keyword ?? searchKeyword).trim()
      if (!kw) {
        setSearchResults([])
        setShowSearchResults(false)
        return
      }
      try {
        setSearchLoading(true)
        const results = await datafeed.searchSymbols(kw)
        setSearchResults(results)
        setShowSearchResults(true)
      } catch {
        setSearchResults([])
      } finally {
        setSearchLoading(false)
      }
    },
    [datafeed, searchKeyword],
  )

  const handleUnifiedInput = useCallback(() => {
    const kw = searchKeyword.trim()
    if (!kw) return
    if (/^\d{6}$/.test(kw)) {
      handleSelectSymbol(kw)
    } else {
      void handleSearch(kw)
    }
  }, [handleSearch, handleSelectSymbol, searchKeyword])

  // ---------- Watchlist sidebar ----------
  const [watchlist, setWatchlist] = useState<WatchItem[]>([])
  const refreshWatchlist = useCallback(async () => {
    if (!isAuthenticated()) {
      setWatchlist([])
      return
    }
    try {
      const resp = await apiGet<{ success: boolean; data?: WatchItem[] }>('/watchlist')
      if (resp.success) setWatchlist(resp.data || [])
    } catch {
      /* sidebar is best-effort */
    }
  }, [])

  useEffect(() => {
    void refreshWatchlist()
  }, [refreshWatchlist])

  const watchCodes = useMemo(() => watchlist.map((item) => item.stock_code), [watchlist])
  const watchQuotes = useQuotes(watchCodes, 30000)

  // ---------- Chart data ----------
  const [klines, setKlines] = useState<KlineDataPoint[]>([])
  const [volumeProfile, setVolumeProfile] = useState<VolumeProfileData | null>(null)
  const [cyqInfo, setCyqInfo] = useState<CyqInfo | null>(null)
  const [stockInfo, setStockInfo] = useState<import('../chart/types').StockInfo | null>(null)
  const [initialQuote, setInitialQuote] = useState<Quote | null>(null)
  const [stockNameState, setStockNameState] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [totalOffset, setTotalOffset] = useState(0)
  const [hasMore, setHasMore] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [cyqLoading, setCyqLoading] = useState(false)
  const [cyqError, setCyqError] = useState('')
  const [crosshairPrice, setCrosshairPrice] = useState<number | null>(null)

  const chartRef = useRef<TradingChartHandle | null>(null)
  const datasetKey = `${stockCode}|${period}|${adjust}`
  const datasetKeyRef = useRef(datasetKey)
  datasetKeyRef.current = datasetKey
  const loadingMoreRef = useRef(false)
  const requestSeqRef = useRef(0)

  // Live quote via shared store (SSE + polling fallback); merges with initial snapshot.
  const liveQuotes = useQuotes(stockCode ? [stockCode] : [], 15000)
  const liveQuote = stockCode ? liveQuotes[stockCode] : undefined
  const tencentQuote = useMemo<Quote | null>(
    () => (liveQuote ? { ...(initialQuote || {}), ...liveQuote } : initialQuote),
    [liveQuote, initialQuote],
  )
  const stockName = tencentQuote?.name || stockNameState || stockCode

  useEffect(() => {
    if (!stockCode) {
      setKlines([])
      setVolumeProfile(null)
      setStockInfo(null)
      setInitialQuote(null)
      setStockNameState('')
      setError('')
      setLoading(false)
      return
    }
    const seq = ++requestSeqRef.current
    loadingMoreRef.current = false
    setLoadingMore(false)
    setTotalOffset(0)
    setHasMore(true)
    setLoading(true)
    setError('')
    setKlines([])
    setVolumeProfile(null)
    datafeed
      .getDepth(stockCode, period, adjust)
      .then((resp) => {
        if (seq !== requestSeqRef.current) return
        if (!resp.success) {
          setError('获取数据失败')
          return
        }
        const nextKlines = resp.klines || []
        setKlines(nextKlines)
        setVolumeProfile(resp.volume_profile || null)
        setStockInfo(resp.stock_info || null)
        setInitialQuote(resp.tencent_quote || null)
        const name = resp.tencent_quote?.name || resp.stock_info?.name || ''
        if (name) {
          setStockNameState(name)
          saveRecentSymbol(stockCode, name)
        }
        if (nextKlines.length === 0) {
          setError('当前数据源暂未返回 K 线，请稍后重试或切换周期')
        }
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return
        setError(getApiErrorMessage(err, '获取数据失败'))
        setKlines([])
        setVolumeProfile(null)
      })
      .finally(() => {
        if (seq === requestSeqRef.current) setLoading(false)
      })
    return () => {
      requestSeqRef.current += 1
    }
  }, [stockCode, period, adjust, datafeed, saveRecentSymbol])

  // Realtime last-bar updates through Datafeed subscribeBars (quote store).
  useEffect(() => {
    if (!stockCode) return
    return datafeed.subscribeBars({
      symbol: stockCode,
      period,
      adjust,
      getLastBar: () => chartRef.current?.getLastBar() ?? null,
      onBar: (bar) => chartRef.current?.updateLastBar(bar),
    })
  }, [stockCode, period, adjust, datafeed])

  // CYQ is slow upstream; fetch only when pane is requested.
  useEffect(() => {
    if (!showCYQ || !stockCode) {
      setCyqInfo(null)
      setCyqLoading(false)
      setCyqError('')
      return
    }
    let cancelled = false
    setCyqInfo(null)
    setCyqLoading(true)
    setCyqError('')
    datafeed
      .getCyq(stockCode, adjust)
      .then((info) => {
        if (!cancelled) setCyqInfo(info)
      })
      .catch((err) => {
        if (!cancelled) setCyqError(getApiErrorMessage(err, '筹码数据暂不可用，K 线图不受影响'))
      })
      .finally(() => {
        if (!cancelled) setCyqLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [showCYQ, stockCode, adjust, datafeed])

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !stockCode) return
    const keyAtStart = datasetKey
    loadingMoreRef.current = true
    setLoadingMore(true)
    const newOffset = totalOffset + 500
    try {
      const res = await datafeed.getBars({
        symbol: stockCode,
        period,
        adjust,
        offset: newOffset,
        count: 500,
      })
      if (datasetKeyRef.current !== keyAtStart) return
      if (res.klines.length < 500) setHasMore(false)
      if (res.klines.length > 0) {
        setKlines((prev) => {
          const seen = new Set(prev.map((k) => k.datetime))
          const older = res.klines.filter((k) => !seen.has(k.datetime))
          return [...older, ...prev]
        })
        setTotalOffset(newOffset)
      }
    } catch {
      /* silent: scroll again to retry */
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [adjust, datafeed, datasetKey, hasMore, period, stockCode, totalOffset])

  // ---------- Alert rules ----------
  const [alertRules, setAlertRules] = useState<AlertRule[]>([])
  const refreshAlertRules = useCallback(async () => {
    if (!stockCode || !isAuthenticated()) {
      setAlertRules([])
      return
    }
    try {
      setAlertRules(await fetchAlertRules({ symbol: stockCode }))
    } catch {
      setAlertRules([])
    }
  }, [stockCode])

  useEffect(() => {
    void refreshAlertRules()
  }, [refreshAlertRules])

  const alertLevels = useMemo(
    () => alertRules.map(ruleToAlertLevel).filter((level): level is NonNullable<typeof level> => level != null),
    [alertRules],
  )

  const [alertModalOpen, setAlertModalOpen] = useState(false)
  const [alertCondition, setAlertCondition] = useState<AlertCondition>('price_above')
  const [alertThreshold, setAlertThreshold] = useState<number | null>(null)
  const [alertNote, setAlertNote] = useState('')
  const [savingAlert, setSavingAlert] = useState(false)
  const [pickAlertPrice, setPickAlertPrice] = useState(false)
  const pickAlertPriceRef = useRef(pickAlertPrice)
  pickAlertPriceRef.current = pickAlertPrice

  const latestClose = klines.length > 0 ? klines[klines.length - 1]?.close : null
  const currentPrice = tencentQuote?.price ?? latestClose ?? null

  const openAlertModal = useCallback(
    (price?: number | null) => {
      setAlertCondition('price_above')
      setAlertThreshold(
        price != null && Number.isFinite(price)
          ? Number(price.toFixed(2))
          : currentPrice != null
            ? Number(Number(currentPrice).toFixed(2))
            : null,
      )
      setAlertNote('')
      setAlertModalOpen(true)
      setPickAlertPrice(false)
    },
    [currentPrice],
  )

  const handleAlertConditionChange = (condition: AlertCondition) => {
    setAlertCondition(condition)
    if (conditionThresholdKind(condition) === 'density') {
      setAlertThreshold(gmmThreshold)
    } else if (alertThreshold == null || alertThreshold <= 1) {
      setAlertThreshold(currentPrice != null ? Number(Number(currentPrice).toFixed(2)) : null)
    }
  }

  const handleSaveAlert = async () => {
    if (!stockCode) return
    if (alertThreshold == null) {
      message.warning('请输入预警阈值')
      return
    }
    if (conditionThresholdKind(alertCondition) === 'price' && alertThreshold <= 0) {
      message.warning('目标价格需大于 0')
      return
    }
    if (conditionThresholdKind(alertCondition) === 'density' && (alertThreshold <= 0 || alertThreshold > 1)) {
      message.warning('GMM 密度阈值需在 0-1 之间')
      return
    }
    try {
      setSavingAlert(true)
      await createAlertRule({
        stock_code: stockCode,
        stock_name: stockName || null,
        condition: alertCondition,
        threshold: alertThreshold,
        timeframe: period,
        note: alertNote.trim() || null,
      })
      message.success('预警规则已创建')
      setAlertModalOpen(false)
      await refreshAlertRules()
    } catch (err) {
      message.error(getApiErrorMessage(err, '创建预警失败'))
    } finally {
      setSavingAlert(false)
    }
  }

  const handleChartClickPrice = useCallback(
    (price: number) => {
      if (pickAlertPriceRef.current) {
        openAlertModal(price)
      }
    },
    [openAlertModal],
  )

  // ---------- Keyboard shortcuts ----------
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return
      const key = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && key === 'k') {
        e.preventDefault()
        document.getElementById('depth-search-input')?.focus()
        return
      }
      if (key === 'escape') {
        setShowSearchResults(false)
        return
      }
      if (!stockCode) return
      const periodShortcuts: Record<string, PeriodKey> = {
        '1': '1min',
        '2': '5min',
        '3': '15min',
        '4': '30min',
        '5': '60min',
        '6': 'daily',
      }
      if (periodShortcuts[key]) {
        const nextPeriod = periodShortcuts[key]
        setLayout((prev) => ({ ...prev, period: nextPeriod }))
        updateUrl({ period: nextPeriod })
        return
      }
      if (key === 'm') setLayout((prev) => ({ ...prev, showMA: !prev.showMA }))
      if (key === 'v') setLayout((prev) => ({ ...prev, showVWAP: !prev.showVWAP }))
      if (key === 'p') setLayout((prev) => ({ ...prev, showVolumeProfile: !prev.showVolumeProfile }))
      if (key === 'g') setLayout((prev) => ({ ...prev, showGMM: !prev.showGMM }))
      if (key === 'c') setLayout((prev) => ({ ...prev, showCYQ: !prev.showCYQ }))
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [setLayout, stockCode, updateUrl])

  // ---------- Summary cards ----------
  const summaryCards = useMemo(() => {
    const q = tencentQuote
    const changePct = optionalNumber(q?.change_pct)
    const pe = optionalNumber(q?.pe_ttm)
    const price = optionalNumber(q?.price)
    const items: Array<{
      label: string
      value: string
      meta: string
      icon: string
      tone?: 'default' | 'brand' | 'positive' | 'warning'
    }> = [
      {
        label: '分析标的',
        value: stockName || stockCode || '未选择',
        meta: stockName && stockCode ? `代码 ${stockCode}` : '搜索 A 股代码',
        tone: 'brand',
        icon: '⌕',
      },
      {
        label: '数据点数',
        value: klines.length ? klines.length.toLocaleString() : '—',
        meta: `${period} · ${adjust || '不复权'}`,
        icon: '◫',
      },
      {
        label: '最新价格',
        value: price != null ? `¥${price.toFixed(2)}` : latestClose != null ? `¥${latestClose.toFixed(2)}` : '—',
        meta: changePct != null
          ? `${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%${pe != null ? ` PE ${pe.toFixed(1)}` : ''}`
          : '查询后展示行情',
        tone: changePct != null ? (changePct >= 0 ? 'positive' : 'warning') : 'default',
        icon: '¥',
      },
      {
        label: '总成交量',
        value: volumeProfile?.total_volume
          ? volumeProfile.total_volume >= 10000
            ? `${(volumeProfile.total_volume / 10000).toFixed(0)} 万手`
            : volumeProfile.total_volume.toLocaleString()
          : '—',
        meta: volumeProfile?.poc ? `POC ¥${volumeProfile.poc.price.toFixed(2)}` : '查询后展示成交量分布',
        tone: volumeProfile?.poc ? 'warning' : 'default',
        icon: '∿',
      },
    ]

    const fitResult = volumeProfile?.fit_result
    const curPrice = optionalNumber(q?.price)
    if (fitResult?.fit_curve?.length && curPrice != null) {
      const curve = fitResult.fit_curve
      const maxDensity = curve.reduce((m, p) => (p.fitVolume > m ? p.fitVolume : m), 0)
      if (maxDensity > 0) {
        const sorted = [...curve].sort((a, b) => a.price - b.price)
        const prices = sorted.map((p) => p.price)
        const densities = sorted.map((p) => p.fitVolume)
        const idx = prices.findIndex((p) => p >= curPrice)
        let density: number
        if (idx === -1) {
          density = densities[densities.length - 1] / maxDensity
        } else if (idx === 0) {
          density = densities[0] / maxDensity
        } else {
          const t = (curPrice - prices[idx - 1]) / (prices[idx] - prices[idx - 1] || 1)
          density = (densities[idx - 1] + t * (densities[idx] - densities[idx - 1])) / maxDensity
        }
        const threshold = gmmThreshold
        let signalLabel = '中性'
        let signalTone: 'positive' | 'warning' | 'default' = 'default'
        if (density >= threshold) {
          signalLabel = '卖出信号'
          signalTone = 'positive'
        } else if (density <= 1 - threshold) {
          signalLabel = '买入信号'
          signalTone = 'warning'
        }
        const components = fitResult.components || []
        const nearestPeak = components.length > 0
          ? components.reduce((a, b) => (Math.abs(a.mean - curPrice) < Math.abs(b.mean - curPrice) ? a : b))
          : null
        items.push({
          label: 'GMM 信号',
          value: signalLabel,
          meta: nearestPeak ? `峰值 ¥${nearestPeak.mean.toFixed(2)}` : `密度 ${(density * 100).toFixed(0)}%`,
          tone: signalTone,
          icon: '⊚',
        })
      }
    }
    return items
  }, [stockCode, stockName, klines, period, adjust, volumeProfile, tencentQuote, gmmThreshold, latestClose])

  const chartDatasetKey = datasetKey

  const sidebarBody = (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {isAuthenticated() ? (
        <>
          <div className="mb-1 flex items-center justify-between px-1 py-1">
            <span className="ve-kv-label">自选 ({watchlist.length})</span>
            <Link href="/watchlist" className="text-[11px] font-medium text-[var(--brand-strong)] hover:underline">管理</Link>
          </div>
          {watchlist.length === 0 ? (
            <div className="rounded-[var(--radius-control)] border border-dashed border-[var(--border)] px-2 py-3 text-center text-xs text-[var(--text-dim)]">
              暂无自选股
            </div>
          ) : (
            <div className="space-y-0.5">
              {watchlist.map((item) => {
                const q = watchQuotes[item.stock_code]
                const price = optionalNumber(q?.price ?? item.current_price)
                const changePct = optionalNumber(q?.change_pct ?? item.change_pct)
                const active = item.stock_code === stockCode
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      handleSelectSymbol(item.stock_code, item.stock_name || undefined)
                      setMobileSidebarOpen(false)
                    }}
                    className={`flex w-full items-center justify-between rounded-[var(--radius-control)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)] ${active ? 'bg-[var(--brand-soft)]' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-[var(--text-strong)]">
                        {item.stock_name || item.stock_code}
                      </div>
                      <div className="font-mono text-[10px] text-[var(--text-dim)]">{item.stock_code}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-semibold tabular-nums text-[var(--text-strong)]">
                        {price != null ? `¥${price.toFixed(2)}` : '—'}
                      </div>
                      {changePct != null ? (
                        <div className={`text-[10px] tabular-nums ${marketClassByValue(changePct)}`}>
                          {changePct > 0 ? '+' : ''}{changePct.toFixed(2)}%
                        </div>
                      ) : null}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </>
      ) : (
        <div className="rounded-[var(--radius-control)] border border-dashed border-[var(--border)] px-2 py-3 text-center text-xs text-[var(--text-dim)]">
          登录后同步自选股
        </div>
      )}

      {recentSymbols.length > 0 ? (
        <div className="mt-3">
          <div className="mb-1 px-1 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-dim)]">最近访问</div>
          <div className="space-y-0.5">
            {recentSymbols.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => {
                  handleSelectSymbol(item.code, item.name)
                  setMobileSidebarOpen(false)
                }}
                className={`flex w-full items-center justify-between rounded-[var(--radius-control)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)] ${item.code === stockCode ? 'bg-[var(--surface-subtle)]' : ''}`}
              >
                <span className="truncate text-xs text-[var(--text-muted)]">{item.name || item.code}</span>
                <span className="font-mono text-[10px] text-[var(--text-dim)]">{item.code}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )

  const symbolHeader = stockCode ? (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="text-base font-semibold tracking-tight text-[var(--text-strong)]">{stockName || stockCode}</span>
        <span className="font-mono text-[11px] text-[var(--text-dim)]">{stockCode}</span>
        {tencentQuote?.price != null ? (
          <span className="text-base font-semibold tabular-nums text-[var(--text-strong)]">
            ¥{Number(tencentQuote.price).toFixed(2)}
          </span>
        ) : null}
        {tencentQuote?.change_pct != null ? (
          <span
            className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${marketClassByValue(Number(tencentQuote.change_pct))} ${
              Number(tencentQuote.change_pct) > 0
                ? 'bg-[var(--up-soft)]'
                : Number(tencentQuote.change_pct) < 0
                  ? 'bg-[var(--down-soft)]'
                  : 'bg-[var(--surface-subtle)]'
            }`}
          >
            {Number(tencentQuote.change_pct) > 0 ? '+' : ''}
            {Number(tencentQuote.change_pct).toFixed(2)}%
          </span>
        ) : null}
        {alertRules.length > 0 ? (
          <Tag color="gold">{alertRules.filter((r) => r.enabled).length} 条预警</Tag>
        ) : null}
        {loading ? <Spin size="small" /> : null}
      </div>
      {klines.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <InfoPill>K线 {klines.length} 根</InfoPill>
          <InfoPill>{adjust || '不复权'}</InfoPill>
          {volumeProfile?.poc ? <InfoPill>POC ¥{volumeProfile.poc.price.toFixed(2)}</InfoPill> : null}
          {loadingMore ? <span className="text-xs text-[var(--text-dim)]">加载更早历史…</span> : null}
          {!hasMore && klines.length > 0 ? <span className="text-xs text-[var(--text-dim)]">已到最早数据</span> : null}
        </div>
      ) : null}
    </div>
  ) : null

  return (
    <div className="flex min-h-0 flex-1 gap-2 overflow-hidden p-2 md:gap-3 md:p-3">
      {/* Left sidebar: watchlist + recent */}
      {!layout.sidebarCollapsed ? (
        <aside className="hidden w-[264px] shrink-0 flex-col overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-subtle)] bg-[var(--panel)] shadow-[var(--shadow-soft)] lg:flex">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2.5">
            <div>
              <div className="ve-kv-label">Watchlist</div>
              <div className="text-sm font-semibold text-[var(--text-strong)]">自选与最近</div>
            </div>
            <Tooltip title="收起侧栏">
              <button
                type="button"
                className="ve-tab-button px-2 py-1 text-xs"
                onClick={() => setLayout((prev) => ({ ...prev, sidebarCollapsed: true }))}
              >
                «
              </button>
            </Tooltip>
          </div>
          {sidebarBody}
        </aside>
      ) : null}

      <Drawer
        title={<span className="text-sm font-semibold text-[var(--text-strong)]">自选与最近</span>}
        placement="left"
        width={288}
        open={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
        rootClassName="lg:hidden"
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }}
      >
        {sidebarBody}
      </Drawer>

      {/* Main workspace */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden">
        {/* Top bar */}
        <div className="relative rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--panel)] px-3 py-2.5 shadow-[var(--shadow-soft)]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="ve-button-secondary px-2.5 py-1.5 text-xs lg:hidden"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="打开自选列表"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
              自选
            </button>
            {layout.sidebarCollapsed ? (
              <Tooltip title="展开侧栏">
                <button
                  type="button"
                  className="ve-button-secondary hidden px-2 py-1.5 text-xs lg:inline-flex"
                  onClick={() => setLayout((prev) => ({ ...prev, sidebarCollapsed: false }))}
                >
                  »
                </button>
              </Tooltip>
            ) : null}
            <div className="relative min-w-0 flex-1 sm:max-w-md">
              <Input
                id="depth-search-input"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                onPressEnter={handleUnifiedInput}
                placeholder={stockCode ? `${stockName || stockCode} (${stockCode})` : '搜索代码/名称  Ctrl+K'}
                allowClear
                prefix={
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                }
              />
              {showSearchResults ? (
                <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-72 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--panel)] p-1.5 shadow-[var(--shadow)]">
                  {searchResults.length > 0 ? (
                    searchResults.map((stock) => (
                      <button
                        key={stock.code}
                        type="button"
                        onClick={() => handleSelectSymbol(stock.code, stock.name)}
                        className="flex w-full items-center justify-between rounded-[var(--radius-control)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover)]"
                      >
                        <div>
                          <span className="text-sm font-medium text-[var(--text-strong)]">{stock.name}</span>
                          <span className="ml-2 font-mono text-xs text-[var(--text-dim)]">{stock.code}</span>
                        </div>
                        <span className="text-xs tabular-nums text-[var(--text-muted)]">
                          {stock.current_price ? `¥${stock.current_price.toFixed(2)}` : '—'}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-2 py-3 text-center text-xs text-[var(--text-dim)]">未找到相关股票</div>
                  )}
                </div>
              ) : null}
            </div>
            <Button size="small" onClick={handleUnifiedInput} loading={searchLoading}>
              搜索
            </Button>
            {watchlist.length > 0 ? (
              <div className="hidden sm:block">
                <Select
                  size="small"
                  className="w-28"
                  value={undefined}
                  placeholder="跳转自选"
                  onChange={(code) => handleSelectSymbol(String(code))}
                  options={watchlist.map((item) => ({
                    value: item.stock_code,
                    label: item.stock_name || item.stock_code,
                  }))}
                />
              </div>
            ) : null}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {crosshairPrice != null ? (
                <span className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  十字光标 ¥{crosshairPrice.toFixed(2)}
                </span>
              ) : null}
              {isAuthenticated() && stockCode ? (
                <>
                  <Tooltip title="点击右侧图表选择目标价">
                    <Button
                      size="small"
                      type={pickAlertPrice ? 'primary' : 'default'}
                      onClick={() => setPickAlertPrice((v) => !v)}
                    >
                      {pickAlertPrice ? '点击图表选价…' : '点选预警价'}
                    </Button>
                  </Tooltip>
                  <Button size="small" onClick={() => openAlertModal()}>
                    新建预警
                  </Button>
                </>
              ) : null}
            </div>
          </div>
          <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
            <DepthToolbar
              period={period}
              onPeriodChange={(nextPeriod) => {
                setLayout((prev) => ({ ...prev, period: nextPeriod }))
                updateUrl({ period: nextPeriod })
              }}
              adjust={adjust}
              onAdjustChange={(nextAdjust) => {
                setLayout((prev) => ({ ...prev, adjust: nextAdjust }))
                updateUrl({ adjust: nextAdjust })
              }}
              showMA={showMA}
              onShowMAToggle={() => setLayout((prev) => ({ ...prev, showMA: !prev.showMA }))}
              showVWAP={showVWAP}
              onShowVWAPToggle={() => setLayout((prev) => ({ ...prev, showVWAP: !prev.showVWAP }))}
              showVolumeProfile={showVolumeProfile}
              onShowVolumeProfileToggle={() =>
                setLayout((prev) => ({ ...prev, showVolumeProfile: !prev.showVolumeProfile }))
              }
              showGMM={showGMM}
              onShowGMMToggle={() => setLayout((prev) => ({ ...prev, showGMM: !prev.showGMM }))}
              gmmThreshold={gmmThreshold}
              onGmmThresholdChange={(value) => setLayout((prev) => ({ ...prev, gmmThreshold: value }))}
              showCYQ={showCYQ}
              onShowCYQToggle={() => setLayout((prev) => ({ ...prev, showCYQ: !prev.showCYQ }))}
            />
          </div>
        </div>

        {error ? <Alert type="error" showIcon message={error} /> : null}
        {showCYQ && cyqLoading ? <Alert type="info" showIcon message="正在加载筹码数据，K 线图可继续使用" /> : null}
        {showCYQ && cyqError ? <Alert type="warning" showIcon message={cyqError} /> : null}

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
          {klines.length > 0 ? (
            <section className="rounded-[var(--radius-panel)] border border-[var(--border-subtle)] bg-[var(--panel)] p-2.5 shadow-[var(--shadow-soft)] sm:p-3">
              {symbolHeader}
              <TradingChart
                handleRef={chartRef}
                klines={klines}
                volumeProfile={volumeProfile}
                cyqInfo={cyqInfo}
                datasetKey={chartDatasetKey}
                showMA={showMA}
                maPeriods={maPeriods}
                showVWAP={showVWAP}
                showVolumeProfile={showVolumeProfile}
                showGMM={showGMM}
                showCYQ={showCYQ}
                gmmThreshold={gmmThreshold}
                vpBins={vpBins}
                gmmMaxComponents={gmmMaxComponents}
                currentPrice={currentPrice}
                hasMore={hasMore}
                loadingMore={loadingMore}
                onLoadMore={loadMore}
                alertLevels={alertLevels}
                className="h-[min(440px,54vh)] w-full sm:h-[min(580px,58vh)]"
                onClickPrice={handleChartClickPrice}
                onCrosshairPrice={setCrosshairPrice}
              />
            </section>
          ) : loading ? (
            <section className="rounded-[var(--radius-panel)] border border-[var(--border-subtle)] bg-[var(--panel)] p-2.5 shadow-[var(--shadow-soft)] sm:p-3">
              {symbolHeader ?? (
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-base font-semibold text-[var(--text-strong)]">深度数据图表</span>
                  <Spin size="small" />
                </div>
              )}
              <div className="ve-skeleton h-[420px]" />
            </section>
          ) : (
            <section className="rounded-[var(--radius-panel)] border border-[var(--border-subtle)] bg-[var(--panel)] p-2.5 shadow-[var(--shadow-soft)] sm:p-3">
              {symbolHeader}
              <EmptyState
                title={stockCode ? '暂无 K 线数据' : '还没有深度数据'}
                description={
                  stockCode
                    ? '当前标的暂无可用 K 线数据，可切换周期或稍后重试。'
                    : '点击左侧自选或顶部搜索选择标的，也可以直接输入 6 位股票代码。'
                }
              />
            </section>
          )}

          {stockCode ? (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3">
              {summaryCards.map((item) => (
                <MetricCard key={item.label} {...item} />
              ))}
            </div>
          ) : null}

          {volumeProfile && volumeProfile.poc && volumeProfile.poc.price > 0 ? (
            <DepthStatistics volumeProfile={volumeProfile} />
          ) : null}

          {cyqInfo && showCYQ ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <MetricCard
                label="平均成本"
                value={`¥${cyqInfo.avg_cost.toFixed(2)}`}
                meta={<span className={marketClassByValue(cyqInfo.profit_ratio)}>获利比例 {formatPct(cyqInfo.profit_ratio)}</span>}
                tone="brand"
                icon="¥"
              />
              <MetricCard
                label="90% 成本区"
                value={`¥${cyqInfo.cost_90_low.toFixed(2)} - ¥${cyqInfo.cost_90_high.toFixed(2)}`}
                meta={`集中度 ${(cyqInfo.concentration_90 * 100).toFixed(2)}%`}
                icon="▥"
              />
              <MetricCard
                label="70% 成本区"
                value={`¥${cyqInfo.cost_70_low.toFixed(2)} - ¥${cyqInfo.cost_70_high.toFixed(2)}`}
                meta={`集中度 ${(cyqInfo.concentration_70 * 100).toFixed(2)}%`}
                tone="warning"
                icon="◫"
              />
            </div>
          ) : null}

          {(tencentQuote || stockInfo) && stockCode ? (
            <SurfaceCard
              title="个股信息"
              description={[tencentQuote ? '腾讯行情' : '', stockInfo?.industry ? `行业: ${stockInfo.industry}` : ''].filter(Boolean).join(' · ')}
            >
              <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3 md:grid-cols-5">
                {tencentQuote ? (
                  <>
                    <div>
                      <div className="ve-kv-label">最新价</div>
                      <div className="ve-kv-value text-base font-semibold">
                        ¥{Number(tencentQuote.price ?? 0).toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="ve-kv-label">涨跌幅</div>
                      <div className={`ve-kv-value font-semibold ${marketClassByValue(Number(tencentQuote.change_pct ?? 0))}`}>
                        {Number(tencentQuote.change_pct ?? 0) > 0 ? '+' : ''}
                        {Number(tencentQuote.change_pct ?? 0).toFixed(2)}%
                      </div>
                    </div>
                    <div>
                      <div className="ve-kv-label">PE (TTM)</div>
                      <div className="ve-kv-value">{Number(tencentQuote.pe_ttm ?? 0).toFixed(2)}</div>
                    </div>
                    <div>
                      <div className="ve-kv-label">PB</div>
                      <div className="ve-kv-value">{Number(tencentQuote.pb ?? 0).toFixed(2)}</div>
                    </div>
                    <div>
                      <div className="ve-kv-label">涨停 / 跌停</div>
                      <div className="ve-kv-value">
                        <span className="font-medium text-[var(--up)]">{Number(tencentQuote.limit_up ?? 0).toFixed(2)}</span>
                        {' / '}
                        <span className="font-medium text-[var(--down)]">{Number(tencentQuote.limit_down ?? 0).toFixed(2)}</span>
                      </div>
                    </div>
                    <div>
                      <div className="ve-kv-label">开盘 / 最高 / 最低</div>
                      <div className="ve-kv-value text-[var(--text-muted)]">
                        {Number(tencentQuote.open ?? 0).toFixed(2)} / {Number(tencentQuote.high ?? 0).toFixed(2)} / {Number(tencentQuote.low ?? 0).toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="ve-kv-label">换手率 / 量比</div>
                      <div className="ve-kv-value text-[var(--text-muted)]">
                        {Number(tencentQuote.turnover_pct ?? 0).toFixed(2)}% / {Number(tencentQuote.vol_ratio ?? 0).toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="ve-kv-label">总市值</div>
                      <div className="ve-kv-value">{Number(tencentQuote.mcap_yi ?? 0).toFixed(0)} 亿</div>
                    </div>
                    <div>
                      <div className="ve-kv-label">流通市值</div>
                      <div className="ve-kv-value">{Number(tencentQuote.float_mcap_yi ?? 0).toFixed(0)} 亿</div>
                    </div>
                    <div>
                      <div className="ve-kv-label">成交额</div>
                      <div className="ve-kv-value">{Number(tencentQuote.amount_wan ?? 0).toFixed(0)} 万</div>
                    </div>
                  </>
                ) : null}
                {stockInfo ? (
                  <>
                    {stockInfo.industry ? (
                      <div>
                        <div className="ve-kv-label">所属行业</div>
                        <div className="ve-kv-value">{stockInfo.industry}</div>
                      </div>
                    ) : null}
                    {stockInfo.list_date ? (
                      <div>
                        <div className="ve-kv-label">上市日期</div>
                        <div className="ve-kv-value text-[var(--text-muted)]">{stockInfo.list_date}</div>
                      </div>
                    ) : null}
                    {stockInfo.total_shares > 0 ? (
                      <div>
                        <div className="ve-kv-label">总股本 / 流通股本</div>
                        <div className="ve-kv-value text-[var(--text-muted)]">
                          {(stockInfo.total_shares / 100000000).toFixed(2)} 亿 / {(stockInfo.float_shares / 100000000).toFixed(2)} 亿
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            </SurfaceCard>
          ) : null}
        </div>
      </section>

      {/* Create alert modal */}
      <Modal
        title={stockCode ? `新建预警 · ${stockName || stockCode}` : '新建预警'}
        open={alertModalOpen}
        onCancel={() => setAlertModalOpen(false)}
        onOk={handleSaveAlert}
        okText="创建"
        confirmLoading={savingAlert}
        destroyOnClose
      >
        <div className="space-y-3">
          <div>
            <label className="ve-field-label">条件</label>
            <Select
              className="w-full"
              value={alertCondition}
              onChange={(value) => handleAlertConditionChange(value as AlertCondition)}
              options={ALERT_CONDITIONS.map((item) => ({
                value: item.value,
                label: `${item.label}（${item.hint}）`,
              }))}
            />
          </div>
          <div>
            <label className="ve-field-label">
              {conditionThresholdKind(alertCondition) === 'price' ? '目标价格' : 'GMM 密度阈值 (0-1)'}
            </label>
            <InputNumber
              className="w-full"
              min={conditionThresholdKind(alertCondition) === 'price' ? 0.01 : 0.5}
              max={conditionThresholdKind(alertCondition) === 'price' ? undefined : 0.95}
              step={conditionThresholdKind(alertCondition) === 'price' ? 0.01 : 0.05}
              value={alertThreshold}
              onChange={(value) => setAlertThreshold(value == null ? null : Number(value))}
            />
          </div>
          <div>
            <label className="ve-field-label">备注（可选）</label>
            <Input
              value={alertNote}
              maxLength={80}
              onChange={(e) => setAlertNote(e.target.value)}
              placeholder="如：突破前高 / 回踩买入"
            />
          </div>
          <div className="text-xs text-[var(--text-dim)]">
            每 5 分钟由服务端检查一次；同一规则 1 小时内不重复触发。
          </div>
        </div>
      </Modal>
    </div>
  )
}
