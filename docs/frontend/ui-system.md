# UI System (Market Terminal · Ant Design v6 + Tailwind)

## Design Direction
- **TradingView 式信息密度**：数据优先、紧凑但不拥挤、等宽数字（`tabular-nums`）、细发丝边框、低圆角。
- **Awwwards 式质感**：克制的渐变/网格背景、明确的排版层级、少量高对比强调色、有节制的动效。
- **双主题**：浅色（默认跟随系统）与暗色终端主题，通过 `html[data-theme]` + CSS 变量切换。
- **A 股语义色**：红涨绿跌（`--up` / `--down`），不可在图表或列表中反转。

## Stack
- Component system: Ant Design `6.3.3`
- Styling: Tailwind CSS (layout/spacing) + CSS custom properties in `app/globals.css`
- AntD theme: `app/components/AntdThemeProvider.tsx` maps the same palette to `ConfigProvider` tokens (light/dark algorithm, tables, modals, segmented, drawer).
- Theme bootstrap: inline script in `app/layout.tsx` sets `data-theme` before hydration to avoid flashing.

## Token Groups (`app/globals.css`)
- Surfaces: `--bg`, `--bg-deep`, `--panel`, `--panel-2`, `--surface-subtle`, `--surface-hover`, `--nav-bg`, `--overlay`
- Text: `--text`, `--text-strong`, `--text-muted`, `--text-dim`
- Brand: `--brand`, `--brand-strong`, `--brand-hover`, `--brand-contrast`, `--brand-soft`, `--brand-line`, `--brand-glow`
- Market / status: `--up*`, `--down*`, `--warn-*`, `--danger*`, `--success*`
- Shape: `--radius-panel` 12px, `--radius-card` 10px, `--radius-control` 8px
- Typography: `--font-sans`, `--font-mono`

Always reference tokens via `var(--token)` (e.g. `text-[var(--text-muted)]`, `bg-[var(--panel)]`) instead of hardcoded hex values.

## Shared Primitives (`app/components/ui-shell.tsx`)
- `AppPage` / `.app-page-container` — fixed-viewport shell with internal scrolling.
- `PageHeader` — compact workspace header (eyebrow / title / description / actions).
- `SurfaceCard` — bordered panel with optional header and actions.
- `MetricCard` / `CompactStatCard` — KPI tiles with semantic tones.
- `EmptyState`, `InfoPill`, `QuickLinkCard`.

Utility classes: `.ve-panel`, `.ve-subpanel`, `.ve-list-card`, `.ve-input`, `.ve-select`, `.ve-button-primary`, `.ve-button-secondary`, `.ve-tab-button`, `.ve-choice`, `.ve-kv-label`, `.ve-kv-value`, `.ve-progress`, `.ve-grid-fixed`, `.ve-scroll-col`.

## Responsive Rules
- **Desktop (≥1024px)**: top navigation; two-column workspaces use `.ve-grid-fixed` + `.ve-scroll-col` for independent column scrolling.
- **Tablet / Mobile (<1024px)**: fixed bottom navigation (`Navbar`) with a "更多" sheet; `main` reserves bottom safe-area padding; two-column workspaces stack and scroll naturally.
- **Tables**: desktop AntD `Table`; mobile card lists (`md:hidden`). Always keep both paths in sync when adding columns/actions.
- **Charts**: responsive height via Tailwind (`h-[min(440px,54vh)] sm:h-[min(580px,58vh)]`); depth sidebar becomes a left `Drawer` on mobile.
- **Touch targets**: primary controls ≥ 34–36px; horizontal toolbars scroll rather than overflow.

## Boundary Rules
- Use AntD for: table, pagination, form controls, modal/drawer, feedback, segmented controls.
- Use Tailwind/CSS tokens for: layout, grid/flex, spacing, panels, custom buttons and typography.
- Avoid hardcoded colors (`bg-white`, `#hex`) in pages/components; use CSS variables so light/dark stay in sync.

## Data Table Rules
- Always set stable `rowKey`.
- Set explicit width for key columns.
- Right align numeric columns.
- Use `ellipsis` for long text.
- Use `scroll={{ x: ... }}` for dense tables.
- Provide a mobile card view for tables with actions.

## Strategy Config Readability Rules
- Layer 1: business summary (human-readable).
- Layer 2: technical details (DSL + SQL preview).
- Layer 3: raw JSON payload.
- Large lists default to preview + count.

## Theming Notes
- Import `antd/dist/reset.css` once in root layout.
- `ThemeToggle` writes `localStorage.vewealth_theme` and dispatches `vewealth-theme-change`; `AntdThemeProvider` and `useTheme` (charts) listen for it.
- When adding a new AntD component with custom surfaces, prefer setting component tokens in `AntdThemeProvider` first; only add `globals.css` overrides when a component needs structural (radius/border) adjustments.

## Product Interaction Patterns
- **Workflow-first pages**: screener (`配置 → 扫描 → 筛选 → 批量加监控`) and backtest (`回测记录 / 新建回测 / 结果详情 / 策略管理`) use explicit top-level tabs/steps; destructive or long-running actions show progress and cancel/retry.
- **Persist & resume**: screener auto-restores the latest scan and exposes scan history; backtest tabs/selected run sync to URL (`?tab=…&run=…`); filters/presets persist locally.
- **Context before commit**: backtest create view pairs the form with a sticky summary (strategy, universe count, date range, freshness, cost, validation issues); screener shows estimated universe count/duration and validation hints beside the primary action.
- **Live context in lists**: alert rules display live price and distance-to-trigger; screener results support search, score filter, bulk add-to-watchlist, CSV export and per-row added state; backtest detail keeps headline metrics visible across sub-tabs.
- **Low-friction creation**: alert modal supports stock search/watchlist quick picks, condition cards, threshold presets/slider, live rule preview, and edit (not only toggle/delete). Watchlist rows link to `/alerts?stock=<code>` to prefill creation.
- **Progressive disclosure**: backtest run diagnostics and cost config are collapsed by default; secondary tooling stays out of the primary workflow.
