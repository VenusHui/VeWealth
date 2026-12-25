'use client'

import { useMemo, type ReactNode } from 'react'
import type { CostConfig, Strategy, UniverseStats } from './types'
import { BOARD_LABELS } from './types'
import { StrategyForm } from './StrategyForm'
import {
  buildCostSummary,
  checkDataFreshness,
  computeStockCount,
  estimateScanDuration,
  validateStrategyParams,
} from '../calc'
import { parseSymbolList } from '../../lib/format'

export function BacktestCreatePanel({
  name,
  strategyId,
  strategies,
  mode,
  universeType,
  symbols,
  poolSymbols,
  initialCash,
  startDate,
  endDate,
  selectedStrategy,
  strategyParams,
  boardFilters,
  excludeSt,
  costConfig,
  benchmark,
  universeStats,
  loading,
  error,
  onNameChange,
  onStrategyChange,
  onModeChange,
  onUniverseTypeChange,
  onSymbolsChange,
  onPoolSymbolsChange,
  onInitialCashChange,
  onStartDateChange,
  onEndDateChange,
  onBoardFilterChange,
  onExcludeStChange,
  onStrategyParamChange,
  onCostConfigChange,
  onBenchmarkChange,
  onSubmit,
  onCancel,
}: {
  name: string
  strategyId: string
  strategies: Strategy[]
  mode: 'manual_symbols' | 'strategy_select'
  universeType: 'all' | 'custom'
  symbols: string
  poolSymbols: string
  initialCash: string
  startDate: string
  endDate: string
  selectedStrategy?: Strategy
  strategyParams: Record<string, string>
  boardFilters: Array<'main' | 'gem' | 'star' | 'bse'>
  excludeSt: boolean
  costConfig: CostConfig
  benchmark: string
  universeStats?: UniverseStats
  loading: boolean
  error: string
  onNameChange: (v: string) => void
  onStrategyChange: (v: string) => void
  onModeChange: (v: 'manual_symbols' | 'strategy_select') => void
  onUniverseTypeChange: (v: 'all' | 'custom') => void
  onSymbolsChange: (v: string) => void
  onPoolSymbolsChange: (v: string) => void
  onInitialCashChange: (v: string) => void
  onStartDateChange: (v: string) => void
  onEndDateChange: (v: string) => void
  onBoardFilterChange: (board: 'main' | 'gem' | 'star' | 'bse', checked: boolean) => void
  onExcludeStChange: (v: boolean) => void
  onStrategyParamChange: (k: string, v: string) => void
  onCostConfigChange: (k: keyof CostConfig, v: string) => void
  onBenchmarkChange: (v: string) => void
  onSubmit: () => void
  onCancel?: () => void
}) {
  const isModeSupported = (m: 'manual_symbols' | 'strategy_select') =>
    !selectedStrategy ||
    !Array.isArray(selectedStrategy.supported_modes) ||
    selectedStrategy.supported_modes.length === 0 ||
    selectedStrategy.supported_modes.includes(m)

  const inputSymbols = useMemo(() => parseSymbolList(symbols), [symbols])
  const inputPoolSymbols = useMemo(() => parseSymbolList(poolSymbols), [poolSymbols])

  const stockCount = useMemo(() => {
    if (mode === 'manual_symbols') return inputSymbols.length
    if (universeType === 'custom') return inputPoolSymbols.length
    return computeStockCount(universeStats, boardFilters, excludeSt)
  }, [mode, universeType, universeStats, boardFilters, excludeSt, inputSymbols.length, inputPoolSymbols.length])

  const estimatedSec = useMemo(() => estimateScanDuration(stockCount), [stockCount])
  const validation = useMemo(
    () => validateStrategyParams(selectedStrategy, strategyParams, mode),
    [selectedStrategy, strategyParams, mode],
  )
  const freshness = useMemo(
    () => (selectedStrategy ? checkDataFreshness(startDate, endDate, selectedStrategy.min_history_bars ?? 0) : null),
    [selectedStrategy, startDate, endDate],
  )

  const issues: string[] = []
  if (!name.trim()) issues.push('请填写任务名称')
  if (!strategyId) issues.push('请选择策略')
  if (!(Number(initialCash) > 0)) issues.push('初始资金必须大于 0')
  if (!startDate || !endDate) issues.push('请选择回测起止日期')
  else if (startDate > endDate) issues.push('开始日期不能晚于结束日期')
  if (mode === 'manual_symbols' && inputSymbols.length === 0) issues.push('请填写至少一个股票代码')
  if (mode === 'strategy_select' && universeType === 'all' && boardFilters.length === 0) {
    issues.push('请至少选择一个板块')
  }
  if (mode === 'strategy_select' && universeType === 'custom' && inputPoolSymbols.length === 0) {
    issues.push('请填写自定义股票池')
  }
  issues.push(...validation.errors)
  const canSubmit = issues.length === 0 && !loading

  const universeSummary =
    mode === 'manual_symbols'
      ? `手工股票池 · ${inputSymbols.length} 只`
      : universeType === 'custom'
        ? `自定义股票池 · ${inputPoolSymbols.length} 只`
        : `全市场 · ${stockCount.toLocaleString()} 只（${boardFilters.map((b) => BOARD_LABELS[b] || b).join(' / ') || '未选板块'}${excludeSt ? ' · 排除 ST' : ''}）`

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* Left: configuration */}
      <div className="space-y-3">
        <section className="ve-panel space-y-3">
          <div className="space-y-0.5">
            <div className="ve-kv-label">New Run</div>
            <h2 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">新建回测任务</h2>
            <p className="text-xs leading-5 text-[var(--text-muted)]">
              填写任务名称与回测模式，再在下方配置策略参数、组合设置与股票池；右侧确认摘要后提交。
            </p>
          </div>

          <div className="ve-field-grid-wrap">
            <div className="ve-field-grid">
            <Field label="任务名称" htmlFor="bt-task-name">
              <input
                id="bt-task-name"
                className="ve-input"
                value={name}
                onChange={(e) => onNameChange(e.target.value)}
                placeholder="例如：2025 主板趋势轮动"
                maxLength={100}
              />
            </Field>
            <Field label="回测模式" htmlFor="bt-mode" help="模式只决定股票池来源，不改变成交语义；两者使用同一套回测引擎。">
              <select
                id="bt-mode"
                className="ve-select"
                value={mode}
                onChange={(e) => onModeChange(e.target.value as 'manual_symbols' | 'strategy_select')}
              >
                <option value="manual_symbols" disabled={!isModeSupported('manual_symbols')}>手工股票池</option>
                <option value="strategy_select" disabled={!isModeSupported('strategy_select')}>策略自动选股</option>
              </select>
            </Field>
            </div>
          </div>
        </section>

        <section className="ve-panel space-y-3">
          <div className="space-y-0.5">
            <div className="ve-kv-label">Strategy</div>
            <h2 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">策略与执行设置</h2>
            <p className="text-xs leading-5 text-[var(--text-muted)]">
              信号参数决定何时触发买卖；组合设置决定仓位、资金与回测区间。
            </p>
          </div>

          <StrategyForm
            entry="backtest"
            backtestMode={mode}
            strategies={strategies}
            strategyId={strategyId}
            selectedStrategy={selectedStrategy}
            strategyParams={strategyParams}
            universeType={universeType}
            symbols={symbols}
            poolSymbols={poolSymbols}
            boardFilters={boardFilters}
            excludeSt={excludeSt}
            initialCash={initialCash}
            startDate={startDate}
            endDate={endDate}
            costConfig={costConfig}
            benchmark={benchmark}
            universeStats={universeStats}
            showPreview={false}
            onStrategyChange={onStrategyChange}
            onStrategyParamChange={onStrategyParamChange}
            onUniverseTypeChange={onUniverseTypeChange}
            onSymbolsChange={onSymbolsChange}
            onPoolSymbolsChange={onPoolSymbolsChange}
            onBoardFilterChange={onBoardFilterChange}
            onExcludeStChange={onExcludeStChange}
            onInitialCashChange={onInitialCashChange}
            onStartDateChange={onStartDateChange}
            onEndDateChange={onEndDateChange}
            onCostConfigChange={onCostConfigChange}
            onBenchmarkChange={onBenchmarkChange}
          />
        </section>
      </div>

      {/* Right: sticky summary */}
      <aside className="lg:sticky lg:top-0 lg:self-start">
        <section className="ve-panel space-y-3">
          <div className="space-y-0.5">
            <div className="ve-kv-label">Summary</div>
            <h2 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">回测摘要</h2>
          </div>

          <dl className="space-y-2 text-xs">
            <SummaryRow label="策略" value={selectedStrategy ? `${selectedStrategy.name}` : '未选择'} />
            <SummaryRow label="股票池" value={universeSummary} />
            <SummaryRow label="区间" value={startDate && endDate ? `${startDate} ~ ${endDate}` : '未选择'} />
            {freshness ? (
              <SummaryRow
                label="交易日"
                value={`约 ${freshness.tradingDays.toLocaleString()} 个交易日${estimatedSec > 0 ? ` · 预计 ${estimatedSec} 秒` : ''}`}
              />
            ) : null}
            <SummaryRow label="初始资金" value={Number(initialCash) > 0 ? `¥${Number(initialCash).toLocaleString()}` : initialCash || '—'} />
            <SummaryRow label="比较基准" value={benchmark || '不使用'} />
            <SummaryRow label="成交成本" value={buildCostSummary(costConfig)} />
          </dl>

          {freshness && !freshness.enoughBars ? (
            <p className="rounded-[var(--radius-control)] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-2 text-[11px] leading-5 text-[var(--warn-text)]">
              已选区间约 {freshness.tradingDays} 个交易日，不足策略要求的 {freshness.minBars} 根 K 线，可能导致信号不足。
            </p>
          ) : null}
          {freshness?.endInFuture ? (
            <p className="rounded-[var(--radius-control)] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-2 text-[11px] leading-5 text-[var(--warn-text)]">
              结束日晚于最近完整交易日，该段可能尚无行情数据。
            </p>
          ) : null}

          {issues.length > 0 ? (
            <ul className="space-y-1 rounded-[var(--radius-control)] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-2 text-[11px] leading-5 text-[var(--warn-text)]">
              {issues.slice(0, 4).map((issue, idx) => (
                <li key={idx}>· {issue}</li>
              ))}
              {issues.length > 4 ? <li>· 另有 {issues.length - 4} 项待处理</li> : null}
            </ul>
          ) : null}

          {error ? (
            <div className="rounded-[var(--radius-card)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs leading-5 text-[var(--danger)]">
              {error}
            </div>
          ) : null}

          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              onClick={onSubmit}
              disabled={!canSubmit}
              className="ve-button-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? '提交中…' : '提交回测任务'}
            </button>
            {onCancel ? (
              <button type="button" onClick={onCancel} disabled={loading} className="ve-button-secondary w-full">
                取消，返回记录
              </button>
            ) : null}
            <p className="text-center text-[11px] leading-5 text-[var(--text-dim)]">
              提交后自动切换到回测记录，可实时查看进度；完成后可下钻成交与持仓快照。
            </p>
          </div>
        </section>
      </aside>
    </div>
  )
}

function Field({ label, htmlFor, help, children }: { label: string; htmlFor?: string; help?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="ve-field-label">{label}</label>
      {help ? <p className="mb-1 text-[11px] leading-4 text-[var(--text-dim)]">{help}</p> : null}
      {children}
    </div>
  )
}

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="ve-kv-label shrink-0 pt-0.5">{label}</dt>
      <dd className="min-w-0 text-right text-xs text-[var(--text-strong)]">{value}</dd>
    </div>
  )
}
