/**
 * CYQ 筹码分布独立窗格（lightweight-charts v5 Pane Primitive）。
 * 使用主图可见价格区间把价格映射到副窗格 y 坐标，与主图价格轴缩放保持对齐。
 */
import type {
  IPanePrimitive,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  PaneAttachedParameter,
  Time,
} from 'lightweight-charts'
import type { CyqInfo } from '../../lib/depthChartUtils'
import type { ChartPalette } from '../theme'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

export interface CyqState {
  info: CyqInfo | null
  palette: ChartPalette
  getPriceRange: () => { min: number; max: number } | null
}

class CyqRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly primitive: CyqPrimitive) {}

  draw(target: DrawTarget): void {
    const state = this.primitive.getState()
    const info = state.info
    const range = state.getPriceRange()
    if (!info || !range || range.max <= range.min) return
    const { palette } = state

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const width = mediaSize.width
      const height = mediaSize.height
      if (width <= 0 || height <= 0) return
      const priceToY = (price: number) =>
        ((range.max - price) / (range.max - range.min)) * height
      const clampY = (y: number) => Math.max(0, Math.min(height, y))

      // 90% cost band
      if (info.cost_90_low > 0 && info.cost_90_high > 0) {
        const yHigh = clampY(priceToY(info.cost_90_high))
        const yLow = clampY(priceToY(info.cost_90_low))
        ctx.fillStyle = palette.band90
        ctx.fillRect(6, yHigh, width - 12, Math.max(1, yLow - yHigh))
        ctx.fillStyle = palette.warn
        ctx.font = '10px sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText(`90% ¥${info.cost_90_low.toFixed(2)}-${info.cost_90_high.toFixed(2)}`, 10, Math.max(10, yHigh - 3))
      }

      // 70% cost band
      if (info.cost_70_low > 0 && info.cost_70_high > 0) {
        const yHigh = clampY(priceToY(info.cost_70_high))
        const yLow = clampY(priceToY(info.cost_70_low))
        ctx.fillStyle = palette.band70
        ctx.fillRect(12, yHigh, width - 24, Math.max(1, yLow - yHigh))
      }

      // average cost line
      if (info.avg_cost > 0) {
        const y = clampY(priceToY(info.avg_cost))
        ctx.save()
        ctx.strokeStyle = palette.gmm
        ctx.lineWidth = 1.5
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(width, y)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = palette.gmm
        ctx.font = '10px ui-monospace, monospace'
        ctx.textAlign = 'right'
        ctx.fillText(`AVG ¥${info.avg_cost.toFixed(2)}`, width - 6, Math.max(11, y - 4))
        ctx.restore()
      }

      // header stats
      const profitPct = (info.profit_ratio * 100).toFixed(1)
      const stats = `获利 ${profitPct}% · 集中度90 ${(info.concentration_90 * 100).toFixed(2)}% · 70 ${(info.concentration_70 * 100).toFixed(2)}%`
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'left'
      const statsW = ctx.measureText(stats).width + 10
      ctx.fillStyle = palette.badgeBg
      ctx.fillRect(4, 4, Math.min(width - 8, statsW), 16)
      ctx.fillStyle = palette.badgeText
      ctx.fillText(stats, 9, 15)
    })
  }
}

export class CyqPrimitive implements IPanePrimitive<Time> {
  private state: CyqState
  private requestUpdateFn: (() => void) | null = null
  private readonly views: readonly IPrimitivePaneView[]

  constructor(state: CyqState) {
    this.state = state
    const renderer = new CyqRenderer(this)
    this.views = [
      {
        zOrder: () => 'normal',
        renderer: () => renderer,
      },
    ]
  }

  attached(param: PaneAttachedParameter<Time>): void {
    this.requestUpdateFn = param.requestUpdate
  }

  detached(): void {
    this.requestUpdateFn = null
  }

  update(state: CyqState): void {
    this.state = state
    this.requestUpdateFn?.()
  }

  getState(): CyqState {
    return this.state
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }
}
