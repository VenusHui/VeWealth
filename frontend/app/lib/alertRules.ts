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
    hint: '最新价 >= 目标价时触发卖出/突破提醒',
  },
  {
    value: 'price_below',
    label: '价格下破',
    thresholdKind: 'price',
    hint: '最新价 <= 目标价时触发买入/跌破提醒',
  },
  {
    value: 'gmm_buy',
    label: 'GMM 买入区',
    thresholdKind: 'density',
    hint: '密度百分位 <= 1 - 阈值 时触发',
  },
  {
    value: 'gmm_sell',
    label: 'GMM 卖出区',
    thresholdKind: 'density',
    hint: '密度百分位 >= 阈值 时触发',
  },
]

export function conditionLabel(condition: string): string {
  return ALERT_CONDITIONS.find((item) => item.value === condition)?.label || condition
}

export function conditionThresholdKind(condition: AlertCondition): 'price' | 'density' {
  return ALERT_CONDITIONS.find((item) => item.value === condition)?.thresholdKind || 'price'
}

export function describeRule(rule: AlertRule): string {
  const threshold = rule.threshold ?? 0
  if (rule.condition === 'price_above') return `价格 >= ¥${threshold.toFixed(2)}`
  if (rule.condition === 'price_below') return `价格 <= ¥${threshold.toFixed(2)}`
  if (rule.condition === 'gmm_buy') return `GMM 密度 <= ${((1 - threshold) * 100).toFixed(0)}%`
  return `GMM 密度 >= ${(threshold * 100).toFixed(0)}%`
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
