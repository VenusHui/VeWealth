'use client'

import { Button, Tag } from 'antd'
import { formatRelativeTime } from '../../lib/format'
import { BOARD_LABELS } from '../../backtest/components/types'
import { scanStatusColor, scanStatusLabel, type ScanListItem } from '../types'

/**
 * 最近扫描历史：让选股结果可回溯。
 * 点击任意记录即可载入其结果；进行中的扫描可继续跟踪进度。
 */
export function ScanHistoryPanel({
  scans,
  loading,
  error,
  activeScanId,
  onSelect,
  onRefresh,
}: {
  scans: ScanListItem[]
  loading: boolean
  error?: string | null
  activeScanId?: string
  onSelect: (scanId: string) => void
  onRefresh: () => void
}) {
  return (
    <section className="ve-panel space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="ve-kv-label">History</div>
          <h2 className="text-sm font-semibold text-[var(--text-strong)]">最近扫描</h2>
        </div>
        <Button size="small" loading={loading} onClick={onRefresh}>
          刷新
        </Button>
      </div>

      {error ? (
        <p className="rounded-[var(--radius-control)] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-2 text-[11px] text-[var(--warn-text)]">
          {error}
        </p>
      ) : null}

      {loading && scans.length === 0 ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="ve-skeleton h-12" />
          ))}
        </div>
      ) : scans.length === 0 ? (
        <p className="rounded-[var(--radius-control)] border border-dashed border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-4 text-center text-xs text-[var(--text-dim)]">
          暂无扫描记录。完成一次选股后，可在这里快速回看结果。
        </p>
      ) : (
        <div className="space-y-1.5">
          {scans.map((item) => {
            const active = item.scan_id === activeScanId
            const boards = (item.boards || []).map((b) => BOARD_LABELS[b as keyof typeof BOARD_LABELS] || b)
            return (
              <button
                key={item.scan_id}
                type="button"
                onClick={() => onSelect(item.scan_id)}
                className={`w-full rounded-[var(--radius-control)] border px-2.5 py-2 text-left transition-colors ${
                  active
                    ? 'border-[var(--brand-line)] bg-[var(--brand-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--panel)] hover:border-[var(--border)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-[var(--text-strong)]">
                    {item.strategy_name || item.strategy_id}
                  </span>
                  <Tag color={scanStatusColor(item.status)}>{scanStatusLabel(item.status)}</Tag>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-dim)]">
                  <span title={item.created_at ? new Date(item.created_at).toLocaleString() : undefined}>
                    {formatRelativeTime(item.created_at)}
                  </span>
                  <span className="font-mono tabular-nums">
                    命中 {item.total_hits} / {item.total_scanned}
                  </span>
                </div>
                {boards.length > 0 ? (
                  <div className="mt-1 truncate text-[10px] text-[var(--text-dim)]">
                    {boards.join(' / ')}
                    {item.exclude_st ? ' · 排除 ST' : ''}
                  </div>
                ) : null}
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
