/**
 * VeWealth REST/SSE → TradingView Datafeed API 适配器。
 * 图表层不再直接拼接 axios 请求；换数据源或接入 WebSocket 只改这一层。
 */
import { apiGet } from '../../lib/apiClient'
import type { CyqInfo, KlineDataPoint } from '../../lib/depthChartUtils'
import { subscribeQuotes } from '../../lib/quoteStore'
import { buildLiveBar } from '../bars'
import { periodToApi } from '../periods'
import type {
  BarsResult,
  DepthResult,
  ResolvedSymbol,
  StockInfo,
  StockSearchResult,
  VeWealthDatafeed,
} from '../types'

interface KlineApiResponse {
  success: boolean
  klines?: KlineDataPoint[]
  adjust_actual?: string | null
  adjust_degraded?: boolean
  adjust_factor_date?: string | null
}

interface InfoApiResponse {
  success: boolean
  symbol: string
  stock_info: StockInfo | null
  tencent_quote?: { name?: string } | null
}

interface CyqApiResponse {
  success: boolean
  cyq_info: CyqInfo | null
}

export function createVeWealthDatafeed(): VeWealthDatafeed {
  return {
    async searchSymbols(keyword: string): Promise<StockSearchResult[]> {
      if (!keyword.trim()) return []
      const data = await apiGet<{ success: boolean; results?: StockSearchResult[] }>(
        '/stock/search',
        { params: { keyword: keyword.trim() } },
      )
      return data.results || []
    },

    async resolveSymbol(symbol: string): Promise<ResolvedSymbol> {
      let name = symbol
      try {
        const info = await apiGet<InfoApiResponse>('/stock/info', { params: { symbol } })
        name = info.tencent_quote?.name || info.stock_info?.name || symbol
      } catch {
        /* metadata 失败不阻塞图表 */
      }
      return {
        ticker: symbol,
        name,
        description: name,
        exchange: 'A股',
        type: 'stock',
        session: 'regular',
        timezone: 'Asia/Shanghai',
        has_intraday: true,
        has_daily: true,
        supported_resolutions: ['1min', '5min', '15min', '30min', '60min', 'daily'],
      }
    },

    async getBars({ symbol, period, adjust, offset = 0, count = 500 }): Promise<BarsResult> {
      const data = await apiGet<KlineApiResponse>('/stock/kline', {
        params: {
          symbol,
          period: periodToApi(period),
          adjust,
          offset,
          count,
        },
      })
      const klines = data.klines || []
      return {
        klines,
        hasMore: klines.length >= count,
        adjustActual: data.adjust_actual,
        adjustDegraded: data.adjust_degraded,
        adjustFactorDate: data.adjust_factor_date,
      }
    },

    async getDepth(symbol, period, adjust): Promise<DepthResult> {
      return apiGet<DepthResult>('/stock/depth', {
        params: {
          symbol,
          period: periodToApi(period),
          start_date: '',
          end_date: '',
          adjust,
          include_cyq: false,
        },
      })
    },

    async getCyq(symbol, adjust) {
      const data = await apiGet<CyqApiResponse>('/stock/cyq', {
        params: { symbol, adjust },
      })
      return data.cyq_info || null
    },

    subscribeBars({ symbol, period, getLastBar, onBar, onError }) {
      return subscribeQuotes([symbol], (quotes) => {
        try {
          const quote = quotes[symbol]
          const price = quote?.price
          if (!quote || price == null || !Number.isFinite(Number(price))) return
          const lastBar = getLastBar()
          if (!lastBar) return
          onBar(buildLiveBar(lastBar, Number(price), period), quote)
        } catch (err) {
          onError?.(err)
        }
      })
    },
  }
}
