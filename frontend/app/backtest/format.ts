/** 回测摘要字段的中文标签与展示顺序（纯函数，便于单测）。 */

export type SummaryMetricKind = 'pct' | 'drawdown' | 'integer' | 'number' | 'text'

export interface SummaryMetricMeta {
  label: string
  kind: SummaryMetricKind
}

export const SUMMARY_METRIC_META: Record<string, SummaryMetricMeta> = {
  total_return: { label: '总收益', kind: 'pct' },
  annual_return: { label: '年化收益', kind: 'pct' },
  max_drawdown: { label: '最大回撤', kind: 'drawdown' },
  sharpe: { label: '夏普比率', kind: 'number' },
  win_rate: { label: '胜率', kind: 'pct' },
  profit_loss_ratio: { label: '盈亏比', kind: 'number' },
  turnover: { label: '换手率', kind: 'number' },
  total_trades: { label: '交易次数', kind: 'integer' },
  initial_cash: { label: '初始资金', kind: 'number' },
  final_equity: { label: '期末权益', kind: 'number' },
  total_pnl: { label: '总盈亏', kind: 'number' },
  max_drawdown_duration: { label: '最大回撤天数', kind: 'integer' },
}

export const SUMMARY_METRIC_ORDER = [
  'total_return',
  'annual_return',
  'max_drawdown',
  'sharpe',
  'win_rate',
  'profit_loss_ratio',
  'turnover',
  'total_trades',
]

/** 头部关键指标（详情页所有子 tab 均展示）。 */
export const HEADLINE_SUMMARY_KEYS = [
  'total_return',
  'annual_return',
  'max_drawdown',
  'sharpe',
  'win_rate',
  'total_trades',
]

const HIDDEN_SUMMARY_KEYS = new Set([
  'positions_snapshot',
  'final_positions',
  'diagnostics',
  'mode',
  'warnings',
])

export function summaryMetricMeta(key: string): SummaryMetricMeta {
  return SUMMARY_METRIC_META[key] || { label: key, kind: 'text' }
}

export function isDisplayableSummaryKey(key: string): boolean {
  return !HIDDEN_SUMMARY_KEYS.has(key)
}

/** 按固定顺序返回摘要中可展示的键（未登记字段排在后面）。 */
export function orderedSummaryKeys(summary: Record<string, unknown> | null | undefined): string[] {
  if (!summary) return []
  const present = Object.keys(summary).filter((k) => isDisplayableSummaryKey(k) && summary[k] != null)
  const ordered = SUMMARY_METRIC_ORDER.filter((k) => present.includes(k))
  const rest = present.filter((k) => !SUMMARY_METRIC_ORDER.includes(k))
  return [...ordered, ...rest]
}

/** 可选数值格式化：null / 空串 / 非数值统一返回 '-'，避免 Number(null) 变成 0.00。 */
export function formatOptionalNumber(value: unknown, digits = 2): string {
  if (value == null || value === '') return '-'
  const num = Number(value)
  if (!Number.isFinite(num)) return '-'
  return digits === 0 ? Math.round(num).toLocaleString() : num.toFixed(digits)
}
