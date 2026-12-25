export type ScreenerScanStatus = 'idle' | 'scanning' | 'completed' | 'failed' | 'cancelled'

export interface ScreenerResult {
  symbol: string
  stock_name?: string | null
  signal_strength: number
  /** 归一化 [0,1] 策略评分；前端条形与数值同尺度展示 */
  strategy_score: number
  reason: string
  current_price?: number | null
  change_pct?: number | null
}

export interface ScreenerProgress {
  total: number
  fetched: number
  data_ok: number
  data_failed: number
  evaluated: number
  signal_hits: number
  rejected: number
  stale_data_count: number
  as_of_date?: string | null
}

export interface ScanListItem {
  scan_id: string
  strategy_id: string
  strategy_name?: string
  status: string
  boards?: string[]
  exclude_st?: boolean
  total_scanned: number
  total_hits: number
  created_at: string
}

export const EMPTY_PROGRESS: ScreenerProgress = {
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

export function scanStatusLabel(status: string): string {
  switch (status) {
    case 'scanning':
      return '扫描中'
    case 'completed':
      return '已完成'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
    default:
      return '待扫描'
  }
}

export function scanStatusColor(status: string): string {
  switch (status) {
    case 'scanning':
      return 'processing'
    case 'completed':
      return 'success'
    case 'failed':
      return 'error'
    default:
      return 'default'
  }
}
