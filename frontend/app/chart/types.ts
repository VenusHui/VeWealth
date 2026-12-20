import type {
  CyqInfo,
  KlineDataPoint,
  VolumeProfileData,
} from '../lib/depthChartUtils'
import type { Quote } from '../lib/quoteStore'
import type { PeriodKey } from './periods'

export interface StockSearchResult {
  code: string
  name: string
  current_price: number
}

export interface StockInfo {
  code: string
  name: string
  industry: string
  total_shares: number
  float_shares: number
  mcap: number
  float_mcap: number
  list_date: string
  price: number
}

export interface ResolvedSymbol {
  ticker: string
  name: string
  description: string
  exchange: string
  type: 'stock'
  session: 'regular'
  timezone: 'Asia/Shanghai'
  has_intraday: boolean
  has_daily: boolean
  supported_resolutions: PeriodKey[]
}

export interface DepthResult {
  success: boolean
  symbol: string
  period: string
  adjust: string
  adjust_actual?: string | null
  adjust_degraded?: boolean
  adjust_factor_date?: string | null
  klines: KlineDataPoint[]
  volume_profile: VolumeProfileData | null
  cyq_info: CyqInfo | null
  stock_info: StockInfo | null
  tencent_quote: Quote | null
}

export interface BarsResult {
  klines: KlineDataPoint[]
  hasMore: boolean
  adjustActual?: string | null
  adjustDegraded?: boolean
  adjustFactorDate?: string | null
}

export interface GetBarsParams {
  symbol: string
  period: PeriodKey
  adjust: string
  offset?: number
  count?: number
}

export interface BarSubscriptionParams {
  symbol: string
  period: PeriodKey
  adjust: string
  getLastBar: () => { time: number; open: number; high: number; low: number; close: number; volume: number } | null
  onBar: (bar: { time: number; open: number; high: number; low: number; close: number; volume: number }, quote: Quote) => void
  onError?: (error: unknown) => void
}

/** TradingView Datafeed API 风格的数据源适配接口。 */
export interface VeWealthDatafeed {
  searchSymbols(keyword: string): Promise<StockSearchResult[]>
  resolveSymbol(symbol: string): Promise<ResolvedSymbol>
  getBars(params: GetBarsParams): Promise<BarsResult>
  getDepth(symbol: string, period: PeriodKey, adjust: string): Promise<DepthResult>
  getCyq(symbol: string, adjust: string): Promise<CyqInfo | null>
  subscribeBars(params: BarSubscriptionParams): () => void
}
