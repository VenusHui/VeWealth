'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clearAuth, getUser, isAuthenticated } from '../lib/auth'
import { cx } from './ui-shell'
import BrandMark from './BrandMark'
import ThemeToggle from './ThemeToggle'

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {children}
    </svg>
  )
}

const icons = {
  home: (
    <Icon>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M10 20v-5h4v5" />
    </Icon>
  ),
  chart: (
    <Icon>
      <path d="M7 4v4M7 14v6M17 4v10M17 18v2" />
      <rect x="4.5" y="8" width="5" height="6" rx="1" />
      <rect x="14.5" y="14" width="5" height="4" rx="1" />
    </Icon>
  ),
  screener: (
    <Icon>
      <path d="M4 5h16l-6 7v6l-4 2v-8L4 5Z" />
    </Icon>
  ),
  watchlist: (
    <Icon>
      <path d="M4 6h10M4 12h10M4 18h7" />
      <path d="m17 10 1.2 2.5 2.8.4-2 2 .5 2.8L17 16.4 14.5 17.7l.5-2.8-2-2 2.8-.4L17 10Z" />
    </Icon>
  ),
  alerts: (
    <Icon>
      <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </Icon>
  ),
  backtest: (
    <Icon>
      <path d="M4 19V5M4 19h16" />
      <path d="m7 15 4-4 3 2 5-6" />
      <path d="M16 7h3v3" />
    </Icon>
  ),
  settings: (
    <Icon>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </Icon>
  ),
  more: (
    <Icon>
      <circle cx="5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </Icon>
  ),
}

interface NavLinkItem {
  href: string
  label: string
  icon: ReactNode
  requireAuth?: boolean
}

export default function Navbar() {
  const pathname = usePathname()
  const [username, setUsername] = useState<string>('')
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const moreDialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (isAuthenticated()) {
      const user = getUser()
      if (user) {
        setUsername(user.username)
        setIsLoggedIn(true)
        return
      }
    }
    setIsLoggedIn(false)
    setUsername('')
  }, [pathname])

  useEffect(() => {
    setMoreOpen(false)
  }, [pathname])

  const closeMore = useCallback(() => {
    setMoreOpen(false)
    requestAnimationFrame(() => moreButtonRef.current?.focus())
  }, [])

  useEffect(() => {
    if (!moreOpen) return
    const dialog = moreDialogRef.current
    const focusables = dialog
      ? Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        )
      : []
    focusables[0]?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMore()
        return
      }
      if (event.key === 'Tab' && focusables.length > 0) {
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [moreOpen, closeMore])

  const navLinks = useMemo<NavLinkItem[]>(
    () => [
      { href: '/', label: '首页', icon: icons.home },
      { href: '/depth', label: '深度数据', icon: icons.chart },
      { href: '/screener', label: '选股', icon: icons.screener, requireAuth: true },
      { href: '/watchlist', label: '监控台', icon: icons.watchlist, requireAuth: true },
      { href: '/alerts', label: '预警', icon: icons.alerts, requireAuth: true },
      { href: '/backtest', label: '回测中心', icon: icons.backtest, requireAuth: true },
      { href: '/settings', label: '设置', icon: icons.settings, requireAuth: true },
    ],
    [],
  )

  const visibleLinks = navLinks.filter((link) => !link.requireAuth || isLoggedIn)
  const bottomPrimary = navLinks.filter((link) => ['/', '/depth', '/screener', '/watchlist'].includes(link.href))
  const moreLinks = navLinks.filter((link) => ['/alerts', '/backtest', '/settings'].includes(link.href))
  const moreActive = moreLinks.some((link) => pathname === link.href || pathname.startsWith(`${link.href}/`))

  const isActive = (href: string) => pathname === href || (href !== '/' && pathname.startsWith(`${href}/`))

  const handleLogout = () => {
    clearAuth()
    setIsLoggedIn(false)
    setUsername('')
    setMoreOpen(false)
    window.location.href = '/'
  }

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-[var(--border-subtle)] bg-[var(--nav-bg)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1480px] items-center gap-3 px-3 md:px-5">
          <Link href="/" className="group flex shrink-0 items-center gap-2.5">
            <BrandMark size={30} />
            <div className="flex flex-col leading-none">
              <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-strong)]">VeWealth</span>
              <span className="mt-1 hidden font-mono text-[9px] uppercase tracking-[0.16em] text-[var(--text-dim)] sm:block">
                A-Share Terminal
              </span>
            </div>
          </Link>

          <nav aria-label="主导航" className="hidden min-w-0 flex-1 items-center gap-0.5 lg:flex">
            {visibleLinks.map((link) => {
              const active = isActive(link.href)
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cx(
                    'flex items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                    active
                      ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-strong)]',
                  )}
                  aria-current={active ? 'page' : undefined}
                >
                  {link.icon}
                  <span className="whitespace-nowrap">{link.label}</span>
                </Link>
              )
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2 lg:ml-0">
            <ThemeToggle />
            {isLoggedIn ? (
              <>
                <div className="hidden items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] py-1 pl-1 pr-2.5 sm:flex">
                  <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--brand-soft)] text-[11px] font-semibold text-[var(--brand-strong)]">
                    {username.slice(0, 1).toUpperCase() || 'U'}
                  </span>
                  <span className="max-w-[96px] truncate text-xs text-[var(--text-muted)]">{username}</span>
                </div>
                <button onClick={handleLogout} className="ve-button-secondary hidden px-3 py-1.5 text-xs sm:inline-flex">
                  退出
                </button>
              </>
            ) : (
              <Link href="/login" className="ve-button-primary px-3.5 py-1.5 text-xs">
                登录 / 注册
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* 移动端底部导航：拇指可达，避免顶部链接横向滚动 */}
      <nav
        aria-label="移动端主导航"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--border-subtle)] bg-[var(--nav-bg)] backdrop-blur-xl lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="mx-auto flex h-[58px] max-w-lg items-stretch justify-around px-1">
          {bottomPrimary.map((link) => {
            if (link.requireAuth && !isLoggedIn) return null
            const active = isActive(link.href)
            return (
              <Link
                key={link.href}
                href={link.href}
                className={cx(
                  'relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
                  active ? 'text-[var(--brand-strong)]' : 'text-[var(--text-dim)]',
                )}
                aria-current={active ? 'page' : undefined}
              >
                {active ? <span className="absolute top-0 h-0.5 w-6 rounded-b bg-[var(--brand)]" aria-hidden="true" /> : null}
                {link.icon}
                <span>{link.label === '深度数据' ? '行情' : link.label === '监控台' ? '监控' : link.label}</span>
              </Link>
            )
          })}
          <button
            ref={moreButtonRef}
            type="button"
            onClick={() => (moreOpen ? closeMore() : setMoreOpen(true))}
            className={cx(
              'relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
              moreActive || moreOpen ? 'text-[var(--brand-strong)]' : 'text-[var(--text-dim)]',
            )}
            aria-expanded={moreOpen}
            aria-controls={moreOpen ? 'mobile-more-menu' : undefined}
          >
            {moreActive || moreOpen ? <span className="absolute top-0 h-0.5 w-6 rounded-b bg-[var(--brand)]" aria-hidden="true" /> : null}
            {icons.more}
            <span>更多</span>
          </button>
        </div>
      </nav>

      {moreOpen ? (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <button
            type="button"
            aria-label="关闭菜单"
            className="absolute inset-0 bg-[var(--overlay)] backdrop-blur-sm"
            onClick={closeMore}
          />
          <div
            ref={moreDialogRef}
            id="mobile-more-menu"
            role="dialog"
            aria-modal="true"
            aria-label="更多导航"
            className="absolute inset-x-2 bottom-[calc(58px+env(safe-area-inset-bottom,0px))] rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--panel)] p-2 shadow-[var(--shadow)]"
          >
            <div className="flex items-center justify-between px-2 py-1.5">
              <span className="ve-kv-label">更多</span>
              <span className="text-xs text-[var(--text-dim)]">{isLoggedIn ? username : '访客模式'}</span>
            </div>
            {isLoggedIn ? (
              <>
                <div className="grid grid-cols-2 gap-1">
                  {moreLinks.map((link) => {
                    const active = isActive(link.href)
                    return (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={closeMore}
                        className={cx(
                          'flex items-center gap-2 rounded-[var(--radius-control)] px-3 py-2.5 text-sm font-medium transition-colors',
                          active
                            ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)]'
                            : 'text-[var(--text)] hover:bg-[var(--surface-hover)]',
                        )}
                      >
                        {link.icon}
                        {link.label}
                      </Link>
                    )
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="mt-1.5 flex w-full items-center justify-center rounded-[var(--radius-control)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5 text-sm font-medium text-[var(--danger)]"
                >
                  退出登录
                </button>
              </>
            ) : (
              <div className="space-y-2 px-1 pb-1">
                <p className="px-1 text-xs leading-5 text-[var(--text-muted)]">
                  登录后可访问选股、监控台、预警、回测与设置。
                </p>
                <Link
                  href="/login"
                  className="ve-button-primary w-full"
                  onClick={closeMore}
                >
                  登录 / 注册
                </Link>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  )
}
