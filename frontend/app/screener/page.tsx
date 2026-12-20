'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Input, Select, message } from 'antd'
import { isAuthenticated } from '../lib/auth'
import { apiGet, apiPost, getApiErrorMessage } from '../lib/apiClient'
import { usePersistentState } from '../lib/persistentState'
import { AppPage, MetricCard } from '../components/ui-shell'
import { ScreenerConfigPanel } from './components/ScreenerConfigPanel'
import {
  ScreenerResultsTable,
  type ScreenerProgress,
  type ScreenerResult,
} from './components/ScreenerResultsTable'
import type { Strategy, UniverseStats } from '../backtest/components/types'
import { buildStrategyParams } from '../backtest/calc'


const EMPTY_PROGRESS: ScreenerProgress = {
  total: 0,
  fetched: 0,
  data_ok: 0,
  data_failed: 0,
  evaluated: 0,
  signal_hits: 0,
  rejected: 0,
  stale_data_count: 0,
  as_of_date: null,
}

interface ScanState {
  scan_id: string
  status: 'idle' | 'scanning' | 'completed' | 'failed'
  progress: ScreenerProgress
  results: ScreenerResult[]
  error?: string | null
}

interface ScreenerPreset {
  name: string
  strategyId: string
  strategyParams: Record<string, string>
  boardFilters: Array<'main' | 'gem' | 'star' | 'bse'>
  excludeSt: boolean
  savedAt: string
}

export default function ScreenerPage() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)

  // Strategy state
  const [strategies, setStrategies] = useState<Strategy[]>([])
  const [strategyId, setStrategyId] = useState('')
  const [strategyParams, setStrategyParams] = useState<Record<string, string>>({})
  // 「全市场」默认勾选全部板块，而非仅主板，避免文案与实际范围不一致。
  const [boardFilters, setBoardFilters] = useState<Array<'main' | 'gem' | 'star' | 'bse'>>(['main', 'gem', 'star', 'bse'])
  const [excludeSt, setExcludeSt] = useState(true)
  const [universeStats, setUniverseStats] = useState<UniverseStats | undefined>(undefined)
  const [error, setError] = useState('')

  // Scan state
  const [scan, setScan] = useState<ScanState>({
    scan_id: '',
    status: 'idle',
    progress: EMPTY_PROGRESS,
    results: [],
  })

  const selectedStrategy = useMemo(
    () => strategies.find((s) => s.strategy_id === strategyId),
    [strategies, strategyId],
  )
  const [presets, setPresets] = usePersistentState<ScreenerPreset[]>(
    'vewealth_screener_presets_v1',
    [],
  )
  const [presetName, setPresetName] = useState('')
  const [selectedPresetName, setSelectedPresetName] = useState<string | undefined>(undefined)
  const pendingParamsRef = useRef<Record<string, string> | null>(null)

  // Fetch strategies on mount
  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!mounted || !isAuthenticated()) return
    const fetchStrategies = async () => {
      try {
        const data = await apiGet<{ data?: Strategy[] }>('/backtest/strategies')
        const list: Strategy[] = Array.isArray(data?.data)
          ? (data.data as Strategy[])
          : []
        setStrategies(list)
        if (list.length > 0) {
          setStrategyId(list[0].strategy_id)
          const defaults: Record<string, string> = {}
          list[0].param_schema.forEach((p) => {
            defaults[p.key] = String(p.default ?? '')
          })
          setStrategyParams(defaults)
        }
      } catch {
        setError('加载策略列表失败')
      }
    }
    fetchStrategies()
    // 提交前预检所需的股票池统计（板块数量/是否含 ST）。
    apiGet<{ data?: UniverseStats }>('/backtest/universe/stats')
      .then((resp) => setUniverseStats(resp?.data))
      .catch(() => setUniverseStats(undefined))
  }, [mounted])

  // Sync param defaults when strategy changes
  useEffect(() => {
    if (!selectedStrategy) return
    if (pendingParamsRef.current) {
      setStrategyParams(pendingParamsRef.current)
      pendingParamsRef.current = null
      return
    }
    const defaults: Record<string, string> = {}
    selectedStrategy.param_schema.forEach((p) => {
      defaults[p.key] = String(p.default ?? '')
    })
    setStrategyParams(defaults)
  }, [selectedStrategy])

  // Poll scan status
  useEffect(() => {
    if (scan.status !== 'scanning' || !scan.scan_id) return
    let inFlight = false
    const timer = setInterval(async () => {
      if (inFlight) return
      inFlight = true
      try {
        const data = await apiGet<{
          scan_id: string
          status: ScanState['status']
          progress?: ScreenerProgress
          results?: ScreenerResult[]
          error?: string | null
        }>(`/screener/scans/${scan.scan_id}`)
        setScan({
          scan_id: data.scan_id,
          status: data.status,
          progress: data.progress || EMPTY_PROGRESS,
          results: data.results || [],
          error: data.error,
        })
      } catch {
        // ignore polling errors
      } finally {
        inFlight = false
      }
    }, 2500)
    return () => clearInterval(timer)
  }, [scan.status, scan.scan_id])

  const handleStartScan = async () => {
    if (!isAuthenticated()) {
      router.push('/login')
      return
    }
    try {
      setError('')
      setScan({
        scan_id: '',
        status: 'scanning',
        progress: EMPTY_PROGRESS,
        results: [],
      })

      // 与回测入口共用同一套序列化逻辑（schema 驱动的数值 cast），保证相同配置两入口产出一致的信号参数。
      const castParams = buildStrategyParams(selectedStrategy, strategyParams, 'screener')

      const data = await apiPost<{
        scan_id: string
        status: ScanState['status']
        progress?: ScreenerProgress
        results?: ScreenerResult[]
        error?: string | null
      }>('/screener/scan', {
        strategy_id: strategyId,
        strategy_params: castParams,
        boards: boardFilters,
        exclude_st: excludeSt,
      })
      setScan({
        scan_id: data.scan_id,
        status: data.status,
        progress: data.progress || EMPTY_PROGRESS,
        results: data.results || [],
        error: data.error,
      })
    } catch (err) {
      const msg = getApiErrorMessage(err, '启动扫描失败')
      setError(msg)
      setScan((prev) => ({ ...prev, status: 'failed', error: msg }))
    }
  }

  const handleSavePreset = () => {
    const name = presetName.trim()
    if (!name) {
      message.warning('请输入筛选方案名称')
      return
    }
    const preset: ScreenerPreset = {
      name,
      strategyId,
      strategyParams: { ...strategyParams },
      boardFilters: [...boardFilters],
      excludeSt,
      savedAt: new Date().toISOString(),
    }
    setPresets((prev) => [preset, ...prev.filter((item) => item.name !== name)].slice(0, 20))
    setSelectedPresetName(name)
    setPresetName('')
    message.success('筛选方案已保存')
  }

  const handleApplyPreset = (name: string | undefined) => {
    setSelectedPresetName(name)
    if (!name) return
    const preset = presets.find((item) => item.name === name)
    if (!preset) return
    if (!strategies.some((item) => item.strategy_id === preset.strategyId)) {
      pendingParamsRef.current = null
      setSelectedPresetName(undefined)
      message.warning('该筛选方案引用的策略已不存在，无法应用')
      return
    }
    pendingParamsRef.current = null
    if (preset.strategyId !== strategyId) {
      pendingParamsRef.current = { ...preset.strategyParams }
      setStrategyId(preset.strategyId)
    } else {
      setStrategyParams({ ...preset.strategyParams })
    }
    setBoardFilters([...preset.boardFilters])
    setExcludeSt(preset.excludeSt)
    message.success(`已应用方案：${name}`)
  }

  const handleDeletePreset = (name: string | undefined) => {
    if (!name) return
    setPresets((prev) => prev.filter((item) => item.name !== name))
    setSelectedPresetName(undefined)
  }

  if (!mounted) {
    return <div className="mx-auto max-w-3xl px-4 py-10">加载中...</div>
  }

  if (!isAuthenticated()) {
    return <div className="mx-auto max-w-3xl px-4 py-10">请先登录后使用选股功能。</div>
  }

  return (
    <AppPage>
      {/* Metric cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <MetricCard
          label="可选策略"
          value={strategies.length.toLocaleString()}
          meta="已注册的选股策略"
          tone="brand"
          icon="◎"
        />
        <MetricCard
          label="扫描标的"
          value={
            scan.status === 'scanning'
              ? scan.progress.fetched.toLocaleString()
              : scan.progress.total.toLocaleString()
          }
          meta={scan.status === 'completed' ? '已完成扫描' : scan.status === 'scanning' ? '扫描中…' : '待扫描'}
          icon="▤"
        />
        <MetricCard
          label="命中信号"
          value={scan.progress.signal_hits.toLocaleString()}
          meta={
            scan.status === 'completed'
              ? `as-of ${scan.progress.as_of_date ?? '—'}`
              : scan.status === 'scanning'
                ? '实时更新'
                : '—'
          }
          tone="positive"
          icon="▲"
        />
      </div>

      {/* Saved filter presets */}
      <section className="ve-panel flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-[var(--text-strong)]">筛选方案</span>
        <Select
          size="small"
          allowClear
          placeholder="选择已保存方案"
          value={selectedPresetName}
          onChange={(value) => handleApplyPreset(value ? String(value) : undefined)}
          style={{ width: 180 }}
          options={presets.map((preset) => ({ label: preset.name, value: preset.name }))}
        />
        <Input
          size="small"
          value={presetName}
          onChange={(e) => setPresetName(e.target.value)}
          placeholder="方案名称"
          style={{ width: 150 }}
          onPressEnter={handleSavePreset}
        />
        <Button size="small" onClick={handleSavePreset}>保存当前配置</Button>
        {selectedPresetName ? (
          <Button size="small" danger onClick={() => handleDeletePreset(selectedPresetName)}>
            删除方案
          </Button>
        ) : null}
        <span className="text-xs text-[var(--text-dim)]">保存在本地浏览器，快速复用策略 / 参数 / 板块筛选。</span>
      </section>

      {/* Config panel */}
      <ScreenerConfigPanel
        strategyId={strategyId}
        strategies={strategies}
        selectedStrategy={selectedStrategy}
        strategyParams={strategyParams}
        boardFilters={boardFilters}
        excludeSt={excludeSt}
        universeStats={universeStats}
        scanning={scan.status === 'scanning'}
        onStrategyChange={setStrategyId}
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
        onStrategyParamChange={(k, v) =>
          setStrategyParams((prev) => ({ ...prev, [k]: v }))
        }
        onStartScan={handleStartScan}
      />

      {/* Error */}
      {error ? (
        <Alert type="error" message={error} closable onClose={() => setError('')} />
      ) : null}

      {/* Scan failed */}
      {scan.status === 'failed' ? (
        <Alert
          type="error"
          message="扫描失败"
          description={scan.error || '未知错误'}
          closable
        />
      ) : null}

      {/* Results table */}
      <ScreenerResultsTable
        results={scan.results}
        status={scan.status}
        progress={scan.progress}
        strategyId={strategyId}
      />
    </AppPage>
  )
}
