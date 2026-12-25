'use client'

import Link from 'next/link'
import { useEffect, useState, useCallback } from 'react'
import { isAuthenticated } from './lib/auth'
import { apiGet } from './lib/apiClient'
import { useQuotes } from './lib/useQuotes'
import { marketClassByValue } from './lib/marketColors'
import { AppPage, CompactStatCard, EmptyState, PageHeader, QuickLinkCard, SurfaceCard } from './components/ui-shell'

interface WatchlistPreviewItem {
  id: number
  stock_code: string
  stock_name?: string
  current_price?: number | null
  change_pct?: number | null
}

interface AlertPreviewItem {
  id: number
  stock_code: string
  stock_name?: string
  current_price: number
  change_pct?: number | null
  created_at: string
}

const INDEX_CODES = ['000001', '399001', '399006']
const INDEX_LABELS: Record<string, string> = {
  '000001': '上证指数',
  '399001': '深证成指',
  '399006': '创业板指',
}

const HERO_CANDLES = [
  { x: 18, open: 122, close: 106, high: 128, low: 102, up: true },
  { x: 40, open: 108, close: 118, high: 124, low: 104, up: false },
  { x: 62, open: 118, close: 112, high: 126, low: 108, up: true },
  { x: 84, open: 112, close: 130, high: 136, low: 110, up: false },
  { x: 106, open: 130, close: 124, high: 138, low: 120, up: true },
  { x: 128, open: 124, close: 146, high: 150, low: 122, up: false },
  { x: 150, open: 146, close: 138, high: 152, low: 134, up: true },
  { x: 172, open: 138, close: 156, high: 162, low: 136, up: false },
  { x: 194, open: 156, close: 148, high: 164, low: 144, up: true },
  { x: 216, open: 148, close: 166, high: 172, low: 146, up: false },
  { x: 238, open: 166, close: 160, high: 174, low: 156, up: true },
  { x: 260, open: 160, close: 178, high: 184, low: 158, up: false },
  { x: 282, open: 178, close: 170, high: 186, low: 166, up: true },
  { x: 304, open: 170, close: 188, high: 194, low: 168, up: false },
  { x: 326, open: 188, close: 180, high: 196, low: 176, up: true },
  { x: 348, open: 180, close: 198, high: 204, low: 178, up: false },
]

function HeroTerminalPreview() {
  return (
    <div className="ve-panel relative overflow-hidden p-3 sm:p-4">
      <div className="ve-grid-bg pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
      <div
        className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full blur-3xl"
        style={{ background: 'var(--brand-glow)' }}
        aria-hidden="true"
      />
      <div className="relative">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
          <div className="flex items-center gap-2">
            <span className="flex gap-1" aria-hidden="true">
              <span className="h-2 w-2 rounded-full bg-[var(--border-strong)]" />
              <span className="h-2 w-2 rounded-full bg-[var(--border-strong)]" />
              <span className="h-2 w-2 rounded-full bg-[var(--brand)]" />
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">600519 · 贵州茅台</span>
          </div>
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-dim)]">
            <span className="ve-live-dot" aria-hidden="true" />
            日线 · 前复权
          </span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2 py-3">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-dim)]">最新价</div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums tracking-tight text-[var(--text-strong)] sm:text-3xl">1,680.00</span>
              <span className="rounded bg-[var(--up-soft)] px-1.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--up)]">+1.24%</span>
            </div>
          </div>
          <div className="flex gap-3 text-right font-mono text-[10px] text-[var(--text-dim)]">
            <div><div>POC</div><div className="text-[var(--text-strong)]">1,642.50</div></div>
            <div><div>VWAP</div><div className="text-[var(--text-strong)]">1,658.20</div></div>
            <div><div>GMM</div><div className="text-[var(--brand-strong)]">买入区</div></div>
          </div>
        </div>

        <svg viewBox="0 0 520 220" className="h-auto w-full" role="img" aria-label="K 线图预览">
          <defs>
            <linearGradient id="hero-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[36, 76, 116, 156, 196].map((y) => (
            <line key={y} x1="0" x2="520" y1={y} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
          ))}
          <path
            d="M0 186 L24 172 L48 178 L72 160 L96 168 L120 148 L144 154 L168 134 L192 142 L216 120 L240 128 L264 108 L288 116 L312 96 L336 104 L360 84 L384 92 L408 70 L432 78 L456 56 L480 64 L520 44 L520 220 L0 220 Z"
            fill="url(#hero-area)"
          />
          <path
            d="M0 186 L24 172 L48 178 L72 160 L96 168 L120 148 L144 154 L168 134 L192 142 L216 120 L240 128 L264 108 L288 116 L312 96 L336 104 L360 84 L384 92 L408 70 L432 78 L456 56 L480 64 L520 44"
            fill="none"
            stroke="var(--brand)"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {HERO_CANDLES.map((c) => {
            const color = c.up ? 'var(--up)' : 'var(--down)'
            const top = Math.min(c.open, c.close)
            const height = Math.max(Math.abs(c.close - c.open), 2)
            return (
              <g key={c.x}>
                <line x1={c.x + 6} x2={c.x + 6} y1={c.high} y2={c.low} stroke={color} strokeWidth="1.2" />
                <rect x={c.x} y={top} width="12" height={height} rx="1" fill={color} opacity="0.88" />
              </g>
            )
          })}
          <line x1="0" x2="520" y1="96" y2="96" stroke="var(--brand)" strokeWidth="1" strokeDasharray="4 4" opacity="0.55" />
          <rect x="424" y="78" width="82" height="20" rx="5" fill="var(--brand-soft)" stroke="var(--brand-line)" />
          <text x="465" y="92" textAnchor="middle" fontSize="10" fill="var(--brand-strong)" fontFamily="var(--font-mono)">GMM 买入区</text>
        </svg>

        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
          {[
            { label: '上证指数', value: '3,248.12', pct: '+0.62%' },
            { label: '深证成指', value: '10,846.30', pct: '-0.21%' },
            { label: '创业板指', value: '2,184.77', pct: '+1.08%' },
          ].map((item) => (
            <div key={item.label} className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-2">
              <div className="truncate text-[10px] text-[var(--text-dim)]">{item.label}</div>
              <div className="mt-0.5 text-xs font-semibold tabular-nums text-[var(--text-strong)] sm:text-sm">{item.value}</div>
              <div className={`text-[10px] font-medium tabular-nums ${item.pct.startsWith('+') ? 'text-[var(--up)]' : 'text-[var(--down)]'}`}>
                {item.pct}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function HomePage() {
  const [mounted, setMounted] = useState(false)
  const [isLoggedIn, setIsLoggedIn] = useState(false)

  // Watchlist preview
  const [watchlistPreview, setWatchlistPreview] = useState<WatchlistPreviewItem[]>([])
  const [watchlistLoading, setWatchlistLoading] = useState(false)

  // Recent alerts
  const [alertsPreview, setAlertsPreview] = useState<AlertPreviewItem[]>([])
  const [alertsLoading, setAlertsLoading] = useState(false)

  const indexQuotes = useQuotes(isLoggedIn ? INDEX_CODES : [], 30000)

  const fetchDashboardData = useCallback(async () => {
    if (!isAuthenticated()) return
    setWatchlistLoading(true)
    setAlertsLoading(true)
    try {
      const [watchlistResp, alertsResp] = await Promise.allSettled([
        apiGet<{ success?: boolean; data?: WatchlistPreviewItem[] }>('/watchlist'),
        apiGet<{ success?: boolean; data?: AlertPreviewItem[] }>('/alerts', {
          params: { limit: 5, offset: 0 },
        }),
      ])
      if (watchlistResp.status === 'fulfilled' && watchlistResp.value?.success) {
        setWatchlistPreview((watchlistResp.value.data || []).slice(0, 5))
      }
      if (alertsResp.status === 'fulfilled' && alertsResp.value?.success) {
        setAlertsPreview(alertsResp.value.data || [])
      }
    } finally {
      setWatchlistLoading(false)
      setAlertsLoading(false)
    }
  }, [])

  useEffect(() => {
    setMounted(true)
    const loggedIn = isAuthenticated()
    setIsLoggedIn(loggedIn)
    if (loggedIn) {
      fetchDashboardData()
    }
  }, [fetchDashboardData])

  if (!mounted) return null

  // Unauthenticated: landing page
  if (!isLoggedIn) {
    return (
      <AppPage>
        <section className="relative grid items-center gap-8 py-2 lg:grid-cols-[minmax(0,1.04fr)_minmax(0,0.96fr)] lg:gap-10 lg:py-6">
          <div className="min-w-0 space-y-5">
            <div className="ve-eyebrow">
              <span className="ve-live-dot" aria-hidden="true" />
              A-Share Research Terminal
            </div>
            <h1 className="ve-hero-title">
              把 A 股市场，
              <br />
              <span className="ve-hero-gradient">读成一张图。</span>
            </h1>
            <p className="max-w-xl text-sm leading-7 text-[var(--text-muted)] sm:text-[15px]">
              VeWealth 把实时行情、Volume Profile、GMM 筹码分布、条件预警与策略回测放进同一个研究工作台，
              让每一次判断都有数据依据。
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link href="/depth" className="ve-button-primary px-4 py-2.5">
                进入深度分析
                <span aria-hidden="true">→</span>
              </Link>
              <Link href="/login" className="ve-button-secondary px-4 py-2.5">
                登录 / 注册
              </Link>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-dim)]">
              <span>Real-time Quotes</span>
              <span className="h-1 w-1 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
              <span>GMM Distribution</span>
              <span className="h-1 w-1 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
              <span>Strategy Backtest</span>
            </div>
          </div>
          <HeroTerminalPreview />
        </section>

        <section aria-label="核心能力" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <QuickLinkCard
            href="/depth"
            label="深度数据"
            icon="◎"
            title="量价分布与筹码分析"
            description="TradingView 风格 K 线工作区，叠加 Volume Profile、GMM 拟合与 CYQ 筹码分布。"
            stats="无需登录"
          />
          <QuickLinkCard
            href="/login"
            label="策略选股"
            icon="⌕"
            title="全市场信号扫描"
            description="选择策略与参数，扫描主板 / 创业板 / 科创板 / 北交所，按评分列出命中标的。"
            stats="需登录"
          />
          <QuickLinkCard
            href="/login"
            label="监控预警"
            icon="◉"
            title="自选分组与条件预警"
            description="分组管理自选股，按价格或 GMM 密度设置规则，触发后通过微信通知。"
            stats="需登录"
          />
          <QuickLinkCard
            href="/login"
            label="回测中心"
            icon="↻"
            title="策略验证与归因"
            description="从任务配置、运行观测到成交与持仓快照，完整复盘策略表现。"
            stats="需登录"
          />
        </section>

        <section className="ve-panel flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="ve-kv-label">Workflow</div>
            <p className="text-sm text-[var(--text-strong)]">发现机会 → 深度验证 → 监控预警 → 回测迭代</p>
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-dim)]">
            {['01 选股', '02 图表', '03 预警', '04 回测'].map((step) => (
              <span key={step} className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-1.5">
                {step}
              </span>
            ))}
          </div>
        </section>
      </AppPage>
    )
  }

  // Authenticated: operational dashboard
  const upCount = watchlistPreview.filter((i) => (i.change_pct ?? 0) > 0).length
  const downCount = watchlistPreview.filter((i) => (i.change_pct ?? 0) < 0).length

  return (
    <AppPage>
      <PageHeader
        eyebrow="Workspace"
        title="市场工作台"
        description="实时指数、自选股速览与最近预警，一屏掌握今日市场。"
        actions={
          <>
            <Link href="/depth" className="ve-button-primary">深度分析</Link>
            <Link href="/backtest" className="ve-button-secondary">新建回测</Link>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Left: indices + watchlist */}
        <div className="space-y-3 lg:col-span-8">
          <section aria-label="市场概览" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {INDEX_CODES.map((code) => {
              const q = indexQuotes[code]
              const pct = q?.change_pct
              const positive = pct != null && pct > 0
              const negative = pct != null && pct < 0
              return (
                <div
                  key={code}
                  className={`ve-panel border-l-2 p-3 ${
                    positive ? 'border-l-[var(--up)]' : negative ? 'border-l-[var(--down)]' : 'border-l-[var(--border)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="ve-kv-label truncate">{INDEX_LABELS[code] || code}</span>
                    <span className="font-mono text-[10px] text-[var(--text-dim)]">{code}</span>
                  </div>
                  <div className="mt-2 text-lg font-semibold tabular-nums tracking-tight text-[var(--text-strong)]">
                    {q?.price != null ? q.price.toFixed(2) : <span className="text-[var(--text-dim)]">—</span>}
                  </div>
                  <div className={`mt-0.5 text-xs font-medium tabular-nums ${pct != null ? marketClassByValue(pct) : 'text-[var(--text-dim)]'}`}>
                    {pct != null ? `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%` : '等待行情'}
                  </div>
                </div>
              )
            })}
          </section>

          <SurfaceCard
            title="自选股速览"
            description={`${upCount} 涨 · ${downCount} 跌 · 共 ${watchlistPreview.length} 只`}
            actions={
              <Link href="/watchlist" className="ve-tab-button text-xs">
                查看全部 →
              </Link>
            }
          >
            {watchlistLoading && watchlistPreview.length === 0 ? (
              <div className="space-y-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="ve-skeleton h-11" />
                ))}
              </div>
            ) : watchlistPreview.length > 0 ? (
              <div className="divide-y divide-[var(--border-subtle)]">
                {watchlistPreview.map((item) => (
                  <Link
                    key={item.id}
                    href={`/depth?code=${item.stock_code}`}
                    className="-mx-2 flex items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2.5 transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[var(--text-strong)]">{item.stock_name || item.stock_code}</div>
                      <div className="font-mono text-[11px] text-[var(--text-dim)]">{item.stock_code}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-right">
                      <span className="text-sm font-semibold tabular-nums text-[var(--text-strong)]">
                        {item.current_price != null ? `¥${item.current_price.toFixed(2)}` : '—'}
                      </span>
                      {item.change_pct != null ? (
                        <span
                          className={`min-w-[4.75rem] rounded px-1.5 py-0.5 text-right text-xs font-semibold tabular-nums ${marketClassByValue(item.change_pct)} ${
                            item.change_pct > 0 ? 'bg-[var(--up-soft)]' : item.change_pct < 0 ? 'bg-[var(--down-soft)]' : 'bg-[var(--surface-subtle)]'
                          }`}
                        >
                          {item.change_pct > 0 ? '+' : ''}{item.change_pct.toFixed(2)}%
                        </span>
                      ) : null}
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                title="还没有自选股"
                description="在监控台中添加你关注的标的，实时跟踪价格与 GMM 信号。"
                action={<Link href="/watchlist" className="ve-button-primary">前往监控台</Link>}
              />
            )}
          </SurfaceCard>
        </div>

        {/* Right: stats + alerts + shortcuts */}
        <div className="space-y-3 lg:col-span-4">
          <div className="grid grid-cols-3 gap-2">
            <CompactStatCard label="自选股" value={watchlistPreview.length.toLocaleString()} tone="brand" />
            <CompactStatCard label="上涨" value={upCount.toLocaleString()} tone="positive" />
            <CompactStatCard label="下跌" value={downCount.toLocaleString()} tone="negative" />
          </div>

          <SurfaceCard
            title="最近预警"
            description={alertsPreview.length > 0 ? `最近 ${alertsPreview.length} 条触发记录` : undefined}
            actions={
              alertsPreview.length > 0 ? (
                <Link href="/alerts" className="ve-tab-button text-xs">
                  查看全部 →
                </Link>
              ) : null
            }
          >
            {alertsLoading && alertsPreview.length === 0 ? (
              <div className="space-y-2">
                {[1, 2].map((i) => (
                  <div key={i} className="ve-skeleton h-12" />
                ))}
              </div>
            ) : alertsPreview.length > 0 ? (
              <div className="space-y-2">
                {alertsPreview.map((alert) => (
                  <Link
                    key={alert.id}
                    href={`/depth?code=${alert.stock_code}`}
                    className="block rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2.5 transition-colors hover:border-[var(--border)] hover:bg-[var(--panel)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-sm font-medium text-[var(--text-strong)]">{alert.stock_name || alert.stock_code}</span>
                        <span className="ml-2 font-mono text-[10px] text-[var(--text-dim)]">{alert.stock_code}</span>
                      </div>
                      {alert.change_pct != null ? (
                        <span className={`text-xs font-semibold tabular-nums ${marketClassByValue(alert.change_pct)}`}>
                          {alert.change_pct > 0 ? '+' : ''}{alert.change_pct.toFixed(2)}%
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-dim)]">
                      <span className="tabular-nums">触发价 ¥{alert.current_price.toFixed(2)}</span>
                      <span>{new Date(alert.created_at).toLocaleString()}</span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState title="暂无预警" description="当自选股价格或 GMM 信号触发阈值时，这里会显示记录。" />
            )}
          </SurfaceCard>

          <section className="ve-panel">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="ve-kv-label">快捷入口</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { href: '/screener', label: '策略选股', hint: '全市场扫描' },
                { href: '/watchlist', label: '监控台', hint: '自选与分组' },
                { href: '/alerts', label: '预警规则', hint: '价格 / GMM' },
                { href: '/settings', label: '账号设置', hint: '微信与阈值' },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2.5 transition-colors hover:border-[var(--brand-line)] hover:bg-[var(--brand-soft)]"
                >
                  <div className="text-xs font-medium text-[var(--text-strong)]">{item.label}</div>
                  <div className="mt-0.5 text-[10px] text-[var(--text-dim)]">{item.hint}</div>
                </Link>
              ))}
            </div>
          </section>
        </div>
      </div>
    </AppPage>
  )
}
