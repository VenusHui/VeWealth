import { Component, type ReactNode, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Collapse,
  Descriptions,
  Empty,
  Segmented,
  Select,
  Slider,
  Space,
  Tag,
  Typography,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts'
import { LoadingHint } from './LoadingHint'
import { SurfaceCard } from '../../components/ui-shell'
import { StatusTag } from './statusLabels'
import { HEADLINE_SUMMARY_KEYS, orderedSummaryKeys, summaryMetricMeta } from '../format'
import { BacktestTable } from './BacktestTable'
import { FunnelCard } from './FunnelCard'
import { formatDrawdownPct, formatPct, marketClassByDrawdown, marketClassByValue } from '../../lib/marketColors'
import {
  buildComparisonChartData,
  clampIndex,
  compareSnapshotHoldings,
  fmtSymbolLabel,
  normalizeEquityByDate,
} from '../calc'
import type {
  BacktestOverview,
  DetailTab,
  RoundRow,
  RunItem,
  SnapshotHolding,
  SnapshotRow,
  StrategyConfig,
  TradeRow,
  BacktestFacts,
} from './types'

const detailTabs: { key: DetailTab; label: string }[] = [
  { key: 'overview', label: '概览' },
  { key: 'trades', label: '成交明细' },
  { key: 'rounds', label: '回合交易' },
  { key: 'snapshots', label: '持仓快照' },
  { key: 'strategy', label: '策略配置' },
]

const benchmarkOptions = [
  { label: '上证综指', value: '000001.SH' },
  { label: '深证成指', value: '399001.SZ' },
  { label: '创业板指', value: '399006.SZ' },
  { label: '沪深300', value: '000300.SH' },
]

class SnapshotErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    // eslint-disable-next-line no-console
    console.error('Snapshot panel render error', error)
  }

  render() {
    if (this.state.hasError) {
      return <Alert type="error" message="快照图表渲染异常，请刷新页面重试" />
    }
    return this.props.children
  }
}

function TabErrorAlert({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Alert
      type="error"
      showIcon
      message="数据加载失败"
      description={message}
      action={<Button size="small" type="primary" onClick={onRetry}>重试</Button>}
    />
  )
}

const tradeColumns: ColumnsType<TradeRow> = [
  { title: '时间', dataIndex: 'datetime', key: 'datetime', width: 180, ellipsis: true },
  {
    title: '标的',
    dataIndex: 'symbol',
    key: 'symbol',
    width: 170,
    render: (_, r) => fmtSymbolLabel(r.symbol, r.stock_name),
  },
  { title: '方向', dataIndex: 'side', key: 'side', width: 80 },
  { title: '价格', dataIndex: 'price', key: 'price', width: 100, align: 'right' },
  { title: '数量', dataIndex: 'qty', key: 'qty', width: 90, align: 'right' },
  { title: '金额', dataIndex: 'amount', key: 'amount', width: 120, align: 'right' },
  { title: '手续费', dataIndex: 'fee', key: 'fee', width: 100, align: 'right' },
  { title: '原因', dataIndex: 'reason', key: 'reason', ellipsis: true, render: (v) => v || '-' },
]

const roundColumns: ColumnsType<RoundRow> = [
  {
    title: '标的',
    dataIndex: 'symbol',
    key: 'symbol',
    width: 170,
    render: (_, r) => fmtSymbolLabel(r.symbol, r.stock_name),
  },
  {
    title: '开仓',
    key: 'open',
    width: 220,
    ellipsis: true,
    render: (_, r) => `${r.open_time || '-'} @ ${r.open_price ?? '-'}`,
  },
  {
    title: '平仓',
    key: 'close',
    width: 220,
    ellipsis: true,
    render: (_, r) => `${r.close_time || '-'} @ ${r.close_price ?? '-'}`,
  },
  { title: '持有天数', dataIndex: 'holding_days', key: 'holding_days', width: 100, align: 'right' },
  {
    title: '收益率',
    dataIndex: 'pnl_ratio',
    key: 'pnl_ratio',
    width: 100,
    align: 'right',
    render: (v) => <span className={marketClassByValue(v)}>{formatPct(v)}</span>,
  },
  {
    title: '盈亏',
    dataIndex: 'pnl_amount',
    key: 'pnl_amount',
    width: 120,
    align: 'right',
    render: (v) => <span className={marketClassByValue(v)}>{v ?? '-'}</span>,
  },
  { title: '退出原因', dataIndex: 'exit_reason', key: 'exit_reason', ellipsis: true, render: (v) => v || '-' },
]

const holdingColumns: ColumnsType<SnapshotHolding> = [
  {
    title: '标的',
    dataIndex: 'symbol',
    key: 'symbol',
    width: 170,
    render: (_, r) => fmtSymbolLabel(r.symbol, r.stock_name),
  },
  { title: '数量', dataIndex: 'qty', key: 'qty', align: 'right', width: 90 },
  { title: '现价', dataIndex: 'last_price', key: 'last_price', align: 'right', width: 90 },
  { title: '市值', dataIndex: 'market_value', key: 'market_value', align: 'right', width: 120 },
  { title: '权重', dataIndex: 'weight', key: 'weight', align: 'right', width: 90 },
  {
    title: '状态',
    dataIndex: 'position_status',
    key: 'position_status',
    width: 100,
    render: (v) => (v === 'closed_today' ? <Tag color="gold">当日清仓</Tag> : '-'),
  },
]

function runOptionLabel(run: { id: number; name?: string }): string {
  const name = (run.name || '').trim()
  if (!name || name === `Run #${run.id}`) return `#${run.id}`
  return `#${run.id} ${name}`
}

function formatSummaryMetric(key: string, value: unknown): { text: string; className: string } {
  const meta = summaryMetricMeta(key)
  if (value == null || value === '') return { text: '—', className: 'text-[var(--text-strong)]' }
  if (meta.kind === 'pct') return { text: formatPct(value), className: marketClassByValue(value) }
  if (meta.kind === 'drawdown') return { text: formatDrawdownPct(value), className: marketClassByDrawdown(value) }
  if (meta.kind === 'integer') {
    const num = Number(value)
    if (!Number.isFinite(num)) return { text: String(value), className: 'text-[var(--text-strong)]' }
    return { text: Math.round(num).toLocaleString(), className: 'text-[var(--text-strong)]' }
  }
  if (meta.kind === 'number') {
    const num = Number(value)
    if (!Number.isFinite(num)) return { text: String(value), className: 'text-[var(--text-strong)]' }
    return { text: num.toFixed(2), className: 'text-[var(--text-strong)]' }
  }
  return { text: String(value), className: 'text-[var(--text-strong)]' }
}

export function BacktestDetailPanel({
  selectedRunId,
  detailTab,
  onChangeDetailTab,
  detailLoading,
  runOverview,
  runTrades,
  runRounds,
  runSnapshots,
  runFacts,
  allRuns,
  benchmarkCode,
  compareRunId,
  onChangeSnapshotComparison,
  runStrategyConfig,
  onDownloadCsv,
  apiBaseUrl,
  tradesTotal,
  tradesPage,
  tradesPageSize,
  onTradesPageChange,
  onTradesPageSizeChange,
  roundsTotal,
  roundsPage,
  roundsPageSize,
  onRoundsPageChange,
  onRoundsPageSizeChange,
  detailError,
  onRetryTab,
  onSelectRun,
  onBackToRecords,
  onReuseConfig,
}: {
  selectedRunId: number | null
  detailTab: DetailTab
  onChangeDetailTab: (tab: DetailTab) => void
  detailLoading: Record<DetailTab, boolean>
  runOverview: BacktestOverview | null
  runTrades: TradeRow[]
  runRounds: RoundRow[]
  runSnapshots: SnapshotRow[]
  runFacts: BacktestFacts | null
  allRuns: RunItem[]
  benchmarkCode?: string
  compareRunId?: number
  onChangeSnapshotComparison: (benchmarkCode?: string, compareRunId?: number) => void
  runStrategyConfig: StrategyConfig | null
  onDownloadCsv: (url: string, filename: string) => void
  apiBaseUrl: string
  tradesTotal: number
  tradesPage: number
  tradesPageSize: number
  onTradesPageChange: (page: number) => void
  onTradesPageSizeChange: (size: number) => void
  roundsTotal: number
  roundsPage: number
  roundsPageSize: number
  onRoundsPageChange: (page: number) => void
  onRoundsPageSizeChange: (size: number) => void
  detailError: Record<DetailTab, string | null>
  onRetryTab: (tab: DetailTab) => void
  onSelectRun: (runId: number) => void
  onBackToRecords?: () => void
  onReuseConfig?: (config: StrategyConfig) => void
}) {
  const filterSummary = (runStrategyConfig?.filter_summary as Record<string, unknown>) || {}
  const symbols = (runStrategyConfig?.symbols as Record<string, unknown>) || {}

  const snapshotItems = useMemo(() => runSnapshots || [], [runSnapshots])
  const factsCurve = useMemo(() => runFacts?.equity_curve_daily || [], [runFacts])
  const factsPositions = useMemo(() => runFacts?.positions_daily_eod || [], [runFacts])
  const snapshotDateItems = useMemo(() => {
    const dates = Array.from(new Set(factsCurve.map((x) => x.trade_date).filter(Boolean))).sort()
    return dates
  }, [factsCurve])
  const [snapshotIndex, setSnapshotIndex] = useState(0)

  useEffect(() => {
    if (snapshotDateItems.length > 0) {
      setSnapshotIndex(snapshotDateItems.length - 1)
      return
    }
    if (snapshotItems.length === 0) {
      setSnapshotIndex(0)
      return
    }
    setSnapshotIndex(snapshotItems.length - 1)
  }, [snapshotDateItems.length, snapshotItems.length])

  const hasFactsTimeline = snapshotDateItems.length > 0
  const benchmarkByDate = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of runFacts?.benchmark_curve_daily || []) {
      if (p.trade_date && p.value_norm != null) map.set(p.trade_date, Number(p.value_norm))
    }
    return map
  }, [runFacts])
  const compareByDate = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of runFacts?.compare_run_curve_daily || []) {
      if (p.trade_date && p.value_norm != null) map.set(p.trade_date, Number(p.value_norm))
    }
    return map
  }, [runFacts])
  const mainNormByDate = useMemo(() => normalizeEquityByDate(factsCurve), [factsCurve])
  const comparisonChartData = useMemo(
    () => buildComparisonChartData(snapshotDateItems, mainNormByDate, benchmarkByDate, compareByDate),
    [snapshotDateItems, mainNormByDate, benchmarkByDate, compareByDate],
  )

  const timelineDates = useMemo(
    () => (hasFactsTimeline ? comparisonChartData.map((x) => x.trade_date) : snapshotItems.map((x) => x.snapshot_time || '')),
    [hasFactsTimeline, comparisonChartData, snapshotItems]
  )
  const maxTimelineIndex = Math.max(timelineDates.length - 1, 0)
  const safeSnapshotIndex = clampIndex(snapshotIndex, maxTimelineIndex)

  const currentTradeDate = timelineDates[safeSnapshotIndex]
  const currentCurvePoint = factsCurve.find((x) => x.trade_date === currentTradeDate)

  const compareRunOptions = useMemo(
    () => (allRuns || [])
      .filter((r) => selectedRunId == null || r.id !== selectedRunId)
      .map((r) => ({ label: runOptionLabel(r), value: r.id })),
    [allRuns, selectedRunId]
  )

  const currentSnapshotHoldings = useMemo(() => {
    if (!currentTradeDate) return []
    return factsPositions
      .filter((x) => x.trade_date === currentTradeDate)
      .sort(compareSnapshotHoldings)
      .map((x) => ({ ...x, trade_date: currentTradeDate }))
  }, [factsPositions, currentTradeDate])

  const currentSnapshot = snapshotItems[safeSnapshotIndex]

  const selectedRun = useMemo(
    () => (allRuns || []).find((r) => r.id === selectedRunId) || null,
    [allRuns, selectedRunId],
  )
  const summarySource = ((runOverview?.summary || selectedRun?.summary || {}) as Record<string, unknown>)
  const runName = selectedRun?.name || runOverview?.name || (selectedRunId ? `Run #${selectedRunId}` : '')
  const runStrategy = selectedRun?.strategy_id || runOverview?.strategy_id || ''
  const runRange = selectedRun
    ? `${selectedRun.start_date} ~ ${selectedRun.end_date}`
    : runOverview
      ? `${runOverview.start_date} ~ ${runOverview.end_date}`
      : ''
  const runStatus = selectedRun?.status || runOverview?.status || ''
  const runCreatedAt = selectedRun?.created_at || runOverview?.created_at

  const runOptions = useMemo(() => {
    const list = [...(allRuns || [])]
    if (selectedRunId != null && !list.some((r) => r.id === selectedRunId)) {
      list.unshift({
        id: selectedRunId,
        name: '',
        status: '',
        strategy_id: '',
        start_date: '',
        end_date: '',
        created_at: '',
      })
    }
    return list.map((r) => ({ value: r.id, label: runOptionLabel(r) }))
  }, [allRuns, selectedRunId])

  const tabOptions = detailTabs.map((tab) => ({
    label:
      tab.key === 'trades' && tradesTotal > 0
        ? `${tab.label} (${tradesTotal})`
        : tab.key === 'rounds' && roundsTotal > 0
          ? `${tab.label} (${roundsTotal})`
          : tab.label,
    value: tab.key,
  }))

  return (
    <SurfaceCard
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>回测详情</span>
          {selectedRunId ? <span className="ve-info-pill">Run #{selectedRunId}</span> : null}
        </span>
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Select
            size="small"
            showSearch
            optionFilterProp="label"
            placeholder="切换回测记录"
            value={selectedRunId ?? undefined}
            onChange={(value) => onSelectRun(Number(value))}
            options={runOptions}
            style={{ width: 220, maxWidth: '100%' }}
            notFoundContent="暂无回测记录"
          />
          {onBackToRecords ? (
            <Button size="small" onClick={onBackToRecords}>
              返回记录
            </Button>
          ) : null}
        </div>
      }
    >
      {!selectedRunId ? (
        <div className="ve-empty-state">
          <div className="space-y-3 text-center">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[var(--text-strong)]">选择一条回测记录查看详情</h3>
              <p className="text-xs text-[var(--text-muted)]">可从上方下拉框选择，或在「回测记录」中点击任意一行。</p>
            </div>
            {allRuns.length > 0 ? (
              <div className="flex flex-wrap justify-center gap-2">
                {allRuns.slice(0, 4).map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => onSelectRun(run.id)}
                    className="ve-button-secondary px-2.5 py-1.5 text-xs"
                  >
                    #{run.id} {run.name}
                  </button>
                ))}
              </div>
            ) : null}
            {onBackToRecords ? (
              <button type="button" className="ve-button-primary" onClick={onBackToRecords}>
                前往回测记录
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-[var(--text-strong)]">{runName}</h3>
              {runStatus ? <StatusTag status={runStatus} /> : null}
              {runStrategy ? <span className="ve-info-pill">{runStrategy}</span> : null}
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-dim)]">
              {runRange ? <span>{runRange}</span> : null}
              {runCreatedAt ? <span>创建于 {new Date(runCreatedAt).toLocaleString()}</span> : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {HEADLINE_SUMMARY_KEYS.map((key) => {
              const meta = summaryMetricMeta(key)
              const formatted = formatSummaryMetric(key, summarySource[key])
              return (
                <div key={key} className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
                  <div className="ve-kv-label truncate">{meta.label}</div>
                  <div className={`mt-0.5 text-base font-semibold tabular-nums ${formatted.className}`}>{formatted.text}</div>
                </div>
              )
            })}
          </div>

          <div className="sticky top-0 z-10 -mx-1 overflow-x-auto bg-[var(--panel)] px-1 py-1">
            <Segmented
              value={detailTab}
              options={tabOptions}
              onChange={(value) => onChangeDetailTab(value as DetailTab)}
            />
          </div>

          {detailTab === 'overview' && (
            detailLoading.overview ? (
              <LoadingHint text="概览数据加载中..." />
            ) : detailError.overview ? (
              <TabErrorAlert message={detailError.overview} onRetry={() => onRetryTab('overview')} />
            ) : (
              <Space direction="vertical" size={16} className="w-full">
                <FunnelCard diagnostics={runOverview?.diagnostics} warnings={runOverview?.warnings} />
                <div>
                  <div className="mb-2 text-xs font-semibold text-[var(--text-strong)]">关键指标</div>
                  <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
                    {orderedSummaryKeys(runOverview?.summary as Record<string, unknown> | undefined).map((k) => {
                      const meta = summaryMetricMeta(k)
                      const formatted = formatSummaryMetric(k, (runOverview?.summary as Record<string, unknown>)?.[k])
                      return (
                        <div key={k} className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2.5">
                          <div className="ve-kv-label truncate">{meta.label}</div>
                          <div className={`mt-0.5 text-base font-semibold tabular-nums ${formatted.className}`}>
                            {formatted.text}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
                <div className="ve-chart-box h-[360px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={runOverview?.equity_curve || []} margin={{ top: 10, right: 20, left: 20, bottom: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                      <XAxis dataKey="datetime" tick={{ fontSize: 11, fill: 'var(--text-dim)' }} tickLine={false} axisLine={{ stroke: 'var(--border-subtle)' }} minTickGap={40} />
                      <YAxis tick={{ fontSize: 11, fill: 'var(--text-dim)' }} tickLine={false} axisLine={{ stroke: 'var(--border-subtle)' }} domain={['dataMin', 'dataMax']} />
                      <Tooltip
                        contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-strong)' }}
                        labelStyle={{ color: 'var(--text-muted)' }}
                      />
                      <Line type="monotone" dataKey="equity" stroke="var(--brand)" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Space>
            )
          )}

          {detailTab === 'trades' && (
            detailLoading.trades ? (
              <LoadingHint text="成交明细加载中..." />
            ) : detailError.trades ? (
              <TabErrorAlert message={detailError.trades} onRetry={() => onRetryTab('trades')} />
            ) : (
              <Space direction="vertical" size={12} className="w-full">
                <Button onClick={() => onDownloadCsv(`${apiBaseUrl}/api/backtest/runs/${selectedRunId}/trades/export`, `backtest_run_${selectedRunId}_trades.csv`)}>导出成交 CSV</Button>
                <div className="hidden md:block">
                  <BacktestTable<TradeRow>
                    rowKey={(record, index) => `${record.datetime || ''}-${record.symbol || ''}-${index}`}
                    columns={tradeColumns}
                    dataSource={runTrades}
                    locale={{ emptyText: '暂无成交数据' }}
                    scroll={{ x: 1080, y: 460 }}
                    pagination={{
                      current: tradesPage,
                      pageSize: tradesPageSize,
                      total: tradesTotal,
                      showSizeChanger: true,
                      pageSizeOptions: [20, 50, 100],
                      onChange: (page, pageSize) => {
                        if (pageSize !== tradesPageSize) onTradesPageSizeChange(pageSize)
                        onTradesPageChange(page)
                      },
                      showTotal: (total) => `共 ${total} 条`,
                    }}
                  />
                </div>
                <div className="md:hidden space-y-2">
                  {runTrades.map((r, idx) => (
                    <Card key={`${r.datetime || ''}-${r.symbol || ''}-${idx}`} size="small">
                      <div className="space-y-1 text-sm">
                        <div className="flex items-center justify-between">
                          <span>{fmtSymbolLabel(r.symbol, r.stock_name)}</span>
                          <Tag color={r.side === 'buy' ? 'green' : 'red'}>{r.side || '-'}</Tag>
                        </div>
                        <div>{r.datetime || '-'}</div>
                        <div>价格/数量：{r.price ?? '-'} / {r.qty ?? '-'}</div>
                        <div>金额/手续费：{r.amount ?? '-'} / {r.fee ?? '-'}</div>
                        <div className="text-[var(--text-dim)]">{r.reason || '-'}</div>
                      </div>
                    </Card>
                  ))}
                  {runTrades.length === 0 && <div className="text-sm text-[var(--text-dim)]">暂无成交数据</div>}
                </div>
              </Space>
            )
          )}

          {detailTab === 'rounds' && (
            detailLoading.rounds ? (
              <LoadingHint text="回合交易加载中..." />
            ) : detailError.rounds ? (
              <TabErrorAlert message={detailError.rounds} onRetry={() => onRetryTab('rounds')} />
            ) : (
              <Space direction="vertical" size={12} className="w-full">
                <Button onClick={() => onDownloadCsv(`${apiBaseUrl}/api/backtest/runs/${selectedRunId}/rounds/export`, `backtest_run_${selectedRunId}_rounds.csv`)}>导出回合 CSV</Button>
                <div className="hidden md:block">
                  <BacktestTable<RoundRow>
                    rowKey={(record, index) => `${record.symbol || ''}-${record.open_time || ''}-${index}`}
                    columns={roundColumns}
                    dataSource={runRounds}
                    locale={{ emptyText: '暂无回合交易数据' }}
                    scroll={{ x: 1080, y: 460 }}
                    pagination={{
                      current: roundsPage,
                      pageSize: roundsPageSize,
                      total: roundsTotal,
                      showSizeChanger: true,
                      pageSizeOptions: [20, 50, 100],
                      onChange: (page, pageSize) => {
                        if (pageSize !== roundsPageSize) onRoundsPageSizeChange(pageSize)
                        onRoundsPageChange(page)
                      },
                      showTotal: (total) => `共 ${total} 条`,
                    }}
                  />
                </div>
                <div className="md:hidden space-y-2">
                  {runRounds.map((r, idx) => (
                    <Card key={`${r.symbol || ''}-${r.open_time || ''}-${idx}`} size="small">
                      <div className="space-y-1 text-sm">
                        <div className="font-medium">{fmtSymbolLabel(r.symbol, r.stock_name)}</div>
                        <div>开仓：{r.open_time || '-'} @ {r.open_price ?? '-'}</div>
                        <div>平仓：{r.close_time || '-'} @ {r.close_price ?? '-'}</div>
                        <div>持有天数：{r.holding_days ?? '-'}</div>
                        <div>
                          收益率/盈亏：
                          <span className={marketClassByValue(r.pnl_ratio)}>{formatPct(r.pnl_ratio)}</span>
                          {' / '}
                          <span className={marketClassByValue(r.pnl_amount)}>{r.pnl_amount ?? '-'}</span>
                        </div>
                        <div className="text-[var(--text-dim)]">退出原因：{r.exit_reason || '-'}</div>
                      </div>
                    </Card>
                  ))}
                  {runRounds.length === 0 && <div className="text-sm text-[var(--text-dim)]">暂无回合交易数据</div>}
                </div>
              </Space>
            )
          )}

          {detailTab === 'snapshots' && (
            <Space direction="vertical" size={12} className="w-full">
              {detailLoading.snapshots ? (
                <LoadingHint text="持仓快照加载中..." />
              ) : detailError.snapshots ? (
                <TabErrorAlert message={detailError.snapshots} onRetry={() => onRetryTab('snapshots')} />
              ) : snapshotDateItems.length === 0 && snapshotItems.length === 0 ? (
                <Empty description="暂无持仓快照数据" />
              ) : (
                <SnapshotErrorBoundary>
                <Card size="small" title={`快照时间：${currentTradeDate || currentSnapshot?.snapshot_time || '-'}`}>
                  <Space direction="vertical" size={12} className="w-full">
                    <Space wrap>
                      <Select
                        allowClear
                        style={{ width: 220 }}
                        placeholder="指数对比"
                        options={benchmarkOptions}
                        value={benchmarkCode}
                        onChange={(value) => onChangeSnapshotComparison(value, compareRunId)}
                      />
                      <Select
                        allowClear
                        style={{ width: 280 }}
                        placeholder="策略对比（单选）"
                        options={compareRunOptions}
                        value={compareRunId}
                        onChange={(value) => onChangeSnapshotComparison(benchmarkCode, value)}
                      />
                      {runFacts?.benchmark_meta?.source_type ? (
                        <Tag color={runFacts?.benchmark_meta?.source_type === 'tr' ? 'green' : 'orange'}>
                          指数口径：{String(runFacts?.benchmark_meta?.source_type || '').toUpperCase()}
                        </Tag>
                      ) : null}
                    </Space>
                    {runFacts?.benchmark_meta?.source_note ? (
                      <Alert type="warning" message={runFacts.benchmark_meta.source_note} />
                    ) : null}
                    <div className="ve-chart-box h-[300px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={comparisonChartData} margin={{ top: 10, right: 20, left: 20, bottom: 10 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                          <XAxis dataKey="trade_date" tick={{ fontSize: 11, fill: 'var(--text-dim)' }} tickLine={false} axisLine={{ stroke: 'var(--border-subtle)' }} minTickGap={24} />
                          <YAxis tick={{ fontSize: 11, fill: 'var(--text-dim)' }} tickLine={false} axisLine={{ stroke: 'var(--border-subtle)' }} domain={[0.8, 'auto']} />
                          <Tooltip
                            contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-strong)' }}
                            labelStyle={{ color: 'var(--text-muted)' }}
                          />
                          <Line type="monotone" dataKey="main_norm" name="主策略" stroke="var(--brand)" strokeWidth={2} dot={false} />
                          <Line type="monotone" dataKey="benchmark_norm" name="指数对比" stroke="var(--warn-text)" strokeWidth={2} dot={false} connectNulls={false} />
                          <Line type="monotone" dataKey="compare_norm" name="策略对比" stroke="var(--down)" strokeWidth={2} dot={false} connectNulls={false} />
                          {currentTradeDate ? <ReferenceLine x={currentTradeDate} stroke="var(--up)" strokeDasharray="4 4" /> : null}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <Slider
                      min={0}
                      max={maxTimelineIndex}
                      value={safeSnapshotIndex}
                      onChange={(value) => setSnapshotIndex(Number(value))}
                      tooltip={{
                        formatter: (value) =>
                          hasFactsTimeline
                            ? snapshotDateItems[Number(value || 0)] || ''
                            : snapshotItems[Number(value || 0)]?.snapshot_time || '',
                      }}
                    />
                    <Space>
                      <Button
                        size="small"
                        disabled={safeSnapshotIndex <= 0}
                        onClick={() => setSnapshotIndex((prev) => Math.max(prev - 1, 0))}
                      >上一帧</Button>
                      <Button
                        size="small"
                        disabled={safeSnapshotIndex >= maxTimelineIndex}
                        onClick={() => setSnapshotIndex((prev) => Math.min(prev + 1, maxTimelineIndex))}
                      >下一帧</Button>
                      <Typography.Text type="secondary">
                        {safeSnapshotIndex + 1} / {maxTimelineIndex + 1}
                      </Typography.Text>
                    </Space>
                    <Typography.Text type="secondary">
                      权益: {currentCurvePoint?.equity ?? currentSnapshot?.equity ?? '-'}
                      {' '}| 当日收益率: {currentCurvePoint?.daily_return != null ? (
                        <span className={marketClassByValue(currentCurvePoint.daily_return)}>{formatPct(currentCurvePoint.daily_return)}</span>
                      ) : '-'}
                    </Typography.Text>
                    {(runFacts?.data_quality?.missing_equity_dates?.length || 0) > 0 || (runFacts?.data_quality?.missing_snapshot_dates?.length || 0) > 0 ? (
                      <Alert
                        type="warning"
                        message="数据对齐存在缺失"
                        description={`缺资金曲线日期: ${(runFacts?.data_quality?.missing_equity_dates || []).join(', ') || '-'}；缺快照日期: ${(runFacts?.data_quality?.missing_snapshot_dates || []).join(', ') || '-'}`}
                      />
                    ) : null}
                    <div className="hidden md:block">
                      <BacktestTable<SnapshotHolding>
                        rowKey={(record, index) => `${record.trade_date || ''}-${record.symbol || ''}-${index}`}
                        columns={holdingColumns}
                        dataSource={currentSnapshotHoldings.length > 0 ? currentSnapshotHoldings : (currentSnapshot?.holdings || [])}
                        pagination={false}
                        scroll={{ x: 760, y: 420 }}
                        locale={{ emptyText: '空仓' }}
                        rowClassName={(record) => (record.position_status === 'closed_today' ? 'opacity-70' : '')}
                      />
                    </div>
                    <div className="md:hidden space-y-2">
                      {(currentSnapshotHoldings.length > 0 ? currentSnapshotHoldings : (currentSnapshot?.holdings || [])).map((h, idx) => (
                        <Card key={`${h.trade_date || ''}-${h.symbol || ''}-${idx}`} size="small" className={h.position_status === 'closed_today' ? 'opacity-70' : ''}>
                          <div className="space-y-1 text-sm">
                            <div className="flex items-center justify-between">
                              <span>{fmtSymbolLabel(h.symbol, h.stock_name)}</span>
                              {h.position_status === 'closed_today' ? <Tag color="gold">当日清仓</Tag> : null}
                            </div>
                            <div>数量：{h.qty ?? '-'}</div>
                            <div>现价：{h.last_price ?? '-'}</div>
                            <div>市值：{h.market_value ?? '-'}</div>
                            <div>权重：{h.weight ?? '-'}</div>
                          </div>
                        </Card>
                      ))}
                      {(currentSnapshotHoldings.length > 0 ? currentSnapshotHoldings : (currentSnapshot?.holdings || [])).length === 0 && (
                        <div className="text-sm text-[var(--text-dim)]">空仓</div>
                      )}
                    </div>
                  </Space>
                </Card>
                </SnapshotErrorBoundary>
              )}
            </Space>
          )}

          {detailTab === 'strategy' && (
            detailLoading.strategy ? (
              <LoadingHint text="策略配置加载中..." />
            ) : detailError.strategy ? (
              <TabErrorAlert message={detailError.strategy} onRetry={() => onRetryTab('strategy')} />
            ) : (
              <Space direction="vertical" size={12} className="w-full">
                {onReuseConfig && runStrategyConfig ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--brand-line)] bg-[var(--brand-soft)] px-3 py-2">
                    <span className="text-xs text-[var(--text-strong)]">想调整参数再跑一次？可直接复用本次回测的策略与区间配置。</span>
                    <Button size="small" type="primary" onClick={() => onReuseConfig(runStrategyConfig)}>
                      复用此配置新建回测
                    </Button>
                  </div>
                ) : null}
                <Descriptions title="业务摘要" bordered size="small" column={2}>
                  <Descriptions.Item label="策略ID">{String(runStrategyConfig?.strategy_id || '-')}</Descriptions.Item>
                  <Descriptions.Item label="基准">{String(runStrategyConfig?.benchmark || '-')}</Descriptions.Item>
                  <Descriptions.Item label="过滤板块">
                    {Array.isArray(filterSummary.boards) ? filterSummary.boards.map((b) => <Tag key={String(b)}>{String(b)}</Tag>) : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="排除ST">{String(filterSummary.exclude_st ?? '-')}</Descriptions.Item>
                  <Descriptions.Item label="候选股票数">{String(filterSummary.candidate_count ?? symbols.count ?? '-')}</Descriptions.Item>
                  <Descriptions.Item label="股票预览">
                    {Array.isArray(symbols.preview) ? `${symbols.preview.slice(0, 8).join(', ')}${symbols.truncated ? ' ...' : ''}` : '-'}
                  </Descriptions.Item>
                </Descriptions>

                <Collapse
                  items={[
                    {
                      key: 'dsl',
                      label: '技术细节（DSL / SQL Preview）',
                      children: (
                        <Space direction="vertical" size={8} className="w-full">
                          <Typography.Text strong>DSL</Typography.Text>
                          <pre className="bg-[var(--surface-subtle)] border rounded-[var(--radius-control)] p-3 text-xs overflow-auto">{JSON.stringify(runStrategyConfig?.filter_dsl || {}, null, 2)}</pre>
                          <Typography.Text strong>SQL Preview</Typography.Text>
                          <pre className="bg-[var(--surface-subtle)] border rounded-[var(--radius-control)] p-3 text-xs overflow-auto">{String(runStrategyConfig?.sql_preview || '-')}</pre>
                          <Typography.Text strong>完整配置（raw）</Typography.Text>
                          <pre className="bg-[var(--surface-subtle)] border rounded-[var(--radius-control)] p-3 text-xs overflow-auto">{JSON.stringify(runStrategyConfig || {}, null, 2)}</pre>
                        </Space>
                      ),
                    },
                  ]}
                />
              </Space>
            )
          )}
        </div>
      )}
    </SurfaceCard>
  )
}
