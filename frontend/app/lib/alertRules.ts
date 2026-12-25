/**
 * 条件预警规则的类型与 API 封装（工作区图表 / 预警页共用）。
 */
import { apiDelete, apiGet, apiPost, apiPut } from './apiClient'
import type { AlertLevel } from '../chart/ChartController'

export type AlertCondition = 'price_above' | 'price_below' | 'gmm_buy' | 'gmm_sell'

export interface AlertRule {
  id: number
  user_id: number
  stock_code: string
  stock_name?: string | null
  condition: AlertCondition
  threshold?: number | null
  timeframe: string
  enabled: boolean
  note?: string | null
  last_triggered_at?: string | null
  created_at: string
  updated_at: string
}

export interface AlertRuleCreatePayload {
  stock_code: string
  stock_name?: string | null
  condition: AlertCondition
  threshold: number
  timeframe?: string
  enabled?: boolean
  note?: string | null
}

export interface AlertRuleUpdatePayload {
  stock_name?: string | null
  condition?: AlertCondition
  threshold?: number
  timeframe?: string
  enabled?: boolean
  note?: string | null
}

export const ALERT_CONDITIONS: Array<{
  value: AlertCondition
  label: string
  thresholdKind: 'price' | 'density'
  hint: string
}> = [
  {
    value: 'price_above',
    label: '价格上破',
    thresholdKind: 'price',
    hint: '最新价 ≥ 目标价时触发突破提醒',
  },
  {
    value: 'price_below',
    label: '价格下破',
    thresholdKind: 'price',
    hint: '最新价 ≤ 目标价时触发跌破提醒',
  },
  {
    value: 'gmm_buy',
    label: 'GMM 买入区',
    thresholdKind: 'density',
    hint: 'GMM 密度 ≤ 1 − 阈值时触发买入提醒',
  },
  {
    value: 'gmm_sell',
    label: 'GMM 卖出区',
    thresholdKind: 'density',
    hint: 'GMM 密度 ≥ 阈值时触发卖出提醒',
  },
]

export const ALERT_TIMEFRAMES: Array<{ value: string; label: string }> = [
  { value: '1min', label: '1 分钟' },
  { value: '5min', label: '5 分钟' },
  { value: '15min', label: '15 分钟' },
  { value: '30min', label: '30 分钟' },
  { value: '60min', label: '60 分钟' },
  { value: 'daily', label: '日线' },
]

export function timeframeLabel(timeframe: string): string {
  return ALERT_TIMEFRAMES.find((item) => item.value === timeframe)?.label || timeframe
}

export function conditionLabel(condition: string): string {
  return ALERT_CONDITIONS.find((item) => item.value === condition)?.label || condition
}

export function conditionThresholdKind(condition: AlertCondition): 'price' | 'density' {
  return ALERT_CONDITIONS.find((item) => item.value === condition)?.thresholdKind || 'price'
}

/** 切换预警条件时，为新的阈值类型选择合理的初始值（避免密度阈值 0.7 被当成 ¥0.70 目标价）。 */
export function nextThresholdForCondition(
  next: AlertCondition,
  previous: number | null,
): number | null {
  if (conditionThresholdKind(next) === 'density') {
    return previous != null && previous > 0 && previous <= 1 ? previous : 0.7
  }
  return previous != null && previous > 1 ? previous : null
}

/** 将条件与阈值渲染为人类可读的触发条件，例如「最新价 ≥ ¥1800.00」「GMM 密度 ≤ 30%」。 */
export function describeCondition(condition: string, threshold?: number | null): string {
  const value = threshold ?? 0
  if (condition === 'price_above') return `最新价 ≥ ¥${value.toFixed(2)}`
  if (condition === 'price_below') return `最新价 ≤ ¥${value.toFixed(2)}`
  if (condition === 'gmm_buy') return `GMM 密度 ≤ ${((1 - value) * 100).toFixed(0)}%（买入区）`
  if (condition === 'gmm_sell') return `GMM 密度 ≥ ${(value * 100).toFixed(0)}%（卖出区）`
  return condition
}

export function describeRule(rule: Pick<AlertRule, 'condition' | 'threshold'>): string {
  return describeCondition(rule.condition, rule.threshold)
}

/** 组装完整规则句子，用于新建/编辑弹窗的实时预览。 */
export function describeRuleSentence(params: {
  stockCode: string
  stockName?: string | null
  condition: AlertCondition
  threshold?: number | null
  timeframe: string
}): string {
  const target = params.stockName ? `${params.stockName}(${params.stockCode || '—'})` : params.stockCode || '—'
  return `当 ${target} 在${timeframeLabel(params.timeframe)}周期满足「${describeCondition(params.condition, params.threshold)}」时，通过微信提醒我。`
}

export interface PriceDistance {
  triggered: boolean
  near: boolean
  /** 相对现价的距离百分比（绝对值）。 */
  pct: number
  /** 绝对价差（绝对值）。 */
  amount: number
  text: string
}

/** 计算价格类规则相对现价的触发距离；非价格规则或无有效行情时返回 null。 */
export function computePriceDistance(
  condition: AlertCondition,
  threshold: number | null | undefined,
  currentPrice: number | null | undefined,
): PriceDistance | null {
  if (condition !== 'price_above' && condition !== 'price_below') return null
  const target = Number(threshold)
  const price = Number(currentPrice)
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(price) || price <= 0) return null
  const triggered = condition === 'price_above' ? price >= target : price <= target
  const amount = Math.abs(target - price)
  const pct = (amount / price) * 100
  const near = !triggered && pct <= 3
  const text = triggered ? '已达触发条件' : `距触发 ${pct.toFixed(2)}%`
  return { triggered, near, pct, amount, text }
}

export function ruleToAlertLevel(rule: AlertRule): AlertLevel | null {
  if (!rule.enabled || rule.threshold == null) return null
  if (rule.condition === 'price_above') {
    return {
      price: rule.threshold,
      title: `预警 ↑ ${rule.note || '上破'}`,
      color: '#f59e0b',
    }
  }
  if (rule.condition === 'price_below') {
    return {
      price: rule.threshold,
      title: `预警 ↓ ${rule.note || '下破'}`,
      color: '#0ea5e9',
    }
  }
  return null
}

export async function fetchAlertRules(params?: { symbol?: string; enabled?: boolean }): Promise<AlertRule[]> {
  const data = await apiGet<{ success: boolean; data?: AlertRule[] }>('/alerts/rules', { params })
  return data.data || []
}

export async function createAlertRule(payload: AlertRuleCreatePayload): Promise<AlertRule> {
  const data = await apiPost<{ success: boolean; data: AlertRule }>('/alerts/rules', payload)
  return data.data
}

export async function updateAlertRule(id: number, payload: AlertRuleUpdatePayload): Promise<AlertRule> {
  const data = await apiPut<{ success: boolean; data: AlertRule }>(`/alerts/rules/${id}`, payload)
  return data.data
}

export async function deleteAlertRule(id: number): Promise<void> {
  await apiDelete(`/alerts/rules/${id}`)
}
