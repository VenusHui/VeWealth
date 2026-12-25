'use client'

import type { Strategy, UniverseStats } from '../../backtest/components/types'
import { BOARD_LABELS } from '../../backtest/components/types'
import { computeStockCount, estimateScanDuration, validateStrategyParams } from '../../backtest/calc'
import { StrategyForm } from '../../backtest/components/StrategyForm'

/**
 * 策略选股配置面板，复用共享的 schema-driven StrategyForm。
 *
 * 与回测入口共用同一套参数 schema 渲染与序列化逻辑，仅展示「信号 + 股票池」分组，
 * 剔除仅回测执行相关的参数，保证两入口对相同配置产出一致的信号参数。
 */
export function ScreenerConfigPanel({
  strategyId,
  strategies,
  selectedStrategy,
  strategyParams,
  boardFilters,
  excludeSt,
  universeStats,
  scanning,
  cancelling = false,
  hasScan = false,
  onStrategyChange,
  onBoardFilterChange,
  onExcludeStChange,
  onStrategyParamChange,
  onStartScan,
  onCancelScan,
}: {
  strategyId: string
  strategies: Strategy[]
  selectedStrategy?: Strategy
  strategyParams: Record<string, string>
  boardFilters: Array<'main' | 'gem' | 'star' | 'bse'>
  excludeSt: boolean
  universeStats?: UniverseStats
  scanning: boolean
  cancelling?: boolean
  hasScan?: boolean
  onStrategyChange: (v: string) => void
  onBoardFilterChange: (board: 'main' | 'gem' | 'star' | 'bse', checked: boolean) => void
  onExcludeStChange: (v: boolean) => void
  onStrategyParamChange: (k: string, v: string) => void
  onStartScan: () => void
  onCancelScan?: () => void
}) {
  const statsReady = Boolean(universeStats)
  const stockCount = computeStockCount(universeStats, boardFilters, excludeSt)
  const estimatedSec = estimateScanDuration(stockCount)
  const validation = validateStrategyParams(selectedStrategy, strategyParams, 'screener')

  const issues: string[] = []
  if (!strategyId) issues.push('请选择一个可用策略')
  if (boardFilters.length === 0) issues.push('请至少选择一个板块')
  if (validation.errors.length > 0) issues.push(validation.errors[0])
  if (statsReady && boardFilters.length > 0 && stockCount === 0) {
    issues.push('当前股票池为空，请检查板块设置或数据源连接')
  }
  const canStart = issues.length === 0

  return (
    <section className="ve-panel space-y-4">
      <div className="space-y-0.5">
        <div className="ve-kv-label">Config</div>
        <h2 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">策略与股票池</h2>
        <p className="text-xs leading-5 text-[var(--text-muted)]">
          选择策略并配置参数，系统将扫描选定的股票池。
        </p>
      </div>

      <StrategyForm
        entry="screener"
        strategies={strategies}
        strategyId={strategyId}
        selectedStrategy={selectedStrategy}
        strategyParams={strategyParams}
        boardFilters={boardFilters}
        excludeSt={excludeSt}
        universeStats={universeStats}
        onStrategyChange={onStrategyChange}
        onStrategyParamChange={onStrategyParamChange}
        onBoardFilterChange={onBoardFilterChange}
        onExcludeStChange={onExcludeStChange}
      />

      <div className="z-10 -mx-1 space-y-2 border-t border-[var(--border-subtle)] bg-[var(--panel)] px-1 pt-3.5 lg:sticky lg:bottom-0">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-[var(--text-dim)]">
          <span>
            {statsReady ? (
              <>预计扫描 <span className="font-semibold tabular-nums text-[var(--text-strong)]">{stockCount.toLocaleString()}</span> 只</>
            ) : (
              '正在获取股票池统计…'
            )}
          </span>
          <span className="flex flex-wrap items-center gap-1">
            {boardFilters.length > 0 ? (
              <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5">
                {boardFilters.map((b) => BOARD_LABELS[b] || b).join(' / ')}
              </span>
            ) : null}
            <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5">
              {excludeSt ? '排除 ST' : '包含 ST'}
            </span>
            {statsReady && stockCount > 0 ? <span>约 {estimatedSec} 秒</span> : null}
          </span>
        </div>

        {issues.length > 0 && !scanning ? (
          <p className="text-[11px] leading-5 text-[var(--warn-text)]">{issues[0]}</p>
        ) : null}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onStartScan}
            disabled={!canStart || scanning}
            className="ve-button-primary flex-1 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {scanning ? '扫描中…' : hasScan ? '重新扫描' : '开始选股'}
          </button>
          {scanning && onCancelScan ? (
            <button
              type="button"
              onClick={onCancelScan}
              disabled={cancelling}
              className="ve-button-secondary px-3 disabled:opacity-50"
            >
              {cancelling ? '取消中…' : '取消'}
            </button>
          ) : null}
        </div>
        <p className="text-center text-[11px] text-[var(--text-dim)]">
          {scanning
            ? '扫描在后台执行，可切换到其他页面，结果会自动保存到扫描记录。'
            : '扫描选定股票池，筛选触发买入信号的标的；数据日期以最近完整交易日为准。'}
        </p>
      </div>
    </section>
  )
}
