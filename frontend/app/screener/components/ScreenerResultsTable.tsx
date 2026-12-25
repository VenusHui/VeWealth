'use client'

import { useMemo, useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { Alert, Button, Input, message, Popconfirm, Segmented, Spin, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { apiPost, getApiErrorMessage } from '../../lib/apiClient'
import { marketClassByValue } from '../../lib/marketColors'
import { EmptyState, SurfaceCard } from '../../components/ui-shell'
import type { BoardKey } from '../../backtest/components/types'
import { BOARD_LABELS } from '../../backtest/components/types'
import type { ScreenerProgress, ScreenerResult, ScreenerScanStatus } from '../types'

export type { ScreenerProgress, ScreenerResult, ScreenerScanStatus } from '../types'

const SIGNAL_DESCRIPTIONS: Record<string, string> = {
  gmm_volume_v1: '策略评分 = 1 − 当前价在 GMM 分布中的密度百分位（0~1，越低越值得买入）。',
  ma_cross_v1: '策略评分 = 金叉日 (ma_short − ma_long) / ma_long 归一化到 0~1（乖离越大越强）。',
  volume_shrink_drop_v1: '策略评分恒为 1.0（连续缩量下跌命中即入选，无强度差异，同分由流动性/代码排序）。',
}

type ScoreFilter = 'all' | '0.5' | '0.8'

function csvEscape(value: unknown): string {
  const text = value == null ? '' : String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function buildCsv(rows: ScreenerResult[], asOfDate?: string | null): string {
  const header = ['代码', '名称', '最新价', '涨跌幅(%)', '策略评分', '信号原因', '数据日期']
  const lines = rows.map((r) =>
    [
      r.symbol,
      r.stock_name || '',
      r.current_price ?? '',
      r.change_pct != null ? r.change_pct.toFixed(2) : '',
      (r.strategy_score ?? 0).toFixed(3),
      r.reason || '',
      asOfDate || '',
    ]
      .map(csvEscape)
      .join(','),
  )
  return [header.join(','), ...lines].join('\n')
}

function scoreTone(score: number): string {
  if (score >= 0.6) return 'var(--up)'
  if (score >= 0.3) return 'var(--warn-text)'
  return 'var(--brand)'
}

export function ScreenerResultsTable({
  results,
  status,
  progress,
  strategyId,
  strategyName,
  boards,
  asOfDate,
  fromHistory = false,
  configDirty = false,
  cancelling = false,
  errorMessage,
  onCancel,
  onRetry,
  onRescan,
}: {
  results: ScreenerResult[]
  status: ScreenerScanStatus
  progress: ScreenerProgress
  strategyId: string
  strategyName?: string
  boards?: BoardKey[]
  asOfDate?: string | null
  fromHistory?: boolean
  configDirty?: boolean
  cancelling?: boolean
  errorMessage?: string | null
  onCancel?: () => void
  onRetry?: () => void
  onRescan?: () => void
}) {
  const [addingCodes, setAddingCodes] = useState<Set<string>>(new Set())
  const [addedCodes, setAddedCodes] = useState<Set<string>>(new Set())
  const [bulkAdding, setBulkAdding] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [minScore, setMinScore] = useState<ScoreFilter>('all')

  // 切换策略时清空搜索与评分筛选，但保留已加自选标记（避免重复添加）
  useEffect(() => {
    setKeyword('')
    setMinScore('all')
  }, [strategyId])

  const filteredResults = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    const min = minScore === 'all' ? 0 : Number(minScore)
    return results.filter((item) => {
      if ((item.strategy_score ?? 0) < min) return false
      if (!kw) return true
      return (
        item.symbol.toLowerCase().includes(kw) ||
        (item.stock_name || '').toLowerCase().includes(kw) ||
        (item.reason || '').toLowerCase().includes(kw)
      )
    })
  }, [results, keyword, minScore])

  const addToWatchlist = useCallback(async (code: string, name?: string | null): Promise<'added' | 'exists' | 'failed'> => {
    try {
      await apiPost('/watchlist', {
        stock_code: code,
        stock_name: name || null,
        alert_enabled: true,
        alert_threshold: 0.7,
      })
      setAddedCodes((prev) => new Set(prev).add(code))
      return 'added'
    } catch (err) {
      const detail = getApiErrorMessage(err, '添加失败')
      if (detail.includes('已在监控列表中')) {
        setAddedCodes((prev) => new Set(prev).add(code))
        return 'exists'
      }
      message.error(`${code}：${detail}`)
      return 'failed'
    }
  }, [])

  const handleAddOne = useCallback(
    async (code: string, name?: string | null) => {
      if (addingCodes.has(code) || addedCodes.has(code)) return
      setAddingCodes((prev) => new Set(prev).add(code))
      try {
        const result = await addToWatchlist(code, name)
        if (result === 'added') message.success(`${name || code} 已加入监控列表`)
        else if (result === 'exists') message.info(`${name || code} 已在监控列表中`)
      } finally {
        setAddingCodes((prev) => {
          const next = new Set(prev)
          next.delete(code)
          return next
        })
      }
    },
    [addingCodes, addedCodes, addToWatchlist],
  )

  const handleBulkAdd = useCallback(async () => {
    const pending = filteredResults.filter((r) => !addedCodes.has(r.symbol))
    if (pending.length === 0) {
      message.info('当前结果均已加入监控列表')
      return
    }
    setBulkAdding(true)
    let added = 0
    let exists = 0
    let failed = 0
    try {
      for (const item of pending) {
        const res = await addToWatchlist(item.symbol, item.stock_name)
        if (res === 'added') added += 1
        else if (res === 'exists') exists += 1
        else failed += 1
      }
      const parts = [`新增 ${added} 只`]
      if (exists > 0) parts.push(`已存在 ${exists} 只`)
      if (failed > 0) parts.push(`失败 ${failed} 只`)
      const summary = `批量加入监控：${parts.join('，')}`
      if (failed === 0) message.success(summary)
      else if (added > 0) message.warning(summary)
      else message.error(summary)
    } finally {
      setBulkAdding(false)
    }
  }, [filteredResults, addedCodes, addToWatchlist])

  const handleExport = useCallback(() => {
    if (filteredResults.length === 0) return
    const csv = buildCsv(filteredResults, asOfDate)
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `screener_${strategyId || 'result'}_${asOfDate || 'latest'}.csv`)
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    message.success(`已导出 ${filteredResults.length} 条结果`)
  }, [filteredResults, asOfDate, strategyId])

  const columns: ColumnsType<ScreenerResult> = useMemo(
    () => [
      {
        title: '标的',
        key: 'symbol',
        width: 150,
        render: (_, row) => (
          <Link href={`/depth?code=${row.symbol}`} className="group block min-w-0">
            <div className="truncate text-sm font-medium text-[var(--text-strong)] group-hover:text-[var(--brand-strong)]">
              {row.stock_name || row.symbol}
            </div>
            <div className="font-mono text-[10px] text-[var(--text-dim)]">{row.symbol}</div>
          </Link>
        ),
      },
      {
        title: '最新价',
        dataIndex: 'current_price',
        key: 'current_price',
        width: 95,
        align: 'right',
        render: (v) => (v != null ? `¥${Number(v).toFixed(2)}` : '-'),
      },
      {
        title: '涨跌幅',
        dataIndex: 'change_pct',
        key: 'change_pct',
        width: 90,
        align: 'right',
        sorter: (a, b) => (a.change_pct ?? 0) - (b.change_pct ?? 0),
        render: (v) =>
          v != null ? (
            <span className={marketClassByValue(v)}>
              {v > 0 ? '+' : ''}
              {Number(v).toFixed(2)}%
            </span>
          ) : (
            '-'
          ),
      },
      {
        title: (
          <Tooltip title={SIGNAL_DESCRIPTIONS[strategyId] || '策略评分越高，触发条件越显著。'}>
            <span className="cursor-help border-b border-dotted border-[var(--text-dim)]">策略评分</span>
          </Tooltip>
        ),
        dataIndex: 'strategy_score',
        key: 'strategy_score',
        width: 130,
        align: 'right',
        sorter: (a, b) => (a.strategy_score ?? 0) - (b.strategy_score ?? 0),
        defaultSortOrder: 'descend',
        render: (_, row) => {
          const score = Math.min(1, Math.max(0, row.strategy_score ?? 0))
          const pct = Math.round(score * 100)
          return (
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-subtle)]">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: scoreTone(score) }} />
              </div>
              <span className="w-8 text-right text-xs tabular-nums">{score.toFixed(2)}</span>
            </div>
          )
        },
      },
      {
        title: '信号原因',
        dataIndex: 'reason',
        key: 'reason',
        width: 220,
        ellipsis: true,
        render: (v) => <span className="text-xs text-[var(--text-muted)]">{v || '-'}</span>,
      },
      {
        title: '操作',
        key: 'action',
        width: 170,
        render: (_, row) => {
          const added = addedCodes.has(row.symbol)
          return (
            <div className="flex items-center gap-1.5">
              <Button
                type={added ? 'default' : 'primary'}
                size="small"
                disabled={added}
                loading={addingCodes.has(row.symbol)}
                onClick={() => void handleAddOne(row.symbol, row.stock_name)}
              >
                {added ? '已监控' : '加监控'}
              </Button>
              <Link href={`/depth?code=${row.symbol}`} className="ve-tab-button px-2 py-1 text-xs">
                图表
              </Link>
            </div>
          )
        },
      },
    ],
    [addingCodes, addedCodes, handleAddOne, strategyId],
  )

  const isRunning = status === 'scanning'
  const isDone = status === 'completed'
  const isFailed = status === 'failed'
  const isCancelled = status === 'cancelled'
  const hasResult = results.length > 0

  const title = isRunning
    ? '扫描进行中'
    : isFailed
      ? '扫描失败'
      : isCancelled
        ? '扫描已取消'
        : '选股结果'

  const description = isRunning
    ? progress.total > 0
      ? `已取数 ${progress.fetched.toLocaleString()} / ${progress.total.toLocaleString()} 只，命中 ${progress.signal_hits} 个信号`
      : '正在准备股票池并启动扫描…'
    : isDone
      ? hasResult
        ? `共命中 ${results.length} 个信号 · 扫描 ${progress.total.toLocaleString()} 只${progress.stale_data_count > 0 ? ` · 数据陈旧 ${progress.stale_data_count} 只` : ''}`
        : `扫描 ${progress.total.toLocaleString()} 只标的，当前条件下未触发买入信号`
      : isFailed
        ? '本次扫描未完成，请查看错误信息后重试'
        : isCancelled
          ? '扫描已取消，可调整配置后重新开始'
          : undefined

  return (
    <SurfaceCard
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>{title}</span>
          {strategyId ? <span className="ve-info-pill">{strategyName || strategyId}</span> : null}
          {asOfDate ? <span className="ve-info-pill">as-of {asOfDate}</span> : null}
          {boards && boards.length > 0 ? (
            <span className="ve-info-pill">{boards.map((b) => BOARD_LABELS[b] || b).join(' / ')}</span>
          ) : null}
          {fromHistory ? <Tag>历史结果</Tag> : null}
        </span>
      }
      description={description}
    >
      {configDirty && (hasResult || isDone) && !isRunning ? (
        <div className="ve-notice">
          <span>当前配置已修改，下方结果基于上次扫描配置生成。</span>
          {onRescan ? (
            <button type="button" className="ve-button-secondary px-2.5 py-1 text-xs" onClick={onRescan}>
              按当前配置重新扫描
            </button>
          ) : null}
        </div>
      ) : null}

      {isRunning ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="ve-live-dot" aria-hidden="true" />
              {progress.total > 0 ? '正在逐只取数与评估' : '准备中…'}
              {progress.as_of_date ? (
                <span className="font-mono text-[10px] text-[var(--text-dim)]">as-of {progress.as_of_date}</span>
              ) : null}
            </span>
            <div className="flex items-center gap-2">
              {progress.total > 0 ? (
                <span className="font-mono text-xs tabular-nums text-[var(--text-strong)]">
                  {Math.min(100, Math.round((progress.fetched / progress.total) * 100))}%
                </span>
              ) : (
                <Spin size="small" />
              )}
              {onCancel ? (
                <Button size="small" danger loading={cancelling} onClick={onCancel}>
                  取消扫描
                </Button>
              ) : null}
            </div>
          </div>
          {progress.total > 0 ? (
            <>
              <div className="ve-progress">
                <span style={{ width: `${Math.min(100, Math.round((progress.fetched / progress.total) * 100))}%` }} />
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1 text-center text-[11px] text-[var(--text-dim)] sm:grid-cols-4">
                <span>已取数 <span className="tabular-nums text-[var(--text-strong)]">{progress.fetched.toLocaleString()}</span></span>
                <span>已评估 <span className="tabular-nums text-[var(--text-strong)]">{progress.evaluated.toLocaleString()}</span></span>
                <span>命中 <span className="tabular-nums font-semibold text-[var(--brand-strong)]">{progress.signal_hits}</span></span>
                <span>数据陈旧 <span className="tabular-nums text-[var(--text-strong)]">{progress.stale_data_count}</span></span>
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--text-dim)]">扫描启动后将实时展示进度与已命中标的。</p>
          )}
        </div>
      ) : null}

      {isFailed ? (
        <Alert
          type="error"
          showIcon
          message="扫描失败"
          description={errorMessage || '未能完成本次扫描，请重试或调整参数。'}
          action={
            onRetry ? (
              <Button size="small" onClick={onRetry}>
                重试
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {isCancelled ? (
        <Alert
          type="info"
          showIcon
          message="扫描已取消"
          description="可以调整策略参数或股票池后重新开始扫描。"
          action={
            onRescan ? (
              <Button size="small" onClick={onRescan}>
                重新扫描
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {hasResult ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input.Search
              size="small"
              allowClear
              placeholder="搜索代码 / 名称 / 信号原因"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              style={{ width: 220, maxWidth: '100%' }}
            />
            <Segmented
              size="small"
              value={minScore}
              onChange={(value) => setMinScore(value as ScoreFilter)}
              options={[
                { label: '全部评分', value: 'all' },
                { label: '≥ 0.5', value: '0.5' },
                { label: '≥ 0.8', value: '0.8' },
              ]}
            />
            <span className="text-[11px] text-[var(--text-dim)]">
              {filteredResults.length === results.length
                ? `共 ${results.length} 只`
                : `筛选 ${filteredResults.length} / ${results.length} 只`}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Popconfirm
                title={`将当前筛选出的 ${filteredResults.filter((r) => !addedCodes.has(r.symbol)).length} 只标的加入监控列表？`}
                onConfirm={() => void handleBulkAdd()}
                disabled={filteredResults.length === 0}
              >
                <Button size="small" loading={bulkAdding} disabled={filteredResults.length === 0}>
                  批量加监控
                </Button>
              </Popconfirm>
              <Button size="small" onClick={handleExport} disabled={filteredResults.length === 0}>
                导出 CSV
              </Button>
            </div>
          </div>

          {filteredResults.length > 0 ? (
            <>
              <div className="hidden md:block">
                <Table<ScreenerResult>
                  rowKey="symbol"
                  size="small"
                  columns={columns}
                  dataSource={filteredResults}
                  pagination={{
                    pageSize: 50,
                    showSizeChanger: true,
                    pageSizeOptions: [20, 50, 100],
                    showTotal: (total) => `共 ${total} 条`,
                  }}
                  scroll={{ x: 860 }}
                />
              </div>

              <div className="space-y-2.5 md:hidden">
                {filteredResults.map((item) => {
                  const added = addedCodes.has(item.symbol)
                  const score = Math.min(1, Math.max(0, item.strategy_score ?? 0))
                  return (
                    <div key={item.symbol} className="ve-list-card">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <Link href={`/depth?code=${item.symbol}`} className="truncate text-sm font-semibold text-[var(--text-strong)]">
                            {item.stock_name || item.symbol}
                          </Link>
                          <div className="font-mono text-[11px] text-[var(--text-dim)]">{item.symbol}</div>
                        </div>
                        <div className="shrink-0 text-right">
                          {item.current_price != null ? (
                            <>
                              <div className="text-sm font-semibold tabular-nums text-[var(--text-strong)]">¥{item.current_price.toFixed(2)}</div>
                              {item.change_pct != null ? (
                                <div className={`text-xs tabular-nums ${marketClassByValue(item.change_pct)}`}>
                                  {item.change_pct > 0 ? '+' : ''}{item.change_pct.toFixed(2)}%
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <Tag>无行情</Tag>
                          )}
                        </div>
                      </div>
                      <div className="mt-2.5 flex items-center gap-2">
                        <div className="ve-kv-label shrink-0">评分</div>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-subtle)]">
                          <div className="h-full rounded-full" style={{ width: `${Math.round(score * 100)}%`, backgroundColor: scoreTone(score) }} />
                        </div>
                        <span className="text-xs font-semibold tabular-nums text-[var(--text-strong)]">{score.toFixed(2)}</span>
                      </div>
                      {item.reason ? <p className="mt-2 text-[11px] leading-5 text-[var(--text-muted)]">{item.reason}</p> : null}
                      <div className="mt-3 flex items-center gap-2">
                        <Button
                          type={added ? 'default' : 'primary'}
                          size="small"
                          disabled={added}
                          loading={addingCodes.has(item.symbol)}
                          onClick={() => void handleAddOne(item.symbol, item.stock_name)}
                        >
                          {added ? '已监控' : '加监控'}
                        </Button>
                        <Link href={`/depth?code=${item.symbol}`} className="ve-tab-button px-2 py-1 text-xs">
                          查看图表
                        </Link>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          ) : (
            <EmptyState
              title="没有符合筛选条件的结果"
              description="尝试清空搜索词或放宽评分筛选。"
              action={
                <button
                  type="button"
                  className="ve-button-secondary"
                  onClick={() => {
                    setKeyword('')
                    setMinScore('all')
                  }}
                >
                  清除筛选
                </button>
              }
            />
          )}
        </>
      ) : isRunning ? (
        <p className="py-6 text-center text-xs text-[var(--text-dim)]">命中信号会实时出现在这里。</p>
      ) : isFailed || isCancelled ? null : isDone ? (
        <EmptyState
          title="扫描完成，未命中信号"
          description={`已扫描 ${progress.total.toLocaleString()} 只股票，当前市场条件下未触发买入信号。可尝试调整策略参数、放宽阈值或扩大股票池后重新扫描。`}
          action={
            onRescan ? (
              <button type="button" className="ve-button-primary" onClick={onRescan}>
                重新扫描
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="ve-empty-state">
          <div className="w-full max-w-2xl space-y-2 text-left">
            <div className="text-center">
              <h3 className="text-sm font-semibold text-[var(--text-strong)]">三步完成选股</h3>
              <p className="mt-1 text-xs text-[var(--text-muted)]">在左侧配置策略与股票池后开始扫描，结果会实时展示并支持批量加入监控。</p>
            </div>
            <div className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-3">
              {[
                { index: '01', title: '选择策略与方案', desc: '可复用本地保存的筛选方案，或调整信号参数。' },
                { index: '02', title: '确认股票池', desc: '按板块与 ST 过滤，预估扫描数量与耗时。' },
                { index: '03', title: '扫描并筛选', desc: '按评分排序、二次筛选，批量加入监控或打开图表。' },
              ].map((step) => (
                <div key={step.index} className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--panel)] p-2.5">
                  <div className="font-mono text-[10px] font-semibold text-[var(--brand-strong)]">{step.index}</div>
                  <div className="mt-0.5 text-xs font-medium text-[var(--text-strong)]">{step.title}</div>
                  <div className="mt-0.5 text-[11px] leading-5 text-[var(--text-dim)]">{step.desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </SurfaceCard>
  )
}
