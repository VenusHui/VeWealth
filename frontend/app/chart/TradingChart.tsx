'use client'

import { forwardRef, useEffect, useImperativeHandle, useRef, type MutableRefObject } from 'react'
import type {
  CyqInfo,
  KlineDataPoint,
  VolumeProfileData,
} from '../lib/depthChartUtils'
import { getStoredTheme } from '../lib/theme'
import { useTheme } from '../lib/useTheme'
import type { Bar } from './bars'
import { ChartController, type AlertLevel, type StudyConfig } from './ChartController'

export interface TradingChartProps {
  klines: KlineDataPoint[]
  volumeProfile: VolumeProfileData | null
  cyqInfo: CyqInfo | null
  datasetKey: string
  showMA: boolean
  maPeriods?: number[]
  showVWAP: boolean
  showVolumeProfile?: boolean
  showGMM: boolean
  showCYQ: boolean
  gmmThreshold?: number
  vpBins?: number
  gmmMaxComponents?: number
  currentPrice?: number | null
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  alertLevels?: AlertLevel[]
  className?: string
  onClickPrice?: (price: number) => void
  onCrosshairPrice?: (price: number | null) => void
  /** 通过 prop 暴露命令式句柄，兼容 next/dynamic（其 ref 会被 Loadable 包装层拦截）。 */
  handleRef?: MutableRefObject<TradingChartHandle | null>
}

export interface TradingChartHandle {
  updateLastBar: (bar: Bar) => void
  getLastBar: () => Bar | null
  getController: () => ChartController | null
}

const TradingChart = forwardRef<TradingChartHandle, TradingChartProps>(function TradingChart({
  klines,
  volumeProfile,
  cyqInfo,
  datasetKey,
  showMA,
  maPeriods = [5, 10, 20],
  showVWAP,
  showVolumeProfile = true,
  showGMM,
  showCYQ,
  gmmThreshold = 0.7,
  vpBins = 80,
  gmmMaxComponents = 5,
  currentPrice = null,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  alertLevels,
  className = 'h-[min(560px,64vh)] w-full',
  onClickPrice,
  onCrosshairPrice,
  handleRef,
}, ref) {
  const containerRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<ChartController | null>(null)
  const hasMoreRef = useRef(hasMore)
  const loadingMoreRef = useRef(loadingMore)
  const onLoadMoreRef = useRef(onLoadMore)
  const onClickPriceRef = useRef(onClickPrice)
  const onCrosshairPriceRef = useRef(onCrosshairPrice)
  const prevKeyRef = useRef('')
  const prevLengthRef = useRef(0)
  const prevFirstRef = useRef('')
  const { theme } = useTheme()

  useImperativeHandle(ref, () => ({
    updateLastBar: (bar: Bar) => controllerRef.current?.updateLastBar(bar),
    getLastBar: () => controllerRef.current?.getLastBar() ?? null,
    getController: () => controllerRef.current,
  }), [])

  useEffect(() => {
    if (!handleRef) return
    handleRef.current = {
      updateLastBar: (bar: Bar) => controllerRef.current?.updateLastBar(bar),
      getLastBar: () => controllerRef.current?.getLastBar() ?? null,
      getController: () => controllerRef.current,
    }
    return () => {
      handleRef.current = null
    }
  }, [handleRef])

  hasMoreRef.current = hasMore
  loadingMoreRef.current = loadingMore
  onLoadMoreRef.current = onLoadMore
  onClickPriceRef.current = onClickPrice
  onCrosshairPriceRef.current = onCrosshairPrice

  // Mount chart once.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const controller = new ChartController(container, {
      theme: getStoredTheme(),
      onLoadMore: () => onLoadMoreRef.current?.(),
      getHasMore: () => hasMoreRef.current,
      getLoadingMore: () => loadingMoreRef.current,
      onClickPrice: (price) => onClickPriceRef.current?.(price),
      onCrosshairPrice: (price) => onCrosshairPriceRef.current?.(price),
    })
    controllerRef.current = controller
    return () => {
      controller.destroy()
      controllerRef.current = null
      prevKeyRef.current = ''
      prevLengthRef.current = 0
      prevFirstRef.current = ''
    }
  }, [])

  // Dataset changes: fresh load fits content, prepended history preserves viewport.
  useEffect(() => {
    const controller = controllerRef.current
    if (!controller) return
    const first = klines[0]?.datetime ?? ''
    if (datasetKey !== prevKeyRef.current) {
      controller.setData(klines, { fitContent: true })
    } else if (klines.length === 0) {
      controller.setData([], { fitContent: false })
    } else if (prevLengthRef.current === 0) {
      controller.setData(klines, { fitContent: true })
    } else if (
      klines.length > prevLengthRef.current &&
      prevFirstRef.current &&
      first !== prevFirstRef.current
    ) {
      controller.setData(klines, { preserveViewport: true })
    } else {
      controller.setData(klines, { preserveViewport: true })
    }
    prevKeyRef.current = datasetKey
    prevLengthRef.current = klines.length
    prevFirstRef.current = first
  }, [klines, datasetKey])

  useEffect(() => {
    controllerRef.current?.setStudies({
      showMA,
      maPeriods,
      showVWAP,
      showVolumeProfile,
      showGMM,
      showCYQ,
      gmmThreshold,
      vpBins,
      gmmMaxComponents,
    } satisfies StudyConfig)
  }, [
    showMA,
    maPeriods,
    showVWAP,
    showVolumeProfile,
    showGMM,
    showCYQ,
    gmmThreshold,
    vpBins,
    gmmMaxComponents,
  ])

  useEffect(() => {
    controllerRef.current?.setVolumeProfile(volumeProfile)
  }, [volumeProfile])

  useEffect(() => {
    controllerRef.current?.setCyqInfo(cyqInfo)
  }, [cyqInfo])

  useEffect(() => {
    controllerRef.current?.setCurrentPrice(currentPrice ?? null)
  }, [currentPrice])

  useEffect(() => {
    controllerRef.current?.setAlertLevels(alertLevels ?? [])
  }, [alertLevels])

  useEffect(() => {
    controllerRef.current?.setTheme(theme)
  }, [theme])

  return <div ref={containerRef} className={className} data-testid="trading-chart" />
})

export default TradingChart
