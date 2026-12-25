'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, message } from 'antd'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { apiClient } from '../lib/apiClient'
import { getApiBaseUrl } from '../lib/api'
import { clearAuth, getAuthHeader, isAuthenticated } from '../lib/auth'
import { MainTabSwitcher } from './components/MainTabSwitcher'
import { BacktestRecordsPanel } from './components/BacktestRecordsPanel'
import { BacktestCreatePanel } from './components/BacktestCreatePanel'
import { StrategyManagementPanel } from './components/StrategyManagementPanel'
import { ACTIVE_JOB_STATUSES } from './components/statusLabels'
import type {
  BacktestObservability,
  BoardKey,
  BacktestOverview,
  BacktestFacts,
  BacktestResult,
  CostConfig,
  DetailTab,
  JobItem,
  MainTab,
  RoundRow,
  RunItem,
  SnapshotRow,
  Strategy,
  StrategyConfig,
  StrategyManagementListItem,
  TradeRow,
  UniverseStats,
} from './components/types'
import { DEFAULT_COST_CONFIG } from './components/types'
import { AppPage, EmptyState, PageHeader, SurfaceCard } from '../components/ui-shell'
import { buildStrategyParams, defaultDateRange, validateStrategyParams } from './calc'
import { parseSymbolList } from '../lib/format'

const BacktestDetailPanel = dynamic(
  () => import('./components/BacktestDetailPanel').then((m) => m.BacktestDetailPanel),
  { ssr: false },
)

const API_BASE_URL = getApiBaseUrl()

/**
 * 处理认证失效（401）：清除本地残留 token 并跳转登录页。
 * 返回 true 表示已处理（调用方应直接返回，不再展示业务错误）。
 */
function handleAuthError(err: unknown): boolean {
  const status = (err as { response?: { status?: number } })?.response?.status
  if (status === 401) {
    clearAuth()
    if (typeof window !== 'undefined') window.location.href = '/login'
    return true
  }
  return false
}

function toStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : []
}

function syncBacktestUrl(tab: MainTab, runId?: number | null) {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (tab === 'records') url.searchParams.delete('tab')
  else url.searchParams.set('tab', tab)
  if (tab === 'detail' && runId != null) url.searchParams.set('run', String(runId))
  else url.searchParams.delete('run')
  window.history.replaceState(null, '', `${url.pathname}${url.search}`)
}

export default function BacktestPage() {
  const [mainTab, setMainTab] = useState<MainTab>('records')
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')
  const [mounted, setMounted] = useState(false)

  const [strategies, setStrategies] = useState<Strategy[]>([])
  const pendingParamsRef = useRef<{ strategyId: string; params: Record<string, string> } | null>(null)
  const detailRequestSeqRef = useRef<Record<DetailTab, number>>({
    overview: 0,
    trades: 0,
    rounds: 0,
    snapshots: 0,
    strategy: 0,
  })
  const [strategyId, setStrategyId] = useState('')
  const [strategyParams, setStrategyParams] = useState<Record<string, string>>({})
  const [mode, setMode] = useState<'manual_symbols' | 'strategy_select'>('manual_symbols')
  const [universeType, setUniverseType] = useState<'all' | 'custom'>('all')
  const [symbols, setSymbols] = useState('000001')
  const [poolSymbols, setPoolSymbols] = useState('')
  const [boardFilters, setBoardFilters] = useState<Array<'main' | 'gem' | 'star' | 'bse'>>(['main', 'gem', 'star', 'bse'])
  const [excludeSt, setExcludeSt] = useState(true)
  const [initialRange] = useState(() => defaultDateRange())
  const [startDate, setStartDate] = useState(initialRange.startDate)
  const [endDate, setEndDate] = useState(initialRange.endDate)
  const [initialCash, setInitialCash] = useState('100000')
  const [name, setName] = useState('我的回测')
  const [costConfig, setCostConfig] = useState<CostConfig>(DEFAULT_COST_CONFIG)
  const [benchmark, setBenchmark] = useState('不使用')
  const [universeStats, setUniverseStats] = useState<UniverseStats | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [job, setJob] = useState<JobItem | null>(null)
  const [jobs, setJobs] = useState<JobItem[]>([])
  const [jobsLoading, setJobsLoading] = useState(false)
  const [jobsError, setJobsError] = useState<string | null>(null)
  const [runsError, setRunsError] = useState<string | null>(null)
  const [observability, setObservability] = useState<BacktestObservability | null>(null)
  const [observabilityLoading, setObservabilityLoading] = useState(false)
  const [observabilityError, setObservabilityError] = useState<string | null>(null)
  const [result, setResult] = useState<BacktestResult | null>(null)

  const [runs, setRuns] = useState<RunItem[]>([])
  const [detailRunOptions, setDetailRunOptions] = useState<RunItem[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsTotal, setRunsTotal] = useState(0)
  const [runsPage, setRunsPage] = useState(1)
  const [runsPageSize, setRunsPageSize] = useState(10)
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [runOverview, setRunOverview] = useState<BacktestOverview | null>(null)
  const [runTrades, setRunTrades] = useState<TradeRow[]>([])
  const [runTradesTotal, setRunTradesTotal] = useState(0)
  const [runTradesPage, setRunTradesPage] = useState(1)
  const [runTradesPageSize, setRunTradesPageSize] = useState(20)
  const [runRounds, setRunRounds] = useState<RoundRow[]>([])
  const [runRoundsTotal, setRunRoundsTotal] = useState(0)
  const [runRoundsPage, setRunRoundsPage] = useState(1)
  const [runRoundsPageSize, setRunRoundsPageSize] = useState(20)
  const [runSnapshots, setRunSnapshots] = useState<SnapshotRow[]>([])
  const [runFacts, setRunFacts] = useState<BacktestFacts | null>(null)
  const [snapshotBenchmarkCode, setSnapshotBenchmarkCode] = useState<string | undefined>(undefined)
  const [snapshotCompareRunId, setSnapshotCompareRunId] = useState<number | undefined>(undefined)
  const [runStrategyConfig, setRunStrategyConfig] = useState<StrategyConfig | null>(null)
  const [detailLoading, setDetailLoading] = useState({
    overview: false,
    trades: false,
    rounds: false,
    snapshots: false,
    strategy: false,
  })
  const [detailLoaded, setDetailLoaded] = useState({
    overview: false,
    trades: false,
    rounds: false,
    snapshots: false,
    strategy: false,
  })
  const [detailError, setDetailError] = useState<Record<DetailTab, string | null>>({
    overview: null,
    trades: null,
    rounds: null,
    snapshots: null,
    strategy: null,
  })

  const [strategyManagementItems, setStrategyManagementItems] = useState<StrategyManagementListItem[]>([])
  const [strategyManagementLoading, setStrategyManagementLoading] = useState(false)
  const [strategyManagementQuery, setStrategyManagementQuery] = useState('')
  const [strategyManagementUsable, setStrategyManagementUsable] = useState<'all' | 'true' | 'false'>('all')
  const [strategyManagementPage, setStrategyManagementPage] = useState(1)
  const [strategyManagementPageSize, setStrategyManagementPageSize] = useState(20)
  const [strategyManagementTotal, setStrategyManagementTotal] = useState(0)

  const selectedStrategy = useMemo(() => strategies.find((s) => s.strategy_id === strategyId), [strategies, strategyId])

  const changeMainTab = useCallback(
    (tab: MainTab) => {
      setMainTab(tab)
      syncBacktestUrl(tab, tab === 'detail' ? selectedRunId : null)
    },
    [selectedRunId],
  )

  const fetchRuns = useCallback(async (page = runsPage, pageSize = runsPageSize) => {
    if (!isAuthenticated()) return
    setRunsLoading(true)
    try {
      const offset = (page - 1) * pageSize
      const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/runs?limit=${pageSize}&offset=${offset}`, {
        headers: getAuthHeader(),
      })
      setRuns(resp.data?.data || [])
      setRunsTotal(resp.data?.total || 0)
      setRunsError(null)
    } catch {
      // 网络失败显示可重试状态，轮询恢复后自动清除
      setRunsError('网络请求失败，请检查网络后重试（恢复后自动重新轮询）')
    } finally {
      setRunsLoading(false)
    }
  }, [runsPage, runsPageSize])

  const fetchDetailRunOptions = useCallback(async () => {
    if (!isAuthenticated()) return
    try {
      const collected: RunItem[] = []
      const pageSize = 100
      let offset = 0
      let total = Number.POSITIVE_INFINITY
      while (collected.length < total) {
        const resp = await apiClient.get(
          `${API_BASE_URL}/api/backtest/runs?limit=${pageSize}&offset=${offset}`,
          { headers: getAuthHeader() },
        )
        const list: RunItem[] = resp.data?.data || []
        collected.push(...list)
        total = Number(resp.data?.total || 0)
        if (list.length < pageSize) break
        offset += pageSize
      }
      setDetailRunOptions(collected)
    } catch {
      /* 详情页下拉回退到当前分页记录 */
    }
  }, [])

  const fetchJobs = useCallback(async (showLoading = true) => {
    if (!isAuthenticated()) return
    if (showLoading) setJobsLoading(true)
    try {
      const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/jobs?limit=50&offset=0`, {
        headers: getAuthHeader(),
      })
      setJobs(resp.data?.data || [])
      setJobsError(null)
    } catch {
      setJobsError('网络请求失败，请检查网络后重试（恢复后自动重新轮询）')
    } finally {
      if (showLoading) setJobsLoading(false)
    }
  }, [])

  const fetchObservability = useCallback(async () => {
    if (!isAuthenticated()) return
    setObservabilityLoading(true)
    try {
      const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/observability`, {
        headers: getAuthHeader(),
      })
      setObservability(resp.data?.data || null)
      setObservabilityError(null)
    } catch {
      setObservabilityError('网络请求失败，请检查网络后重试')
    } finally {
      setObservabilityLoading(false)
    }
  }, [])

  const fetchStrategyManagementList = useCallback(async (
    page = strategyManagementPage,
    pageSize = strategyManagementPageSize,
    query = strategyManagementQuery,
    usable = strategyManagementUsable,
  ) => {
    if (!isAuthenticated()) return
    setStrategyManagementLoading(true)
    try {
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('page_size', String(pageSize))
      params.set('usable', usable)
      params.set('sort_by', 'last_modified_at')
      params.set('sort_order', 'desc')
      if (query.trim()) params.set('query', query.trim())

      const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/strategy-management/list?${params.toString()}`, {
        headers: getAuthHeader(),
      })
      const list: StrategyManagementListItem[] = Array.isArray(resp.data?.data)
        ? (resp.data.data as StrategyManagementListItem[])
        : []
      setStrategyManagementItems(list)
      setStrategyManagementTotal(Number(resp.data?.total || 0))
    } catch {
      // ignore
    } finally {
      setStrategyManagementLoading(false)
    }
  }, [strategyManagementPage, strategyManagementPageSize, strategyManagementQuery, strategyManagementUsable])

  // 任务卡：取消 / 重试（VEW-29）。失败 tab 原地重试亦复用此接口语义。
  const cancelJob = useCallback(async (jobId: string) => {
    try {
      await apiClient.post(`${API_BASE_URL}/api/backtest/jobs/${jobId}/cancel`, null, { headers: getAuthHeader() })
      fetchJobs()
    } catch {
      setJobsError('取消任务失败，请重试')
    }
  }, [fetchJobs])

  const retryJob = useCallback(async (jobId: string) => {
    try {
      await apiClient.post(`${API_BASE_URL}/api/backtest/jobs/${jobId}/retry`, null, { headers: getAuthHeader() })
      fetchJobs()
    } catch {
      setJobsError('重试任务失败，请重试')
    }
  }, [fetchJobs])

  const invalidateDetailRequests = useCallback(() => {
    const next = { ...detailRequestSeqRef.current }
    ;(Object.keys(next) as DetailTab[]).forEach((key) => {
      next[key] += 1
    })
    detailRequestSeqRef.current = next
  }, [])

  const loadRunDetail = (runId: number) => {
    invalidateDetailRequests()
    setRunOverview(null)
    setRunTrades([])
    setRunTradesTotal(0)
    setRunTradesPage(1)
    setRunRounds([])
    setRunRoundsTotal(0)
    setRunRoundsPage(1)
    setRunSnapshots([])
    setRunFacts(null)
    setSnapshotBenchmarkCode(undefined)
    setSnapshotCompareRunId(undefined)
    setRunStrategyConfig(null)
    setDetailLoading({ overview: false, trades: false, rounds: false, snapshots: false, strategy: false })
    setDetailLoaded({ overview: false, trades: false, rounds: false, snapshots: false, strategy: false })
    setDetailError({ overview: null, trades: null, rounds: null, snapshots: null, strategy: null })
    setSelectedRunId(runId)
    setMainTab('detail')
    setDetailTab('overview')
    syncBacktestUrl('detail', runId)
  }

  const loadDetailTabData = useCallback(async (
    runId: number,
    tab: DetailTab,
    page?: number,
    pageSize?: number,
    snapshotOptions?: { benchmarkCode?: string; compareRunId?: number },
  ) => {
    const headers = getAuthHeader()
    const requestSeq = (detailRequestSeqRef.current[tab] || 0) + 1
    detailRequestSeqRef.current[tab] = requestSeq
    const isCurrent = () => detailRequestSeqRef.current[tab] === requestSeq
    setDetailLoading((prev) => ({ ...prev, [tab]: true }))
    setDetailError((prev) => ({ ...prev, [tab]: null }))

    try {
      if (tab === 'overview') {
        const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/runs/${runId}/overview`, { headers })
        if (!isCurrent()) return
        setRunOverview(resp.data?.data || null)
      }
      if (tab === 'trades') {
        const p = page ?? runTradesPage
        const ps = pageSize ?? runTradesPageSize
        const offset = (p - 1) * ps
        const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/runs/${runId}/trades?limit=${ps}&offset=${offset}`, { headers })
        if (!isCurrent()) return
        setRunTrades(resp.data?.data || [])
        setRunTradesTotal(resp.data?.total || 0)
      }
      if (tab === 'rounds') {
        const p = page ?? runRoundsPage
        const ps = pageSize ?? runRoundsPageSize
        const offset = (p - 1) * ps
        const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/runs/${runId}/rounds?limit=${ps}&offset=${offset}`, { headers })
        if (!isCurrent()) return
        setRunRounds(resp.data?.data || [])
        setRunRoundsTotal(resp.data?.total || 0)
      }
      if (tab === 'snapshots') {
        const benchmarkCode = snapshotOptions?.benchmarkCode
        const compareRunId = snapshotOptions?.compareRunId
        const params = new URLSearchParams()
        if (benchmarkCode) params.set('benchmark_code', benchmarkCode)
        if (compareRunId) params.set('compare_run_id', String(compareRunId))
        const qs = params.toString()
        const factsUrl = `${API_BASE_URL}/api/backtest/runs/${runId}/facts${qs ? `?${qs}` : ''}`
        const [factsResp, snapshotsResp] = await Promise.all([
          apiClient.get(factsUrl, { headers }),
          apiClient.get(`${API_BASE_URL}/api/backtest/runs/${runId}/snapshots?limit=10000&offset=0`, { headers }),
        ])
        if (!isCurrent()) return
        setRunFacts(factsResp.data?.data || null)
        setRunSnapshots(snapshotsResp.data?.data || [])
      }
      if (tab === 'strategy') {
        const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/runs/${runId}/strategy-config`, { headers })
        if (!isCurrent()) return
        setRunStrategyConfig(resp.data?.data || null)
      }
      if (!isCurrent()) return
      // 仅成功才标记为 loaded；失败保留 error，供原地重试，避免自动重载成环
      setDetailLoaded((prev) => ({ ...prev, [tab]: true }))
    } catch {
      if (!isCurrent()) return
      setDetailError((prev) => ({ ...prev, [tab]: '数据加载失败，请检查网络后重试' }))
    } finally {
      if (isCurrent()) {
        setDetailLoading((prev) => ({ ...prev, [tab]: false }))
      }
    }
  }, [runRoundsPage, runRoundsPageSize, runTradesPage, runTradesPageSize])

  // 失败 tab 原地重试：清空错误并重新拉取该 tab。snapshots 需要携带对比选项。
  const retryDetailTab = useCallback((tab: DetailTab) => {
    if (!selectedRunId) return
    setDetailError((prev) => ({ ...prev, [tab]: null }))
    setDetailLoaded((prev) => ({ ...prev, [tab]: false }))
    if (tab === 'snapshots') {
      loadDetailTabData(selectedRunId, 'snapshots', undefined, undefined, { benchmarkCode: snapshotBenchmarkCode, compareRunId: snapshotCompareRunId })
      return
    }
    loadDetailTabData(selectedRunId, tab)
  }, [selectedRunId, loadDetailTabData, snapshotBenchmarkCode, snapshotCompareRunId])

  const downloadCsv = async (url: string, filename: string) => {
    const resp = await apiClient.get(url, {
      headers: getAuthHeader(),
      responseType: 'blob',
    })
    const blobUrl = window.URL.createObjectURL(new Blob([resp.data], { type: 'text/csv;charset=utf-8;' }))
    const link = document.createElement('a')
    link.href = blobUrl
    link.setAttribute('download', filename)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(blobUrl)
  }

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const tab = params.get('tab')
    const runParam = params.get('run')
    if (tab === 'create' || tab === 'strategies' || tab === 'detail' || tab === 'records') {
      setMainTab(tab as MainTab)
    }
    if (runParam && /^\d+$/.test(runParam)) {
      setSelectedRunId(Number(runParam))
      setMainTab('detail')
    }
  }, [])

  useEffect(() => {
    if (!mounted || !isAuthenticated()) return
    const fetchStrategies = async () => {
      try {
        const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/strategies`, {
          headers: getAuthHeader(),
        })
        // 下拉仅展示可用策略：不可用策略已在后端判定（无信号/契约不完整），
        // 前端不再把「合法参数但稳定 0 命中」的策略透出给用户。
        const list: Strategy[] = Array.isArray(resp.data?.data)
          ? (resp.data.data as Strategy[]).filter((s) => s.usable)
          : []
        setStrategies(list)
        if (list.length > 0) {
          setStrategyId(list[0].strategy_id)
          const defaults: Record<string, string> = {}
          ;(list[0].param_schema || []).forEach((p: Strategy['param_schema'][number]) => {
            defaults[p.key] = String(p.default ?? '')
          })
          setStrategyParams(defaults)
        }
      } catch (err) {
        if (handleAuthError(err)) return
        setError('加载策略列表失败')
      }
    }

    fetchStrategies()
    fetchJobs()
    fetchObservability()
    // 提交前预检所需的股票池统计（板块数量/是否含 ST），用于展示预计扫描数量。
    apiClient
      .get(`${API_BASE_URL}/api/backtest/universe/stats`, { headers: getAuthHeader() })
      .then((resp: { data?: { data?: import('./components/types').UniverseStats } }) => setUniverseStats(resp.data?.data))
      .catch(() => setUniverseStats(undefined))
  }, [fetchJobs, fetchObservability, mounted])

  useEffect(() => {
    if (!mounted) return
    fetchRuns(runsPage, runsPageSize)
  }, [fetchRuns, runsPage, runsPageSize, mounted])

  useEffect(() => {
    if (!mounted) return
    fetchStrategyManagementList(strategyManagementPage, strategyManagementPageSize, strategyManagementQuery, strategyManagementUsable)
  }, [mounted, fetchStrategyManagementList, strategyManagementPage, strategyManagementPageSize, strategyManagementQuery, strategyManagementUsable])

  useEffect(() => {
    if (!mounted || !isAuthenticated()) return
    if (mainTab === 'detail') {
      void fetchDetailRunOptions()
    }
  }, [mounted, mainTab, fetchDetailRunOptions])

  const activeJobs = useMemo(
    () => jobs.filter((j) => ACTIVE_JOB_STATUSES.includes(j.status)),
    [jobs],
  )

  const recordsPolling = useMemo(
    () => mainTab === 'records' && activeJobs.length > 0,
    [mainTab, activeJobs],
  )

  useEffect(() => {
    if (!selectedStrategy) return
    const pending = pendingParamsRef.current
    pendingParamsRef.current = null
    if (pending && pending.strategyId === selectedStrategy.strategy_id) {
      setStrategyParams(pending.params)
      return
    }
    const defaults: Record<string, string> = {}
    selectedStrategy.param_schema.forEach((p) => {
      defaults[p.key] = String(p.default ?? '')
    })
    setStrategyParams(defaults)
  }, [selectedStrategy])

  // 切换到仅支持部分模式的策略时，自动回落到该策略支持的第一个模式，
  // 避免停留在不可用模式上（配合下拉禁用逻辑）。
  useEffect(() => {
    if (!selectedStrategy) return
    const supported = selectedStrategy.supported_modes
    if (Array.isArray(supported) && supported.length > 0 && !supported.includes(mode)) {
      setMode(supported[0] as 'manual_symbols' | 'strategy_select')
    }
  }, [selectedStrategy, mode])

  useEffect(() => {
    if (!recordsPolling) return
    let inFlight = false
    const timer = setInterval(async () => {
      if (inFlight) return
      inFlight = true
      try {
        await Promise.all([fetchJobs(false), fetchRuns(runsPage, runsPageSize)])
      } finally {
        inFlight = false
      }
    }, 10000)
    return () => clearInterval(timer)
  }, [recordsPolling, fetchJobs, fetchRuns, runsPage, runsPageSize])

  useEffect(() => {
    if (!job?.job_id) return
    let inFlight = false
    const timer = setInterval(async () => {
      if (inFlight) return
      inFlight = true
      try {
        const resp = await apiClient.get(`${API_BASE_URL}/api/backtest/jobs/${job.job_id}`, {
          headers: getAuthHeader(),
        })
        const detail = resp.data?.data
        setJob(detail)
        if (detail?.status === 'success') {
          setResult(detail.result)
          clearInterval(timer)
          fetchJobs()
          fetchRuns()
        }
        if (detail?.status === 'failed' || detail?.status === 'cancelled') clearInterval(timer)
      } catch {
        clearInterval(timer)
      } finally {
        inFlight = false
      }
    }, 10000)
    return () => clearInterval(timer)
  }, [fetchJobs, fetchRuns, job?.job_id])

  useEffect(() => {
    if (mainTab !== 'detail' || !selectedRunId) return
    if (detailTab === 'overview' && !detailLoaded.overview && !detailLoading.overview && !detailError.overview) return void loadDetailTabData(selectedRunId, 'overview')
    if (detailTab === 'trades' && !detailLoaded.trades && !detailLoading.trades && !detailError.trades) return void loadDetailTabData(selectedRunId, 'trades')
    if (detailTab === 'rounds' && !detailLoaded.rounds && !detailLoading.rounds && !detailError.rounds) return void loadDetailTabData(selectedRunId, 'rounds')
    if (detailTab === 'snapshots' && !detailLoaded.snapshots && !detailLoading.snapshots && !detailError.snapshots) {
      return void loadDetailTabData(selectedRunId, 'snapshots', undefined, undefined, { benchmarkCode: snapshotBenchmarkCode, compareRunId: snapshotCompareRunId })
    }
    if (detailTab === 'strategy' && !detailLoaded.strategy && !detailLoading.strategy && !detailError.strategy) return void loadDetailTabData(selectedRunId, 'strategy')
  }, [mainTab, selectedRunId, detailTab, detailLoaded, detailLoading, detailError, loadDetailTabData, snapshotBenchmarkCode, snapshotCompareRunId])

  const handleRun = async () => {
    if (!isAuthenticated()) {
      setError('请先登录')
      return
    }
    try {
      setLoading(true)
      setError('')
      setResult(null)
      if (!name.trim()) {
        setError('请填写任务名称')
        return
      }
      if (!strategyId) {
        setError('请选择策略')
        return
      }
      if (!(Number(initialCash) > 0)) {
        setError('初始资金必须大于 0')
        return
      }
      if (!startDate || !endDate || startDate > endDate) {
        setError('请检查回测起止日期')
        return
      }
      const validation = validateStrategyParams(selectedStrategy, strategyParams, mode)
      if (!validation.valid) {
        setError(validation.errors.join('；'))
        return
      }
      if (mode === 'manual_symbols' && parseSymbolList(symbols).length === 0) {
        setError('请填写至少一个股票代码')
        return
      }
      if (mode === 'strategy_select' && boardFilters.length === 0 && universeType === 'all') {
        setError('请至少选择一个板块')
        return
      }
      if (mode === 'strategy_select' && universeType === 'custom' && parseSymbolList(poolSymbols).length === 0) {
        setError('请填写自定义股票池')
        return
      }
      const castParams = buildStrategyParams(selectedStrategy, strategyParams, mode)
      if (mode === 'strategy_select') {
        castParams.boards = boardFilters
        castParams.exclude_st = excludeSt
      }
      const payload = {
        name,
        strategy_id: strategyId,
        strategy_params: castParams,
        mode,
        universe_type: universeType,
        symbols: mode === 'manual_symbols' ? parseSymbolList(symbols) : [],
        pool_symbols: mode === 'strategy_select' && universeType === 'custom' ? parseSymbolList(poolSymbols) : [],
        start_date: startDate,
        end_date: endDate,
        initial_cash: Number(initialCash),
        benchmark: benchmark === '不使用' ? null : benchmark,
        cost_config: {
          commission_rate: Number(costConfig.commission_rate),
          min_commission: Number(costConfig.min_commission),
          stamp_tax_rate: Number(costConfig.stamp_tax_rate),
          slippage_rate: Number(costConfig.slippage_rate),
        },
      }
      const resp = await apiClient.post(`${API_BASE_URL}/api/backtest/jobs`, payload, { headers: getAuthHeader() })
      setJob(resp.data?.data)
      setMainTab('records')
      syncBacktestUrl('records')
      fetchJobs()
      message.success('回测任务已提交，正在后台运行')
    } catch (err) {
      if (handleAuthError(err)) return
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      setError(detail || '回测执行失败')
    } finally {
      setLoading(false)
    }
  }

  const changeTradesPage = (page: number) => {
    if (!selectedRunId) return
    setRunTradesPage(page)
    loadDetailTabData(selectedRunId, 'trades', page, runTradesPageSize)
  }
  const changeTradesPageSize = (size: number) => {
    if (!selectedRunId) return
    setRunTradesPageSize(size)
    setRunTradesPage(1)
    loadDetailTabData(selectedRunId, 'trades', 1, size)
  }
  const changeRoundsPage = (page: number) => {
    if (!selectedRunId) return
    setRunRoundsPage(page)
    loadDetailTabData(selectedRunId, 'rounds', page, runRoundsPageSize)
  }
  const changeRoundsPageSize = (size: number) => {
    if (!selectedRunId) return
    setRunRoundsPageSize(size)
    setRunRoundsPage(1)
    loadDetailTabData(selectedRunId, 'rounds', 1, size)
  }
  const changeSnapshotComparison = (benchmarkCode?: string, compareRunId?: number) => {
    if (!selectedRunId) return
    setSnapshotBenchmarkCode(benchmarkCode)
    setSnapshotCompareRunId(compareRunId)
    loadDetailTabData(selectedRunId, 'snapshots', undefined, undefined, { benchmarkCode, compareRunId })
  }

  const handleUseStrategy = useCallback(
    (sid: string) => {
      const target = strategies.find((s) => s.strategy_id === sid)
      if (!target) {
        message.warning('该策略当前不可用，无法直接回测')
        return
      }
      const defaults: Record<string, string> = {}
      target.param_schema.forEach((p) => {
        defaults[p.key] = String(p.default ?? '')
      })
      if (sid !== strategyId) {
        pendingParamsRef.current = { strategyId: sid, params: defaults }
      }
      setStrategyId(sid)
      setStrategyParams(defaults)
      const supported = target.supported_modes
      if (Array.isArray(supported) && supported.length > 0 && !supported.includes(mode)) {
        setMode(supported[0] as 'manual_symbols' | 'strategy_select')
      }
      changeMainTab('create')
      message.success(`已载入策略：${target.name}`)
    },
    [strategies, strategyId, mode, changeMainTab],
  )

  const handleReuseConfig = useCallback(
    (config: StrategyConfig) => {
      const sid = String(config.strategy_id || '')
      const target = strategies.find((s) => s.strategy_id === sid)
      if (!sid || !target) {
        message.warning('该回测使用的策略当前不可用，无法复用配置')
        return
      }
      const rawParams = (config.strategy_params as Record<string, unknown>) || {}
      const defaults: Record<string, string> = {}
      target.param_schema.forEach((p) => {
        const value = rawParams[p.key]
        defaults[p.key] = value != null ? String(value) : String(p.default ?? '')
      })
      if (sid !== strategyId) {
        pendingParamsRef.current = { strategyId: sid, params: defaults }
      }
      setStrategyId(sid)
      setStrategyParams(defaults)

      const boardsRaw = rawParams.boards
      const storedMode = config.mode
      const inferredMode: 'manual_symbols' | 'strategy_select' =
        storedMode === 'manual_symbols' || storedMode === 'strategy_select'
          ? storedMode
          : boardsRaw != null
            ? 'strategy_select'
            : 'manual_symbols'
      setMode(inferredMode)

      const symbolsConfig = (config.symbols as { preview?: unknown } | undefined) || {}
      const previewList = toStringList(symbolsConfig.preview)
      const symbolsFull = toStringList(config.symbols_full)
      const poolList = toStringList(config.pool_symbols)

      if (inferredMode === 'strategy_select') {
        const resolvedUniverseType: 'all' | 'custom' = config.universe_type === 'custom' ? 'custom' : 'all'
        setUniverseType(resolvedUniverseType)
        if (Array.isArray(boardsRaw)) {
          const boards = boardsRaw.filter((b): b is BoardKey => ['main', 'gem', 'star', 'bse'].includes(String(b)))
          if (boards.length > 0) setBoardFilters(boards)
        }
        setExcludeSt(rawParams.exclude_st !== false)
        if (resolvedUniverseType === 'custom') {
          const pool = poolList.length > 0 ? poolList : symbolsFull.length > 0 ? symbolsFull : previewList
          setPoolSymbols(pool.join(', '))
        } else {
          setPoolSymbols('')
        }
      } else {
        setUniverseType('all')
        const fullSymbols = symbolsFull.length > 0 ? symbolsFull : previewList
        setSymbols(fullSymbols.join(', '))
      }

      const reusedCash = Number(config.initial_cash)
      if (Number.isFinite(reusedCash) && reusedCash > 0) {
        setInitialCash(String(reusedCash))
      }
      const dateRange = config.date_range as { start_date?: string; end_date?: string } | undefined
      if (dateRange?.start_date) setStartDate(dateRange.start_date)
      if (dateRange?.end_date) setEndDate(dateRange.end_date)
      const cost = config.cost_config as Partial<CostConfig> | undefined
      if (cost) setCostConfig({ ...DEFAULT_COST_CONFIG, ...cost })
      const bench = config.benchmark
      setBenchmark(typeof bench === 'string' && bench ? bench : '不使用')
      const meta = config.meta as { name?: string } | undefined
      if (meta?.name) setName(`${meta.name} · 复制`.slice(0, 100))
      changeMainTab('create')
      message.success('已载入上次回测配置，请确认后提交')
    },
    [strategies, strategyId, changeMainTab],
  )

  if (!mounted) {
    return (
      <AppPage>
        <SurfaceCard title="回测中心" description="正在加载策略与记录…">
          <div className="ve-skeleton h-48" />
        </SurfaceCard>
      </AppPage>
    )
  }
  if (!isAuthenticated()) {
    return (
      <AppPage>
        <EmptyState
          title="请先登录"
          description="登录后即可创建回测任务、查看运行观测与结果详情。"
          action={<Link href="/login" className="ve-button-primary">前往登录</Link>}
        />
      </AppPage>
    )
  }

  return (
    <AppPage>
      <PageHeader
        eyebrow="Backtest"
        title="回测中心"
        description="创建回测任务、跟踪运行进度、下钻成交与持仓快照，回溯策略表现。"
        actions={
          mainTab === 'create' ? (
            <Button onClick={() => changeMainTab('records')}>返回记录</Button>
          ) : (
            <Button type="primary" onClick={() => changeMainTab('create')}>
              新建回测
            </Button>
          )
        }
      />

      <div className="space-y-3">
        <MainTabSwitcher activeTab={mainTab} onChange={changeMainTab} />

        {result && mainTab === 'records' ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--success-border)] bg-[var(--success-soft)] px-4 py-3 text-sm text-[var(--success)]">
            <span>
              回测完成{result.run_id ? `：Run #${result.run_id}` : ''}，共 {result.trades?.length || 0} 笔交易。
            </span>
            <div className="flex items-center gap-2">
              {result.run_id ? (
                <button
                  type="button"
                  className="ve-button-primary px-3 py-1.5 text-xs"
                  onClick={() => {
                    loadRunDetail(result.run_id!)
                    setResult(null)
                  }}
                >
                  查看结果
                </button>
              ) : null}
              <button type="button" className="ve-button-secondary px-3 py-1.5 text-xs" onClick={() => setResult(null)}>
                关闭
              </button>
            </div>
          </div>
        ) : null}

        {mainTab === 'create' ? (
          <div id="backtest-panel-create" role="tabpanel" aria-labelledby="backtest-tab-create">
          <BacktestCreatePanel
            name={name}
            strategyId={strategyId}
            strategies={strategies}
            mode={mode}
            universeType={universeType}
            symbols={symbols}
            poolSymbols={poolSymbols}
            initialCash={initialCash}
            startDate={startDate}
            endDate={endDate}
            selectedStrategy={selectedStrategy}
            strategyParams={strategyParams}
            boardFilters={boardFilters}
            excludeSt={excludeSt}
            costConfig={costConfig}
            benchmark={benchmark}
            universeStats={universeStats}
            loading={loading}
            error={error}
            onNameChange={setName}
            onStrategyChange={setStrategyId}
            onModeChange={setMode}
            onUniverseTypeChange={setUniverseType}
            onSymbolsChange={setSymbols}
            onPoolSymbolsChange={setPoolSymbols}
            onInitialCashChange={setInitialCash}
            onStartDateChange={setStartDate}
            onEndDateChange={setEndDate}
            onBoardFilterChange={(board, checked) => {
              setBoardFilters((prev) => {
                if (checked) {
                  if (prev.includes(board)) return prev
                  return [...prev, board]
                }
                return prev.filter((b) => b !== board)
              })
            }}
            onExcludeStChange={setExcludeSt}
            onStrategyParamChange={(k, v) => setStrategyParams((prev) => ({ ...prev, [k]: v }))}
            onCostConfigChange={(k, v) => setCostConfig((prev) => ({ ...prev, [k]: Number(v) }))}
            onBenchmarkChange={setBenchmark}
            onSubmit={() => void handleRun()}
            onCancel={() => changeMainTab('records')}
          />
          </div>
        ) : null}

        {mainTab === 'records' ? (
          <div id="backtest-panel-records" role="tabpanel" aria-labelledby="backtest-tab-records" className="space-y-3">
          <BacktestRecordsPanel
            runs={runs}
            runsLoading={runsLoading}
            jobs={jobs}
            onCancelJob={cancelJob}
            onRetryJob={retryJob}
            pollingActive={recordsPolling}
            onRefresh={() => {
              fetchJobs(false)
              fetchRuns(runsPage, runsPageSize)
            }}
            onViewDetail={loadRunDetail}
            onCreate={() => changeMainTab('create')}
            total={runsTotal}
            page={runsPage}
            pageSize={runsPageSize}
            onPageChange={setRunsPage}
            onPageSizeChange={(size) => {
              setRunsPageSize(size)
              setRunsPage(1)
            }}
            jobsError={jobsError || runsError}
            observability={observability}
            observabilityLoading={observabilityLoading}
            observabilityError={observabilityError}
            onRefreshObservability={fetchObservability}
          />
          </div>
        ) : null}

        {mainTab === 'detail' ? (
          <div id="backtest-panel-detail" role="tabpanel" aria-labelledby="backtest-tab-detail">
          <BacktestDetailPanel
            selectedRunId={selectedRunId}
            detailTab={detailTab}
            onChangeDetailTab={setDetailTab}
            detailLoading={detailLoading}
            runOverview={runOverview}
            runTrades={runTrades}
            runRounds={runRounds}
            runSnapshots={runSnapshots}
            runFacts={runFacts}
            allRuns={detailRunOptions.length > 0 ? detailRunOptions : runs}
            benchmarkCode={snapshotBenchmarkCode}
            compareRunId={snapshotCompareRunId}
            onChangeSnapshotComparison={changeSnapshotComparison}
            runStrategyConfig={runStrategyConfig}
            onDownloadCsv={downloadCsv}
            apiBaseUrl={API_BASE_URL}
            tradesTotal={runTradesTotal}
            tradesPage={runTradesPage}
            tradesPageSize={runTradesPageSize}
            onTradesPageChange={changeTradesPage}
            onTradesPageSizeChange={changeTradesPageSize}
            roundsTotal={runRoundsTotal}
            roundsPage={runRoundsPage}
            roundsPageSize={runRoundsPageSize}
            onRoundsPageChange={changeRoundsPage}
            onRoundsPageSizeChange={changeRoundsPageSize}
            detailError={detailError}
            onRetryTab={retryDetailTab}
            onSelectRun={loadRunDetail}
            onBackToRecords={() => changeMainTab('records')}
            onReuseConfig={handleReuseConfig}
          />
          </div>
        ) : null}

        {mainTab === 'strategies' ? (
          <div id="backtest-panel-strategies" role="tabpanel" aria-labelledby="backtest-tab-strategies">
          <StrategyManagementPanel
            loading={strategyManagementLoading}
            items={strategyManagementItems}
            query={strategyManagementQuery}
            usableFilter={strategyManagementUsable}
            total={strategyManagementTotal}
            page={strategyManagementPage}
            pageSize={strategyManagementPageSize}
            onRefresh={() => fetchStrategyManagementList(strategyManagementPage, strategyManagementPageSize, strategyManagementQuery, strategyManagementUsable)}
            onQueryChange={(value) => {
              setStrategyManagementQuery(value)
              setStrategyManagementPage(1)
            }}
            onUsableFilterChange={(value) => {
              setStrategyManagementUsable(value)
              setStrategyManagementPage(1)
            }}
            onPageChange={setStrategyManagementPage}
            onPageSizeChange={(size) => {
              setStrategyManagementPageSize(size)
              setStrategyManagementPage(1)
            }}
            onUseStrategy={handleUseStrategy}
          />
          </div>
        ) : null}
      </div>
    </AppPage>
  )
}
