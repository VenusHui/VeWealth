'use client'

import { useState } from 'react'
import { Alert, Button, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { BacktestObservability, JobItem, RunItem } from './types'
import { formatDrawdownPct, formatPct, marketClassByDrawdown, marketClassByValue } from '../../lib/marketColors'
import { StatusTag } from './statusLabels'
import { isActiveStage, stageLabel } from '../status'
import { clampPct } from '../calc'
import { ObservabilityPanel } from './ObservabilityPanel'

const ACTIVE_STATUSES = ['pending', 'running']

function getRecordColumns(onViewDetail: (runId: number) => void): ColumnsType<RunItem> {
  return [
    { title: 'ID', dataIndex: 'id', key: 'id', width: 70, render: (v) => `#${v}` },
    { title: '名称', dataIndex: 'name', key: 'name', width: 170, ellipsis: true },
    { title: '策略', dataIndex: 'strategy_id', key: 'strategy_id', width: 150, ellipsis: true },
    {
      title: '区间',
      key: 'range',
      width: 200,
      render: (_, r) => `${r.start_date} ~ ${r.end_date}`,
    },
    {
      title: '总收益',
      dataIndex: ['summary', 'total_return'],
      key: 'total_return',
      width: 95,
      align: 'right',
      render: (v) => <span className={marketClassByValue(v)}>{formatPct(v)}</span>,
    },
    {
      title: '年化收益',
      dataIndex: ['summary', 'annual_return'],
      key: 'annual_return',
      width: 95,
      align: 'right',
      render: (v) => <span className={marketClassByValue(v)}>{formatPct(v)}</span>,
    },
    {
      title: '最大回撤',
      dataIndex: ['summary', 'max_drawdown'],
      key: 'max_drawdown',
      width: 95,
      align: 'right',
      render: (v) => <span className={marketClassByDrawdown(v)}>{formatDrawdownPct(v)}</span>,
    },
    {
      title: '夏普',
      dataIndex: ['summary', 'sharpe'],
      key: 'sharpe',
      width: 80,
      align: 'right',
      render: (v) => {
        const num = Number(v)
        return Number.isFinite(num) ? num.toFixed(2) : '-'
      },
    },
    { title: '状态', dataIndex: 'status', key: 'status', width: 85, render: (v) => <StatusTag status={v} /> },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 160,
      render: (v) => new Date(v).toLocaleString(),
    },
    {
      title: '操作',
      key: 'action',
      width: 100,
      fixed: 'right',
      render: (_, r) => (
        <Button
          type="link"
          size="small"
          onClick={(event) => {
            event.stopPropagation()
            onViewDetail(r.id)
          }}
        >
          查看详情
        </Button>
      ),
    },
  ]
}

function formatEta(etaSeconds?: number | null): string {
  if (etaSeconds == null || !Number.isFinite(etaSeconds)) return '—'
  if (etaSeconds < 60) return `约 ${Math.round(etaSeconds)} 秒`
  if (etaSeconds < 3600) return `约 ${Math.round(etaSeconds / 60)} 分钟`
  return `约 ${(etaSeconds / 3600).toFixed(1)} 小时`
}

function JobTaskCard({
  job,
  onCancelJob,
  onRetryJob,
}: {
  job: JobItem
  onCancelJob: (jobId: string) => void
  onRetryJob: (jobId: string) => void
}) {
  const pct = clampPct(job.progress_pct)
  const active = ACTIVE_STATUSES.includes(job.status) || isActiveStage(job.stage)
  const retryable = job.status === 'failed' || job.status === 'cancelled'
  const processed = job.processed_symbols ?? 0
  const total = job.total_symbols ?? 0

  return (
    <div className="ve-list-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium text-[var(--text-strong)]">
              {job.name || job.job_id.slice(0, 8)}
            </span>
            <StatusTag status={job.status} />
            <Tag color="default" className="text-xs">
              {stageLabel(job.stage)}
            </Tag>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-dim)]">
            {total > 0 ? (
              <span className="tabular-nums">{processed.toLocaleString()} / {total.toLocaleString()} 只</span>
            ) : null}
            <span className="tabular-nums">ETA {formatEta(job.eta_seconds)}</span>
            {job.created_at ? <span>{new Date(job.created_at).toLocaleString()}</span> : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {active ? (
            <Button size="small" onClick={() => onCancelJob(job.job_id)}>
              取消
            </Button>
          ) : null}
          {retryable ? (
            <Button size="small" type="primary" onClick={() => onRetryJob(job.job_id)}>
              重试
            </Button>
          ) : null}
        </div>
      </div>

      {(active || pct > 0) && (
        <div className="mt-3 flex items-center gap-2">
          <div className="ve-progress flex-1">
            <span style={{ width: `${pct}%` }} />
          </div>
          <span className="w-10 text-right font-mono text-[11px] tabular-nums text-[var(--text-dim)]">{Math.round(pct)}%</span>
        </div>
      )}

      {job.error ? (
        <div className="mt-2 rounded-[var(--radius-control)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs leading-5 text-[var(--danger)]">
          {job.error}
        </div>
      ) : null}
    </div>
  )
}

export function BacktestRecordsPanel({
  runs,
  runsLoading,
  jobs,
  onCancelJob,
  onRetryJob,
  onRefresh,
  onViewDetail,
  onCreate,
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pollingActive = false,
  jobsError,
  observability,
  observabilityLoading,
  observabilityError,
  onRefreshObservability,
}: {
  runs: RunItem[]
  runsLoading: boolean
  jobs: JobItem[]
  onCancelJob: (jobId: string) => void
  onRetryJob: (jobId: string) => void
  onRefresh: () => void
  onViewDetail: (runId: number) => void
  onCreate?: () => void
  total: number
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  pollingActive?: boolean
  jobsError?: string | null
  observability: BacktestObservability | null
  observabilityLoading: boolean
  observabilityError: string | null
  onRefreshObservability: () => void
}) {
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  // 任务卡只展示「仍在跑 / 失败 / 取消」的可操作任务；已完成任务走下方回测记录表。
  const actionableJobs = jobs.filter((j) => ACTIVE_STATUSES.includes(j.status) || j.status === 'failed' || j.status === 'cancelled')
  const isEmpty = runs.length === 0

  return (
    <div className="space-y-3">
      {jobsError ? (
        <Alert
          type="warning"
          showIcon
          message="任务数据拉取失败"
          description={jobsError}
          action={<Button size="small" onClick={onRefresh}>重试</Button>}
        />
      ) : null}

      {actionableJobs.length > 0 ? (
        <section className="ve-panel">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">运行中 / 待处理任务</h2>
              {pollingActive ? <span className="ve-live-dot" title="自动刷新中" aria-hidden="true" /> : null}
            </div>
            <Button size="small" onClick={onRefresh}>刷新</Button>
          </div>
          <div className="space-y-2.5">
            {actionableJobs.map((j) => (
              <JobTaskCard key={j.job_id} job={j} onCancelJob={onCancelJob} onRetryJob={onRetryJob} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="ve-panel">
        <div className="mb-3.5 flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[var(--text-strong)]">回测记录</h2>
            <p className="text-xs text-[var(--text-muted)]">
              共 {total.toLocaleString()} 条记录，点击任意行查看资金曲线、成交明细与持仓快照。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="small" onClick={onRefresh} loading={runsLoading}>
              刷新
            </Button>
            <Button size="small" onClick={() => setShowDiagnostics((v) => !v)}>
              {showDiagnostics ? '收起运行诊断' : '运行诊断'}
            </Button>
            {onCreate ? (
              <Button size="small" type="primary" onClick={onCreate}>
                新建回测
              </Button>
            ) : null}
          </div>
        </div>

        {/* Desktop: completed runs table */}
        <div className="hidden md:block">
          <Table<RunItem>
            rowKey="id"
            size="small"
            loading={runsLoading}
            columns={getRecordColumns(onViewDetail)}
            dataSource={runs}
            scroll={{ x: 1320, y: 480 }}
            onRow={(record) => ({
              onClick: () => onViewDetail(record.id),
              style: { cursor: 'pointer' },
            })}
            locale={{ emptyText: isEmpty ? '暂无回测记录，点击「新建回测」提交第一个任务' : '暂无已完成记录' }}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50],
              onChange: (nextPage, nextPageSize) => {
                if (nextPageSize !== pageSize) onPageSizeChange(nextPageSize)
                onPageChange(nextPage)
              },
              showTotal: (count) => `共 ${count} 条`,
            }}
          />
        </div>

        {/* Mobile: completed runs cards */}
        <div className="space-y-2.5 md:hidden">
          {runs.map((r) => (
            <div key={r.id} className="ve-list-card">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[var(--text-strong)]">{r.name}</div>
                  <div className="truncate font-mono text-[11px] text-[var(--text-dim)]">{r.strategy_id}</div>
                </div>
                <StatusTag status={r.status} />
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
                <div>
                  <div className="ve-kv-label">总收益 / 年化</div>
                  <div className="ve-kv-value">
                    <span className={marketClassByValue(r.summary?.total_return)}>{formatPct(r.summary?.total_return)}</span>
                    <span className="text-[var(--text-dim)]"> / </span>
                    <span className={marketClassByValue(r.summary?.annual_return)}>{formatPct(r.summary?.annual_return)}</span>
                  </div>
                </div>
                <div>
                  <div className="ve-kv-label">最大回撤 / 夏普</div>
                  <div className="ve-kv-value">
                    <span className={marketClassByDrawdown(r.summary?.max_drawdown)}>{formatDrawdownPct(r.summary?.max_drawdown)}</span>
                    <span className="text-[var(--text-dim)]"> / </span>
                    <span>{Number.isFinite(Number(r.summary?.sharpe)) ? Number(r.summary?.sharpe).toFixed(2) : '-'}</span>
                  </div>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[var(--text-dim)]">
                <span>{r.start_date} ~ {r.end_date}</span>
                <span>{new Date(r.created_at).toLocaleDateString()}</span>
              </div>
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => onViewDetail(r.id)}
                  className="ve-button-secondary w-full py-1.5 text-xs"
                >
                  查看详情 →
                </button>
              </div>
            </div>
          ))}
          {isEmpty ? (
            <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-8 text-center text-sm text-[var(--text-dim)]">
              暂无回测记录，点击「新建回测」提交第一个任务
            </div>
          ) : null}
          {total > pageSize ? (
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button size="small" disabled={page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))}>
                上一页
              </Button>
              <span className="text-[11px] text-[var(--text-dim)]">
                第 {page} / {Math.max(1, Math.ceil(total / pageSize))} 页
              </span>
              <Button size="small" disabled={page >= Math.ceil(total / pageSize)} onClick={() => onPageChange(page + 1)}>
                下一页
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      {showDiagnostics ? (
        <ObservabilityPanel
          observability={observability}
          loading={observabilityLoading}
          error={observabilityError}
          onRefresh={onRefreshObservability}
        />
      ) : null}
    </div>
  )
}
