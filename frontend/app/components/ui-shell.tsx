import Link from 'next/link'
import type { ReactNode } from 'react'

export function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ')
}

export function AppPage({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cx('app-page-shell', className)}>
      <div className="app-page-container">{children}</div>
    </div>
  )
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  badges,
  align = 'left',
}: {
  eyebrow?: string
  title: string
  description?: string
  actions?: ReactNode
  badges?: ReactNode
  align?: 'left' | 'center'
}) {
  return (
    <header className={cx('ve-page-header', align === 'center' && 'items-center text-center')}>
      <div className={cx('ve-page-header-main', align === 'center' && 'items-center')}>
        {eyebrow ? <div className="ve-eyebrow">{eyebrow}</div> : null}
        <h1 className="ve-page-title">{title}</h1>
        {description ? <p className="ve-page-description">{description}</p> : null}
        {badges ? (
          <div className={cx('flex flex-wrap gap-1.5 pt-0.5', align === 'center' && 'justify-center')}>{badges}</div>
        ) : null}
      </div>
      {actions ? (
        <div className={cx('ve-page-header-actions', align === 'center' && 'justify-center')}>{actions}</div>
      ) : null}
    </header>
  )
}

export function SurfaceCard({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cx('ve-panel', className)}>
      {title || description || actions ? (
        <header className="mb-3.5 flex flex-col gap-2.5 border-b border-[var(--border-subtle)] pb-3 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-0.5">
            {title ? <h2 className="text-[0.95rem] font-semibold tracking-tight text-[var(--text-strong)]">{title}</h2> : null}
            {description ? <p className="max-w-2xl text-xs leading-5 text-[var(--text-muted)]">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cx('space-y-3', bodyClassName)}>{children}</div>
    </section>
  )
}

export function MetricCard({
  label,
  value,
  meta,
  icon,
  tone = 'default',
}: {
  label: string
  value: ReactNode
  meta?: ReactNode
  icon?: ReactNode
  tone?: 'default' | 'brand' | 'positive' | 'warning'
}) {
  return (
    <div className={cx('ve-metric-card', `ve-metric-card--${tone}`)}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="ve-kv-label truncate">{label}</div>
          <div className="truncate text-lg font-semibold tracking-tight text-[var(--text-strong)] tabular-nums md:text-xl">{value}</div>
        </div>
        {icon ? <div className="ve-metric-icon" aria-hidden="true">{icon}</div> : null}
      </div>
      {meta ? <div className="truncate text-[11px] leading-4 text-[var(--text-muted)]">{meta}</div> : null}
    </div>
  )
}

export function InfoPill({ children }: { children: ReactNode }) {
  return <span className="ve-info-pill">{children}</span>
}

export function CompactStatCard({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: ReactNode
  tone?: 'default' | 'brand' | 'positive' | 'negative'
}) {
  const valueColor =
    tone === 'brand' ? 'text-[var(--brand)]' :
    tone === 'positive' ? 'text-[var(--up)]' :
    tone === 'negative' ? 'text-[var(--down)]' :
    'text-[var(--text-strong)]'
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--panel)] px-3 py-2">
      <div className="ve-kv-label truncate">{label}</div>
      <div className={`mt-0.5 text-base font-semibold tabular-nums ${valueColor}`}>{value}</div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="ve-empty-state">
      <div className="space-y-1.5">
        <h3 className="text-sm font-semibold text-[var(--text-strong)]">{title}</h3>
        {description ? <p className="mx-auto max-w-md text-xs leading-5 text-[var(--text-muted)]">{description}</p> : null}
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  )
}

export function QuickLinkCard({
  href,
  label,
  title,
  description,
  stats,
  icon,
}: {
  href: string
  label: string
  title: string
  description: string
  stats?: string
  icon?: ReactNode
}) {
  return (
    <Link href={href} className="ve-quick-link-card group">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {icon ? <span className="ve-metric-icon" aria-hidden="true">{icon}</span> : null}
          <span className="ve-info-pill">{label}</span>
        </div>
        <span className="ve-arrow text-sm text-[var(--text-dim)]">→</span>
      </div>
      <div className="space-y-1.5">
        <h3 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">{title}</h3>
        <p className="text-xs leading-5 text-[var(--text-muted)]">{description}</p>
      </div>
      {stats ? <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-dim)]">{stats}</div> : null}
    </Link>
  )
}
