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
      {mainTabs.map((tab) => {
        const active = activeTab === tab.key
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.key)}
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
