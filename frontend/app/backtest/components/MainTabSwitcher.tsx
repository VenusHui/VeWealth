import type { KeyboardEvent } from 'react'
import type { MainTab } from './types'

const mainTabs: { key: MainTab; label: string; hint: string }[] = [
  { key: 'records', label: '回测记录', hint: '任务与历史结果' },
  { key: 'create', label: '新建回测', hint: '配置与提交' },
  { key: 'detail', label: '结果详情', hint: '成交与快照' },
  { key: 'strategies', label: '策略管理', hint: '代码与状态' },
]

export function MainTabSwitcher({
  activeTab,
  onChange,
}: {
  activeTab: MainTab
  onChange: (tab: MainTab) => void
}) {
  return (
    <div className="ve-panel grid grid-cols-2 gap-1 p-1.5 sm:grid-cols-4" role="tablist" aria-label="回测视图">
      {mainTabs.map((tab, index) => {
        const active = activeTab === tab.key
        const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
          let nextIndex = index
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            nextIndex = (index + 1) % mainTabs.length
          } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            nextIndex = (index - 1 + mainTabs.length) % mainTabs.length
          } else if (event.key === 'Home') {
            nextIndex = 0
          } else if (event.key === 'End') {
            nextIndex = mainTabs.length - 1
          } else {
            return
          }
          event.preventDefault()
          const next = mainTabs[nextIndex]
          onChange(next.key)
          requestAnimationFrame(() => document.getElementById(`backtest-tab-${next.key}`)?.focus())
        }
        return (
          <button
            key={tab.key}
            id={`backtest-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? `backtest-panel-${tab.key}` : undefined}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={handleKeyDown}
            className={`flex flex-col items-start gap-0.5 rounded-[var(--radius-control)] px-3 py-2 text-left transition-colors ${
              active
                ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)] shadow-[inset_0_0_0_1px_var(--brand-line)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-strong)]'
            }`}
          >
            <span className="text-[13px] font-semibold">{tab.label}</span>
            <span className="text-[10px] uppercase tracking-[0.12em] opacity-70">{tab.hint}</span>
          </button>
        )
      })}
    </div>
  )
}
