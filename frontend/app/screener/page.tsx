'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Alert, Button, Input, Popconfirm, Select, message } from 'antd'
import { isAuthenticated } from '../lib/auth'
import { apiGet, apiPost, getApiErrorMessage } from '../lib/apiClient'
import { usePersistentState } from '../lib/persistentState'
import { AppPage, CompactStatCard, EmptyState, PageHeader } from '../components/ui-shell'
import { ScreenerConfigPanel } from './components/ScreenerConfigPanel'
import { ScanHistoryPanel } from './components/ScanHistoryPanel'
import { ScreenerResultsTable } from './components/ScreenerResultsTable'
import {
  EMPTY_PROGRESS,
  scanStatusLabel,
  type ScanListItem,
  type ScreenerProgress,
  type ScreenerResult,
  type ScreenerScanStatus,
} from './types'
import type { BoardKey, Strategy, UniverseStats } from '../backtest/components/types'
import { buildStrategyParams, validateStrategyParams } from '../backtest/calc'

interface ScanState {
  scan_id: string
  status: ScreenerScanStatus
  strategy_id: string
  strategy_name?: string
  boards: BoardKey[]
  exclude_st: boolean
  progress: ScreenerProgress
  results: ScreenerResult[]
  as_of_date?: string | null
  created_at?: string
  completed_at?: string | null
  error?: string | null
  fromHistory?: boolean
}

interface ScanResponseShape {
  scan_id?: string
  status?: string
  strategy_id?: string
  boards?: string[]
  exclude_st?: boolean
  progress?: ScreenerProgress
  as_of_date?: string | null
  results?: ScreenerResult[]
  error?: string | null
  created_at?: string
  completed_at?: string | null
}

interface ScreenerPreset {
  name: string
  strategyId: string
  strategyParams: Record<string, string>
  boardFilters: BoardKey[]
  excludeSt: boolean
  savedAt: string
}

interface ScanConfigSnapshot {
  strategyId: string
  strategyParams: Record<string, string>
  boards: BoardKey[]
  excludeSt: boolean
}

const IDLE_SCAN: ScanState = {
  scan_id: '',
  status: 'idle',
  strategy_id: '',
  boards: [],
  exclude_st: true,
  progress: EMPTY_PROGRESS,
  results: [],
}

function normalizeStatus(status?: string): ScreenerScanStatus {
  if (status === 'scanning' || status === 'pending' || status === 'running') return 'scanning'
  if (status === 'completed' || status === 'failed' || status === 'cancelled') return status
  return 'idle'
}

function toScanState(
  data: ScanResponseShape,
  opts: { strategyName?: string; fromHistory?: boolean } = {},
): ScanState {
  const progress = data.progress || EMPTY_PROGRESS
  return {
    scan_id: data.scan_id || '',
    status: normalizeStatus(data.status),
    strategy_id: data.strategy_id || '',
    strategy_name: opts.strategyName,
    boards: ((data.boards || []) as BoardKey[]),
    exclude_st: data.exclude_st !== false,
    progress,
    results: data.results || [],
    as_of_date: data.as_of_date ?? progress.as_of_date ?? null,
    created_at: data.created_at || '',
    completed_at: data.completed_at ?? null,
    error: data.error ?? null,
    fromHistory: opts.fromHistory,
  }
}

export default function ScreenerPage() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)

  // Strategy state
  const [strategies, setStrategies] = useState<Strategy[]>([])
  const [strategyId, setStrategyId] = useState('')
  const [strategyParams, setStrategyParams] = useState<Record<string, string>>({})
  const [boardFilters, setBoardFilters] = useState<BoardKey[]>(['main', 'gem', 'star', 'bse'])
  const [excludeSt, setExcludeSt] = useState(true)
  const [universeStats, setUniverseStats] = useState<UniverseStats | undefined>(undefined)
  const [error, setError] = useState('')

  // Scan state
  const [scan, setScan] = useState<ScanState>(IDLE_SCAN)
  const [lastScanConfig, setLastScanConfig] = useState<ScanConfigSnapshot | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const resultsRef = useRef<HTMLDivElement>(null)
  const activeScanIdRef = useRef('')

  // Scan history
  const [scanHistory, setScanHistory] = useState<ScanListItem[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)

  const selectedStrategy = useMemo(
    () => strategies.find((s) => s.strategy_id === strategyId),
    [strategies, strategyId],
  )

  // Presets
  const [presets, setPresets] = usePersistentState<ScreenerPreset[]>(
    'vewealth_screener_presets_v1',
    [],
  )
  const [presetName, setPresetName] = useState('')
  const [presetEditorOpen, setPresetEditorOpen] = useState(false)
  const [selectedPresetName, setSelectedPresetName] = useState<string | undefined>(undefined)
  const pendingParamsRef = useRef<Record<string, string> | null>(null)

  const selectedPreset = useMemo(
    () => presets.find((p) => p.name === selectedPresetName),
    [presets, selectedPresetName],
  )

  const presetDirty = useMemo(() => {
    if (!selectedPreset) return false
    return (
      selectedPreset.strategyId !== strategyId ||
      JSON.stringify(selectedPreset.strategyParams) !== JSON.stringify(strategyParams) ||
      JSON.stringify([...selectedPreset.boardFilters].sort()) !== JSON.stringify([...boardFilters].sort()) ||
      selectedPreset.excludeSt !== excludeSt
    )
  }, [selectedPreset, strategyId, strategyParams, boardFilters, excludeSt])

  useEffect(() => {
    activeScanIdRef.current = scan.scan_id
  }, [scan.scan_id])

  const fetchScanHistory = useCallback(async () => {
    if (!isAuthenticated()) return
    setHistoryLoading(true)
    try {
      const data = await apiGet<{ data?: ScanListItem[]; total?: number }>('/screener/scans')
      setScanHistory(data.data || [])
      setHistoryError(null)
    } catch (err) {
      setHistoryError(getApiErrorMessage(err, '加载扫描历史失败'))
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  const loadScanById = useCallback(
    async (scanId: string) => {
      activeScanIdRef.current = scanId
      try {
        setError('')
        const data = await apiGet<ScanResponseShape>(`/screener/scans/${scanId}`)
        if (activeScanIdRef.current !== scanId) return
        const historyItem = scanHistory.find((item) => item.scan_id === scanId)
        setLastScanConfig(null)
        setScan(toScanState(data, { strategyName: historyItem?.strategy_name, fromHistory: true }))
      } catch (err) {
        setError(getApiErrorMessage(err, '加载扫描结果失败'))
      }
    },
    [scanHistory],
  )

  // Mount + initial data load (strategies, universe stats, scan history + latest result)
  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!mounted || !isAuthenticated()) return
    let cancelled = false

    const loadStrategies = async () => {
      try {
        const data = await apiGet<{ data?: Strategy[] }>('/backtest/strategies')
        if (cancelled) return
        const list: Strategy[] = Array.isArray(data?.data)
          ? (data.data as Strategy[]).filter((s) => s.usable !== false)
          : []
        setStrategies(list)
        if (list.length > 0) {
          setStrategyId(list[0].strategy_id)
          const defaults: Record<string, string> = {}
          list[0].param_schema.forEach((p) => {
            defaults[p.key] = String(p.default ?? '')
          })
          setStrategyParams(defaults)
        } else {
          setError('暂无可用策略，请先在回测中心检查策略状态')
        }
      } catch {
        if (!cancelled) setError('加载策略列表失败')
      }
    }

    const loadInitialHistory = async () => {
      setHistoryLoading(true)
      try {
        const data = await apiGet<{ data?: ScanListItem[]; total?: number }>('/screener/scans')
        if (cancelled) return
        const list = data.data || []
        setScanHistory(list)
        setHistoryError(null)
        if (list.length > 0) {
          const latest = list[0]
          try {
            const detail = await apiGet<ScanResponseShape>(`/screener/scans/${latest.scan_id}`)
            if (!cancelled) {
              activeScanIdRef.current = detail.scan_id || latest.scan_id
              setScan(toScanState(detail, { strategyName: latest.strategy_name, fromHistory: true }))
            }
          } catch {
            /* 历史结果加载失败不阻塞页面 */
          }
        }
      } catch (err) {
        if (!cancelled) setHistoryError(getApiErrorMessage(err, '加载扫描历史失败'))
      } finally {
        if (!cancelled) setHistoryLoading(false)
      }
    }

    void loadStrategies()
    apiGet<{ data?: UniverseStats }>('/backtest/universe/stats')
      .then((resp) => {
        if (!cancelled) setUniverseStats(resp?.data)
      })
      .catch(() => {
        if (!cancelled) setUniverseStats(undefined)
      })
    void loadInitialHistory()

    return () => {
      cancelled = true
    }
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
    const scanId = scan.scan_id
    let inFlight = false
    const timer = setInterval(async () => {
      if (inFlight) return
      inFlight = true
      try {
        const data = await apiGet<ScanResponseShape>(`/screener/scans/${scanId}`)
        // 用户可能已切换到历史扫描或发起新扫描，丢弃过期响应
        if (activeScanIdRef.current !== scanId) return
        const next = toScanState(data, {
          strategyName: scan.strategy_name,
          fromHistory: scan.fromHistory,
        })
        setScan(next)
        if (next.status !== 'scanning') {
          void fetchScanHistory()
        }
      } catch {
        // 轮询失败时保留当前进度，下次重试
      } finally {
        inFlight = false
      }
    }, 2000)
    return () => clearInterval(timer)
  }, [scan.status, scan.scan_id, scan.strategy_name, scan.fromHistory, fetchScanHistory])

  const handleStartScan = useCallback(async () => {
    if (!isAuthenticated()) {
      router.push('/login')
      return
    }
    if (!strategyId) {
      setError('请选择一个可用策略')
      return
    }
    if (boardFilters.length === 0) {
      setError('请至少选择一个板块')
      return
    }
    const validation = validateStrategyParams(selectedStrategy, strategyParams, 'screener')
    if (!validation.valid) {
      setError(validation.errors[0] || '策略参数校验失败')
      return
    }
    try {
      setError('')
      activeScanIdRef.current = ''
      setLastScanConfig({
        strategyId,
        strategyParams: { ...strategyParams },
        boards: [...boardFilters],
        excludeSt,
      })
      setScan({
        scan_id: '',
        status: 'scanning',
        strategy_id: strategyId,
        strategy_name: selectedStrategy?.name,
        boards: [...boardFilters],
        exclude_st: excludeSt,
        progress: EMPTY_PROGRESS,
        results: [],
        fromHistory: false,
      })

      // 与回测入口共用同一套序列化逻辑（schema 驱动的数值 cast），保证相同配置两入口产出一致的信号参数。
      const castParams = buildStrategyParams(selectedStrategy, strategyParams, 'screener')
      const data = await apiPost<ScanResponseShape>('/screener/scan', {
        strategy_id: strategyId,
        strategy_params: castParams,
        boards: boardFilters,
        exclude_st: excludeSt,
      })
      const next = toScanState(data, { strategyName: selectedStrategy?.name, fromHistory: false })
      activeScanIdRef.current = next.scan_id
      setScan(next)
      if (next.status !== 'scanning') void fetchScanHistory()
      if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
        setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
      }
    } catch (err) {
      const msg = getApiErrorMessage(err, '启动扫描失败')
      setError(msg)
      setScan((prev) => ({ ...prev, status: 'failed', error: msg }))
    }
  }, [boardFilters, excludeSt, fetchScanHistory, router, selectedStrategy, strategyId, strategyParams])

  const handleCancelScan = useCallback(async () => {
    if (!scan.scan_id || cancelling) return
    setCancelling(true)
    try {
      const data = await apiPost<ScanResponseShape>(`/screener/scans/${scan.scan_id}/cancel`)
      const next = toScanState(data, { strategyName: scan.strategy_name, fromHistory: scan.fromHistory })
      activeScanIdRef.current = next.scan_id
      setScan(next)
      message.info('已请求取消扫描')
      void fetchScanHistory()
    } catch (err) {
      message.error(getApiErrorMessage(err, '取消扫描失败'))
    } finally {
      setCancelling(false)
    }
  }, [cancelling, fetchScanHistory, scan.fromHistory, scan.scan_id, scan.strategy_name])

  const handleApplyPreset = (name: string | undefined) => {
    setSelectedPresetName(name)
    if (!name) return
    const preset = presets.find((item) => item.name === name)
    if (!preset) return
    if (!strategies.some((item) => item.strategy_id === preset.strategyId)) {
      pendingParamsRef.current = null
      setSelectedPresetName(undefined)
      message.warning('该筛选方案引用的策略已不存在或不可用，无法应用')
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

  const savePreset = (name: string) => {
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
    setPresetEditorOpen(false)
    message.success(`筛选方案「${name}」已保存`)
  }

  const handleSaveNewPreset = () => {
    const name = presetName.trim()
    if (!name) {
      message.warning('请输入筛选方案名称')
      return
    }
    savePreset(name)
  }

  const handleOverwritePreset = () => {
    if (!selectedPresetName) return
    savePreset(selectedPresetName)
  }

  const handleDeletePreset = () => {
    if (!selectedPresetName) return
    setPresets((prev) => prev.filter((item) => item.name !== selectedPresetName))
    setSelectedPresetName(undefined)
    message.success('筛选方案已删除')
  }

  const configDirty = useMemo(() => {
    if (!scan.strategy_id) return false
    if (scan.strategy_id !== strategyId) return true
    if (JSON.stringify([...scan.boards].sort()) !== JSON.stringify([...boardFilters].sort())) return true
    if (scan.exclude_st !== excludeSt) return true
    if (lastScanConfig && !scan.fromHistory) {
      return JSON.stringify(lastScanConfig.strategyParams) !== JSON.stringify(strategyParams)
    }
    return false
  }, [scan, strategyId, boardFilters, excludeSt, strategyParams, lastScanConfig])

  const scanStrategyName = useMemo(() => {
    const id = scan.strategy_id || strategyId
    return strategies.find((s) => s.strategy_id === id)?.name || scan.strategy_name || id
  }, [scan.strategy_id, scan.strategy_name, strategies, strategyId])

  if (!mounted) {
    return (
      <AppPage>
        <div className="ve-panel">
          <div className="ve-skeleton h-48" />
        </div>
      </AppPage>
    )
  }

  if (!isAuthenticated()) {
    return (
      <AppPage>
        <EmptyState
          title="请先登录"
          description="登录后即可使用策略选股，扫描全市场并筛选触发买入信号的标的。"
          action={<a href="/login" className="ve-button-primary">前往登录</a>}
        />
      </AppPage>
    )
  }

  const isScanning = scan.status === 'scanning'

  return (
    <AppPage>
      <PageHeader
        eyebrow="Screener"
        title="策略选股"
        description="选择策略与参数，扫描主板 / 创业板 / 科创板 / 北交所，筛选触发买入信号的标的。"
        actions={<Link href="/depth" className="ve-button-secondary">打开图表工作区</Link>}
      />

      <div className="grid grid-cols-3 gap-2">
        <CompactStatCard
          label="扫描状态"
          value={scanStatusLabel(scan.status)}
          tone={isScanning || scan.status === 'completed' ? 'brand' : 'default'}
        />
        <CompactStatCard
          label="扫描标的"
          value={isScanning ? scan.progress.fetched.toLocaleString() : scan.progress.total.toLocaleString()}
        />
        <CompactStatCard
          label="命中信号"
          value={scan.progress.signal_hits.toLocaleString()}
          tone="positive"
        />
      </div>

      <div className="ve-grid-fixed grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        {/* Left: presets + config + history */}
        <div className="ve-scroll-col space-y-3">
          <section className="ve-panel space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="ve-kv-label">Presets</div>
                <h2 className="text-sm font-semibold text-[var(--text-strong)]">筛选方案</h2>
              </div>
              {selectedPresetName ? (
                <span className={presetDirty ? 'text-[11px] font-medium text-[var(--warn-text)]' : 've-info-pill'}>
                  {presetDirty ? '配置已修改' : '已应用'}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                size="small"
                allowClear
                className="min-w-[150px] flex-1"
                placeholder={presets.length > 0 ? '选择已保存方案' : '暂无已保存方案'}
                value={selectedPresetName}
                disabled={presets.length === 0}
                onChange={(value) => handleApplyPreset(value ? String(value) : undefined)}
                options={presets.map((preset) => ({ label: preset.name, value: preset.name }))}
              />
              {selectedPresetName && presetDirty ? (
                <Button size="small" onClick={handleOverwritePreset}>
                  更新方案
                </Button>
              ) : null}
              {selectedPresetName ? (
                <Popconfirm title={`删除方案「${selectedPresetName}」？`} onConfirm={handleDeletePreset}>
                  <Button size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              ) : null}
              <Button size="small" onClick={() => setPresetEditorOpen((v) => !v)}>
                {presetEditorOpen ? '收起' : '保存为方案'}
              </Button>
            </div>
            {presetEditorOpen ? (
              <div className="flex items-center gap-2">
                <Input
                  size="small"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="方案名称，如：GMM 低吸"
                  maxLength={30}
                  onPressEnter={handleSaveNewPreset}
                />
                <Button size="small" type="primary" onClick={handleSaveNewPreset}>
                  保存
                </Button>
              </div>
            ) : null}
            <p className="text-[11px] leading-5 text-[var(--text-dim)]">
              保存在本地浏览器，可复用策略 / 参数 / 板块与 ST 过滤设置。
            </p>
          </section>

          <ScreenerConfigPanel
            strategyId={strategyId}
            strategies={strategies}
            selectedStrategy={selectedStrategy}
            strategyParams={strategyParams}
            boardFilters={boardFilters}
            excludeSt={excludeSt}
            universeStats={universeStats}
            scanning={isScanning}
            cancelling={cancelling}
            hasScan={Boolean(scan.scan_id)}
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
            onStartScan={() => void handleStartScan()}
            onCancelScan={scan.scan_id ? () => void handleCancelScan() : undefined}
          />

          <ScanHistoryPanel
            scans={scanHistory}
            loading={historyLoading}
            error={historyError}
            activeScanId={scan.scan_id}
            onSelect={(id) => void loadScanById(id)}
            onRefresh={() => void fetchScanHistory()}
          />
        </div>

        {/* Right: results */}
        <div ref={resultsRef} className="ve-scroll-col min-w-0 space-y-3">
          {error ? (
            <Alert type="error" message={error} closable onClose={() => setError('')} />
          ) : null}

          <ScreenerResultsTable
            results={scan.results}
            status={scan.status}
            progress={scan.progress}
            strategyId={scan.strategy_id || strategyId}
            strategyName={scanStrategyName}
            boards={scan.strategy_id ? scan.boards : boardFilters}
            asOfDate={scan.as_of_date ?? scan.progress.as_of_date}
            fromHistory={scan.fromHistory}
            configDirty={configDirty}
            cancelling={cancelling}
            errorMessage={scan.error}
            onCancel={isScanning && scan.scan_id ? () => void handleCancelScan() : undefined}
            onRetry={() => void handleStartScan()}
            onRescan={() => void handleStartScan()}
          />
        </div>
      </div>
    </AppPage>
  )
}
