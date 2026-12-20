/**
 * Volume Profile + GMM overlay，使用 lightweight-charts v5 Series Primitive
 * 直接在画布上按价格坐标绘制，替代旧版绝对定位 DOM 叠层。
 */
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts'
import type { GMMFitResult2, VolumeProfileData } from '../../lib/depthChartUtils'
import type { ChartPalette } from '../theme'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

interface PriceMapper {
  priceToCoordinate(price: number): number | null
}

export interface VolumeProfileState {
  profile: VolumeProfileData | null
  gmm: GMMFitResult2 | null
  showProfile: boolean
  showGMM: boolean
  gmmThreshold: number
  currentPrice: number | null
  palette: ChartPalette
}

interface GmmSignal {
  buyLine: number | null
  sellLine: number | null
  density: number | null
  signal: 'buy' | 'sell' | 'neutral' | null
}

export function computeGmmSignal(
  gmm: GMMFitResult2 | null,
  threshold: number,
  currentPrice: number | null,
): GmmSignal {
  if (!gmm?.curve.length) {
    return { buyLine: null, sellLine: null, density: null, signal: null }
  }
  const maxDensity = gmm.curve.reduce((m, p) => (p.fitVolume > m ? p.fitVolume : m), 0)
  if (maxDensity <= 0) {
    return { buyLine: null, sellLine: null, density: null, signal: null }
  }
  const upper = threshold
  const lower = 1 - threshold
  const sorted = [...gmm.curve].sort((a, b) => a.price - b.price)
  let sellLine: number | null = null
  let buyLine: number | null = null
  for (const pt of sorted) {
    if (pt.fitVolume / maxDensity >= upper) {
      sellLine = pt.price
      break
    }
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].fitVolume / maxDensity <= lower) {
      buyLine = sorted[i].price
      break
    }
  }
  let density: number | null = null
  let signal: GmmSignal['signal'] = null
  if (currentPrice != null) {
    const prices = sorted.map((p) => p.price)
    const densities = sorted.map((p) => p.fitVolume)
    const idx = prices.findIndex((p) => p >= currentPrice)
    if (idx === -1) {
      density = densities[densities.length - 1] / maxDensity
    } else if (idx === 0) {
      density = densities[0] / maxDensity
    } else {
      const t = (currentPrice - prices[idx - 1]) / (prices[idx] - prices[idx - 1] || 1)
      density = (densities[idx - 1] + t * (densities[idx] - densities[idx - 1])) / maxDensity
    }
    if (density >= upper) signal = 'sell'
    else if (density <= lower) signal = 'buy'
    else signal = 'neutral'
  }
  return { buyLine, sellLine, density, signal }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

class VolumeProfileRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly primitive: VolumeProfilePrimitive) {}

  draw(target: DrawTarget): void {
    const series = this.primitive.getSeries()
    const state = this.primitive.getState()
    const { profile, gmm, palette } = state
    if (!series) return
    if ((!state.showProfile || !profile?.profile.length) && (!state.showGMM || !gmm)) return

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const width = mediaSize.width
      const height = mediaSize.height
      if (width <= 0 || height <= 0) return
      const right = width - 6
      const maxBarWidth = Math.min(width * 0.3, 220)
      const seriesMapper = series

      const toY = (price: number): number | null => {
        const y = seriesMapper.priceToCoordinate(price)
        return y == null || Number.isNaN(y) ? null : y
      }

      const profilePoints = state.showProfile && profile?.profile?.length ? profile.profile : []
      const gmmCurve = state.showGMM && gmm?.curve?.length ? gmm.curve : []
      const maxProfileVol = profilePoints.reduce((m, p) => Math.max(m, p.volume), 0)
      const maxGmmVol = gmmCurve.reduce((m, p) => Math.max(m, p.fitVolume), 0)
      const maxVol = Math.max(maxProfileVol, maxGmmVol, 1)

      // ---- Volume Profile bars ----
      if (profilePoints.length > 0) {
        const binSize = profile?.bin_size || 0.01
        ctx.fillStyle = palette.vpBar
        for (const point of profilePoints) {
          const y = toY(point.price)
          if (y == null || y < -2 || y > height + 2) continue
          const w = (point.volume / maxVol) * maxBarWidth
          if (w <= 0) continue
          const yHigh = toY(point.price + binSize / 2)
          const yLow = toY(point.price - binSize / 2)
          const barHeight =
            yHigh != null && yLow != null
              ? Math.max(1, Math.abs(yLow - yHigh))
              : Math.max(1.5, profilePoints.length > 1 ? height / profilePoints.length : 2)
          ctx.fillRect(right - w, y - barHeight / 2, w, barHeight)
        }
      }

      // ---- POC line ----
      if (state.showProfile && profile?.poc && profile.poc.price > 0) {
        const y = toY(profile.poc.price)
        if (y != null && y >= 0 && y <= height) {
          ctx.save()
          ctx.strokeStyle = palette.poc
          ctx.lineWidth = 1.5
          ctx.setLineDash([4, 3])
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
          ctx.stroke()
          ctx.setLineDash([])
          ctx.fillStyle = palette.poc
          ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'
          ctx.textAlign = 'left'
          ctx.fillText(`POC ¥${profile.poc.price.toFixed(2)}`, 6, Math.max(12, y - 4))
          ctx.restore()
        }
      }

      // ---- GMM overlay ----
      if (gmmCurve.length > 0 && gmm) {
        // fit curve: x anchored to right edge, proportional to density
        ctx.save()
        ctx.strokeStyle = palette.gmm
        ctx.lineWidth = 1.5
        ctx.globalAlpha = 0.85
        ctx.beginPath()
        let started = false
        for (const pt of gmmCurve) {
          const y = toY(pt.price)
          if (y == null || y < -2 || y > height + 2) continue
          const x = right - (pt.fitVolume / maxVol) * maxBarWidth
          if (!started) {
            ctx.moveTo(x, y)
            started = true
          } else {
            ctx.lineTo(x, y)
          }
        }
        if (started) ctx.stroke()
        ctx.globalAlpha = 1

        // peaks: dashed horizontal line + price label
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
        for (const peak of gmm.peaks) {
          const y = toY(peak.price)
          if (y == null || y < 0 || y > height) continue
          ctx.strokeStyle = palette.gmm
          ctx.globalAlpha = 0.22
          ctx.setLineDash([3, 3])
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
          ctx.stroke()
          ctx.globalAlpha = 1
          ctx.setLineDash([])
          const label = `¥${peak.price.toFixed(2)}`
          const labelW = ctx.measureText(label).width + 8
          const x = Math.max(2, right - (peak.volume / maxVol) * maxBarWidth - labelW - 2)
          const labelY = Math.min(height - 14, Math.max(2, y - 13))
          ctx.fillStyle = palette.gmmLabelBg
          roundRect(ctx, x, labelY, labelW, 14, 3)
          ctx.fill()
          ctx.fillStyle = palette.gmmText
          ctx.textAlign = 'left'
          ctx.fillText(label, x + 4, labelY + 11)
        }

        // buy / sell zones
        const signal = computeGmmSignal(gmm, state.gmmThreshold, state.currentPrice)
        const drawZone = (price: number | null, label: string, color: string) => {
          if (price == null) return
          const y = toY(price)
          if (y == null || y < 0 || y > height) return
          ctx.save()
          ctx.strokeStyle = color
          ctx.globalAlpha = 0.55
          ctx.setLineDash([5, 4])
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
          ctx.stroke()
          ctx.globalAlpha = 1
          ctx.setLineDash([])
          ctx.font = '10px sans-serif'
          ctx.fillStyle = color
          ctx.textAlign = 'right'
          ctx.fillText(label, right - 4, Math.max(11, y - 4))
          ctx.restore()
        }
        drawZone(signal.buyLine, '买入区', palette.buy)
        drawZone(signal.sellLine, '卖出区', palette.sell)

        // density badge at top-right
        if (signal.density != null && signal.signal) {
          const text =
            `密度 ${(signal.density * 100).toFixed(0)}%` +
            (signal.signal === 'buy' ? ' 买入' : signal.signal === 'sell' ? ' 卖出' : '')
          ctx.font = '11px sans-serif'
          const textW = ctx.measureText(text).width
          const bw = textW + 14
          const bh = 20
          const bx = Math.max(4, width - bw - 6)
          const by = 6
          ctx.fillStyle = palette.badgeBg
          roundRect(ctx, bx, by, bw, bh, 4)
          ctx.fill()
          ctx.fillStyle =
            signal.signal === 'buy'
              ? palette.buy
              : signal.signal === 'sell'
                ? palette.sell
                : palette.badgeText
          ctx.textAlign = 'left'
          ctx.fillText(text, bx + 7, by + 14)
        }
        ctx.restore()
      }
    })
  }
}

export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  private series: PriceMapper | null = null
  private requestUpdateFn: (() => void) | null = null
  private state: VolumeProfileState
  private readonly views: readonly IPrimitivePaneView[]

  constructor(state: VolumeProfileState) {
    this.state = state
    const renderer = new VolumeProfileRenderer(this)
    this.views = [
      {
        zOrder: () => 'normal',
        renderer: () => renderer,
      },
    ]
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.series = param.series as unknown as PriceMapper
    this.requestUpdateFn = param.requestUpdate
  }

  detached(): void {
    this.series = null
    this.requestUpdateFn = null
  }

  update(state: VolumeProfileState): void {
    this.state = state
    this.requestUpdateFn?.()
  }

  getState(): VolumeProfileState {
    return this.state
  }

  getSeries(): PriceMapper | null {
    return this.series
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }
}
