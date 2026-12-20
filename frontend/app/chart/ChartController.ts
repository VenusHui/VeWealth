/**
 * lightweight-charts v5 图表控制器。
 * 负责：多窗格（主图 / 成交量 / CYQ）、指标系列、Series/Pane Primitives、
 * 历史数据保持视口、实时末根 K 线更新、预警价格线、主题切换。
 */
import {
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type Time,
} from 'lightweight-charts'
import {
  fitGMMToProfile,
  computeVolumeProfileFromKlines,
  type CyqInfo,
  type KlineDataPoint,
  type VolumeProfileData,
} from '../lib/depthChartUtils'
import type { ThemeMode } from '../lib/theme'
import {
  barsToKlines,
  computeMAFromBars,
  computeVWAPFromBars,
  klinesToBars,
  toBeijingTimeParts,
  type Bar,
} from './bars'
import { CyqPrimitive } from './primitives/cyqPrimitive'
import { VolumeProfilePrimitive } from './primitives/volumeProfilePrimitive'
import { getChartPalette, type ChartPalette } from './theme'

export interface StudyConfig {
  showMA: boolean
  maPeriods: number[]
  showVWAP: boolean
  showVolumeProfile: boolean
  showGMM: boolean
  showCYQ: boolean
  gmmThreshold: number
  vpBins: number
  gmmMaxComponents: number
}

export const DEFAULT_STUDY_CONFIG: StudyConfig = {
  showMA: true,
  maPeriods: [5, 10, 20],
  showVWAP: true,
  showVolumeProfile: true,
  showGMM: false,
  showCYQ: false,
  gmmThreshold: 0.7,
  vpBins: 80,
  gmmMaxComponents: 5,
}

export interface AlertLevel {
  price: number
  title: string
  color?: string
  lineStyle?: LineStyle
  lineWidth?: 1 | 2 | 3 | 4
}

export interface ChartControllerOptions {
  theme?: ThemeMode
  onLoadMore?: () => void
  getHasMore?: () => boolean
  getLoadingMore?: () => boolean
  onCrosshairPrice?: (price: number | null) => void
  onClickPrice?: (price: number) => void
}

export interface SetDataOptions {
  fitContent?: boolean
  preserveViewport?: boolean
}

const MA_COLORS = ['#f59e0b', '#f97316', '#8b5cf6', '#ec4899', '#14b8a6']
const VWAP_COLOR = '#f97316'

export class ChartController {
  private readonly chart: IChartApi
  private readonly container: HTMLElement
  private readonly options: ChartControllerOptions
  private readonly candleSeries: ISeriesApi<'Candlestick'>
  private readonly volumeSeries: ISeriesApi<'Histogram'>
  private readonly volumePrimitive: VolumeProfilePrimitive
  private readonly maSeries = new Map<number, ISeriesApi<'Line'>>()
  private vwapSeries: ISeriesApi<'Line'> | null = null
  private cyqPane: ReturnType<IChartApi['addPane']> | null = null
  private cyqPrimitive: CyqPrimitive | null = null
  private alertLines: IPriceLine[] = []
  private bars: Bar[] = []
  private backendProfile: VolumeProfileData | null = null
  private cyqInfo: CyqInfo | null = null
  private currentPrice: number | null = null
  private config: StudyConfig = { ...DEFAULT_STUDY_CONFIG }
  private palette: ChartPalette
  private theme: ThemeMode
  private suppressLoadMoreUntil = 0
  private rafId: number | null = null
  private destroyed = false
  private currentAlertLevels: AlertLevel[] = []

  constructor(container: HTMLElement, options: ChartControllerOptions = {}) {
    this.container = container
    this.options = options
    this.theme = options.theme || 'light'
    this.palette = getChartPalette(this.theme)
    const width = Math.max(container.clientWidth || 0, 320)
    const height = Math.max(container.clientHeight || 0, 280)

    this.chart = createChart(container, this.buildChartOptions(width, height))
    this.candleSeries = this.chart.addSeries(CandlestickSeries, {
      upColor: this.palette.up,
      downColor: this.palette.down,
      borderUpColor: this.palette.upBorder,
      borderDownColor: this.palette.downBorder,
      wickUpColor: this.palette.up,
      wickDownColor: this.palette.down,
      priceLineVisible: false,
    })

    this.volumeSeries = this.chart.addSeries(
      HistogramSeries,
      {
        priceFormat: { type: 'volume' },
        priceLineVisible: false,
        lastValueVisible: false,
      },
      1,
    )
    this.volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.15, bottom: 0 },
    })

    this.volumePrimitive = new VolumeProfilePrimitive({
      profile: null,
      gmm: null,
      showProfile: this.config.showVolumeProfile,
      showGMM: this.config.showGMM,
      gmmThreshold: this.config.gmmThreshold,
      currentPrice: null,
      palette: this.palette,
    })
    this.candleSeries.attachPrimitive(this.volumePrimitive)
    this.applyPaneStretch()

    this.chart.timeScale().subscribeVisibleLogicalRangeChange(this.handleVisibleRangeChange)
    this.chart.subscribeCrosshairMove(this.handleCrosshairMove)
    this.chart.subscribeClick(this.handleClick)
  }

  private buildChartOptions(width: number, height: number) {
    const p = this.palette
    return {
      width,
      height,
      autoSize: true,
      layout: {
        background: { color: p.background },
        textColor: p.text,
      },
      grid: {
        vertLines: { color: p.grid },
        horzLines: { color: p.grid },
      },
      crosshair: {
        mode: 0 as const,
        vertLine: {
          color: p.crosshair,
          style: LineStyle.Dashed,
          labelVisible: true,
          labelBackgroundColor: p.panel,
        },
        horzLine: {
          color: p.crosshair,
          style: LineStyle.Dashed,
          labelVisible: true,
          labelBackgroundColor: p.panel,
        },
      },
      rightPriceScale: {
        borderColor: p.border,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor: p.border,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: number) => {
          const { month, day, hour, minute } = toBeijingTimeParts(time)
          return `${month}-${day} ${hour}:${minute}`
        },
      },
      localization: {
        dateFormat: 'MM-dd' as const,
        timeFormatter: (time: number) => {
          const { hour, minute } = toBeijingTimeParts(time)
          return `${hour}:${minute}`
        },
      },
    }
  }

  private applyPaneStretch(): void {
    const panes = this.chart.panes()
    if (panes[0]) panes[0].setStretchFactor(4)
    if (panes[1]) panes[1].setStretchFactor(1)
    if (panes[2]) panes[2].setStretchFactor(1.2)
  }

  private volumeData(bars: Bar[]) {
    return bars.map((bar) => ({
      time: bar.time as Time,
      value: bar.volume,
      color: bar.close >= bar.open ? this.palette.volumeUp : this.palette.volumeDown,
    }))
  }

  setData(klines: KlineDataPoint[], options: SetDataOptions = {}): void {
    if (this.destroyed) return
    const bars = klinesToBars(klines)
    const oldRange = options.preserveViewport
      ? this.chart.timeScale().getVisibleLogicalRange()
      : null
    const oldLength = this.bars.length
    this.bars = bars
    this.candleSeries.setData(bars.map((bar) => ({ ...bar, time: bar.time as Time })))
    this.volumeSeries.setData(this.volumeData(bars))

    if (options.fitContent) {
      this.chart.timeScale().fitContent()
      this.suppressLoadMoreUntil = Date.now() + 500
    } else if (options.preserveViewport && oldRange) {
      const delta = bars.length - oldLength
      if (delta > 0) {
        this.chart.timeScale().setVisibleLogicalRange({
          from: oldRange.from + delta,
          to: oldRange.to + delta,
        })
      } else {
        this.chart.timeScale().setVisibleLogicalRange(oldRange)
      }
      this.suppressLoadMoreUntil = Date.now() + 400
    }

    this.renderStudySeries()
    this.scheduleProfileUpdate()
    this.syncCyq()
  }

  updateLastBar(bar: Bar): void {
    if (this.destroyed || this.bars.length === 0) return
    const last = this.bars[this.bars.length - 1]
    if (bar.time === last.time) {
      this.bars[this.bars.length - 1] = { ...last, ...bar }
    } else if (bar.time > last.time) {
      this.bars = [...this.bars, bar]
    } else {
      return
    }
    const updated = this.bars[this.bars.length - 1]
    this.candleSeries.update({ ...updated, time: updated.time as Time })
    this.volumeSeries.update({
      time: updated.time as Time,
      value: updated.volume,
      color: updated.close >= updated.open ? this.palette.volumeUp : this.palette.volumeDown,
    })
    this.renderStudySeries()
    this.scheduleProfileUpdate()
  }

  getLastBar(): Bar | null {
    return this.bars.length ? this.bars[this.bars.length - 1] : null
  }

  setStudies(config: Partial<StudyConfig>): void {
    if (this.destroyed) return
    const prevShowCyq = this.config.showCYQ
    this.config = { ...this.config, ...config }
    if (!this.config.showGMM) {
      // 关闭 GMM 时仍保留 Volume Profile 绘制
    }
    if (this.config.showCYQ !== prevShowCyq) {
      this.ensureCyqPane()
    }
    this.renderStudySeries()
    this.scheduleProfileUpdate()
    this.syncCyq()
  }

  private renderStudySeries(): void {
    const klineBars = this.bars
    // MA
    const wanted = this.config.showMA ? this.config.maPeriods.filter((p) => p > 0) : []
    for (const [period, series] of Array.from(this.maSeries.entries())) {
      if (!wanted.includes(period)) {
        this.chart.removeSeries(series)
        this.maSeries.delete(period)
      }
    }
    wanted.forEach((period, index) => {
      let series = this.maSeries.get(period)
      if (!series) {
        series = this.chart.addSeries(LineSeries, {
          color: MA_COLORS[index % MA_COLORS.length],
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
        })
        this.maSeries.set(period, series)
      }
      series.setData(
        computeMAFromBars(klineBars, period).map((pt) => ({
          time: pt.time as Time,
          value: pt.value,
        })),
      )
    })

    // VWAP
    if (this.config.showVWAP && klineBars.length > 0) {
      if (!this.vwapSeries) {
        this.vwapSeries = this.chart.addSeries(LineSeries, {
          color: VWAP_COLOR,
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: true,
        })
      }
      this.vwapSeries.setData(
        computeVWAPFromBars(klineBars).map((pt) => ({
          time: pt.time as Time,
          value: pt.value,
        })),
      )
    } else if (this.vwapSeries) {
      this.chart.removeSeries(this.vwapSeries)
      this.vwapSeries = null
    }
  }

  private scheduleProfileUpdate(): void {
    if (this.destroyed) return
    if (this.rafId != null) return
    const run = () => {
      this.rafId = null
      this.updateVisibleProfile()
    }
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this.rafId = window.requestAnimationFrame(run)
    } else {
      run()
    }
  }

  private updateVisibleProfile(): void {
    let visibleProfile: VolumeProfileData | null = null
    if (this.bars.length >= 2) {
      const range = this.chart.timeScale().getVisibleLogicalRange()
      if (range) {
        const from = Math.max(0, Math.floor(range.from))
        const to = Math.min(this.bars.length - 1, Math.ceil(range.to))
        const visible = this.bars.slice(from, to + 1)
        if (visible.length >= 2) {
          visibleProfile = computeVolumeProfileFromKlines(
            barsToKlines(visible),
            this.config.vpBins,
          )
        }
      }
    }
    const profile = visibleProfile || this.backendProfile
    const gmm =
      this.config.showGMM && profile?.profile?.length
        ? fitGMMToProfile(profile.profile, this.config.gmmMaxComponents)
        : null
    this.volumePrimitive.update({
      profile,
      gmm,
      showProfile: this.config.showVolumeProfile,
      showGMM: this.config.showGMM,
      gmmThreshold: this.config.gmmThreshold,
      currentPrice: this.currentPrice,
      palette: this.palette,
    })
  }

  private getVisiblePriceRange(): { min: number; max: number } | null {
    const paneHeight = this.chart.paneSize(0).height
    if (paneHeight <= 0) return null
    const top = this.candleSeries.coordinateToPrice(0)
    const bottom = this.candleSeries.coordinateToPrice(paneHeight)
    if (top != null && bottom != null && top > bottom) {
      return { min: bottom, max: top }
    }
    const scaleRange = this.candleSeries.priceScale().getVisibleRange()
    if (scaleRange) return { min: scaleRange.from, max: scaleRange.to }
    return null
  }

  private ensureCyqPane(): void {
    if (!this.config.showCYQ) {
      this.removeCyqPane()
      return
    }
    if (!this.cyqInfo) return
    if (!this.cyqPane) {
      const pane = this.chart.addPane(true)
      this.cyqPrimitive = new CyqPrimitive({
        info: this.cyqInfo,
        palette: this.palette,
        getPriceRange: () => this.getVisiblePriceRange(),
      })
      pane.attachPrimitive(this.cyqPrimitive)
      this.cyqPane = pane
      this.applyPaneStretch()
    }
  }

  private removeCyqPane(): void {
    if (this.cyqPane) {
      if (this.cyqPrimitive) this.cyqPane.detachPrimitive(this.cyqPrimitive)
      const index = this.cyqPane.paneIndex()
      this.cyqPane = null
      this.cyqPrimitive = null
      this.chart.removePane(index)
      this.applyPaneStretch()
    }
  }

  private syncCyq(): void {
    if (!this.cyqPrimitive || !this.cyqInfo) return
    this.cyqPrimitive.update({
      info: this.cyqInfo,
      palette: this.palette,
      getPriceRange: () => this.getVisiblePriceRange(),
    })
  }

  setVolumeProfile(profile: VolumeProfileData | null): void {
    this.backendProfile = profile
    this.scheduleProfileUpdate()
  }

  setCyqInfo(info: CyqInfo | null): void {
    this.cyqInfo = info
    if (this.config.showCYQ && info) {
      this.ensureCyqPane()
    } else if (!info) {
      this.removeCyqPane()
    }
    this.syncCyq()
  }

  setCurrentPrice(price: number | null): void {
    this.currentPrice = price
    this.volumePrimitive.update({
      ...this.volumePrimitive.getState(),
      currentPrice: price,
      palette: this.palette,
    })
  }

  setAlertLevels(levels: AlertLevel[]): void {
    this.currentAlertLevels = levels
    for (const line of this.alertLines) {
      try {
        this.candleSeries.removePriceLine(line)
      } catch {
        /* ignore */
      }
    }
    this.alertLines = levels.map((level) =>
      this.candleSeries.createPriceLine({
        price: level.price,
        color: level.color || this.palette.warn,
        lineWidth: level.lineWidth || 1,
        lineStyle: level.lineStyle ?? LineStyle.Dashed,
        axisLabelVisible: true,
        title: level.title,
      }),
    )
  }

  setTheme(theme: ThemeMode): void {
    if (this.destroyed) return
    this.theme = theme
    this.palette = getChartPalette(theme)
    const p = this.palette
    this.chart.applyOptions({
      layout: {
        background: { color: p.background },
        textColor: p.text,
      },
      grid: {
        vertLines: { color: p.grid },
        horzLines: { color: p.grid },
      },
      crosshair: {
        vertLine: { color: p.crosshair, labelBackgroundColor: p.panel },
        horzLine: { color: p.crosshair, labelBackgroundColor: p.panel },
      },
      rightPriceScale: { borderColor: p.border },
      timeScale: { borderColor: p.border },
    })
    this.candleSeries.applyOptions({
      upColor: p.up,
      downColor: p.down,
      borderUpColor: p.upBorder,
      borderDownColor: p.downBorder,
      wickUpColor: p.up,
      wickDownColor: p.down,
    })
    this.volumeSeries.setData(this.volumeData(this.bars))
    this.volumePrimitive.update({
      ...this.volumePrimitive.getState(),
      palette: p,
    })
    this.syncCyq()
    this.setAlertLevels(this.currentAlertLevels)
  }

  private handleVisibleRangeChange = (): void => {
    if (this.destroyed) return
    this.scheduleProfileUpdate()
    this.syncCyq()
    const range = this.chart.timeScale().getVisibleLogicalRange()
    if (
      range &&
      range.from <= 5 &&
      Date.now() > this.suppressLoadMoreUntil &&
      this.options.getHasMore?.() &&
      !this.options.getLoadingMore?.()
    ) {
      this.options.onLoadMore?.()
    }
  }

  private handleCrosshairMove = (param: { point?: { x: number; y: number } }): void => {
    if (this.destroyed) return
    if (!param.point) {
      this.options.onCrosshairPrice?.(null)
      return
    }
    const price = this.candleSeries.coordinateToPrice(param.point.y)
    this.options.onCrosshairPrice?.(price == null ? null : Number(price))
    this.syncCyq()
  }

  private handleClick = (param: { point?: { x: number; y: number }; paneIndex?: number }): void => {
    if (this.destroyed) return
    if (!param.point) return
    if (param.paneIndex != null && param.paneIndex !== 0) return
    const price = this.candleSeries.coordinateToPrice(param.point.y)
    if (price != null) this.options.onClickPrice?.(Number(price))
  }

  getChart(): IChartApi {
    return this.chart
  }

  getContainer(): HTMLElement {
    return this.container
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    if (this.rafId != null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    try {
      this.candleSeries.detachPrimitive(this.volumePrimitive)
    } catch {
      /* ignore */
    }
    this.removeCyqPane()
    this.chart.remove()
  }
}
