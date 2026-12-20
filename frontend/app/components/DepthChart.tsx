'use client'

/**
 * 兼容旧调用方的包装层；新代码请直接使用 app/chart/TradingChart。
 */
import { useRef } from 'react'
import TradingChart from '../chart/TradingChart'
import type { AlertLevel } from '../chart/ChartController'
import type {
  CyqInfo,
  KlineDataPoint,
  VolumeProfileData,
} from '../lib/depthChartUtils'

export interface DepthChartProps {
  klines: KlineDataPoint[]
  volumeProfile: VolumeProfileData | null
  cyqInfo: CyqInfo | null
  showMA: boolean
  showVWAP: boolean
  showGMM: boolean
  showCYQ: boolean
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  gmmThreshold?: number
  currentPrice?: number | null
  datasetKey?: string
  alertLevels?: AlertLevel[]
  className?: string
}

export default function DepthChart({
  klines,
  volumeProfile,
  cyqInfo,
  showMA,
  showVWAP,
  showGMM,
  showCYQ,
  hasMore,
  loadingMore,
  onLoadMore,
  gmmThreshold = 0.7,
  currentPrice,
  datasetKey = 'default',
  alertLevels,
  className,
}: DepthChartProps) {
  const fallbackKey = useRef('legacy-depth-chart')
  return (
    <TradingChart
      klines={klines}
      volumeProfile={volumeProfile}
      cyqInfo={cyqInfo}
      datasetKey={datasetKey || fallbackKey.current}
      showMA={showMA}
      showVWAP={showVWAP}
      showGMM={showGMM}
      showCYQ={showCYQ}
      gmmThreshold={gmmThreshold}
      currentPrice={currentPrice}
      hasMore={hasMore}
      loadingMore={loadingMore}
      onLoadMore={onLoadMore}
      alertLevels={alertLevels}
      className={className}
    />
  )
}
