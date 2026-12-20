export type PeriodKey = '1min' | '5min' | '15min' | '30min' | '60min' | 'daily'

export const PERIOD_API_VALUE: Record<PeriodKey, string> = {
  '1min': '1',
  '5min': '5',
  '15min': '15',
  '30min': '30',
  '60min': '60',
  daily: '101',
}

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  '1min': '1分',
  '5min': '5分',
  '15min': '15分',
  '30min': '30分',
  '60min': '60分',
  daily: '日线',
}

export const PERIOD_KEYS: PeriodKey[] = ['1min', '5min', '15min', '30min', '60min', 'daily']

export function normalizePeriod(value: string | null | undefined): PeriodKey {
  if (value && (PERIOD_KEYS as string[]).includes(value)) return value as PeriodKey
  if (value === '1' || value === '5' || value === '15' || value === '30' || value === '60') {
    return `${value}min` as PeriodKey
  }
  if (value === '101' || value === 'D' || value === 'daily') return 'daily'
  return 'daily'
}

export function periodToApi(period: PeriodKey): string {
  return PERIOD_API_VALUE[period] || '101'
}
