'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Alert,
  Button,
  Input,
  Popconfirm,
  Segmented,
  Spin,
  Switch,
  Table,
  Tag,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { isAuthenticated } from '../lib/auth'
import { apiGet, getApiErrorMessage } from '../lib/apiClient'
import { marketClassByValue } from '../lib/marketColors'
import { formatRelativeTime } from '../lib/format'
import { useQuotes } from '../lib/useQuotes'
import {
  computePriceDistance,
  conditionLabel,
  describeRule,
  deleteAlertRule,
  fetchAlertRules,
  timeframeLabel,
  updateAlertRule,
  type AlertRule,
} from '../lib/alertRules'
import { AppPage, CompactStatCard, EmptyState, PageHeader, SurfaceCard } from '../components/ui-shell'
import { AlertRuleModal, type WatchOption } from './components/AlertRuleModal'

interface AlertItem {
  id: number
  user_id: number
  stock_code: string
  stock_name?: string
  alert_threshold?: number | null
  current_price: number
  change_pct?: number | null
  alert_direction?: string | null
  density_value?: number | null
  peak_price?: number | null
  created_at: string
}

function historyReason(alert: AlertItem): string {
  if (alert.density_value != null) {
    const density = `${(Number(alert.density_value) * 100).toFixed(0)}%`
    const threshold = alert.alert_threshold != null ? `（阈值 ${(Number(alert.alert_threshold) * 100).toFixed(0)}%）` : ''
    const peak = alert.peak_price != null ? ` · 峰值 ¥${Number(alert.peak_price).toFixed(2)}` : ''
    return `GMM 密度 ${density}${threshold}${peak}`
  }
  if (alert.alert_threshold != null) return `目标价 ¥${Number(alert.alert_threshold).toFixed(2)}`
  return '自选股信号触发'
}

export default function AlertsPage() {
  const router = useRouter()
  const [tab, setTab] = useState<'rules' | 'history'>('rules')

  // Rules
  const [rules, setRules] = useState<AlertRule[]>([])
  const [rulesLoading, setRulesLoading] = useState(true)
  const [rulesError, setRulesError] = useState<string | null>(null)
  const [rulesKeyword, setRulesKeyword] = useState('')
  const [rulesStatus, setRulesStatus] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [updatingRuleIds, setUpdatingRuleIds] = useState<Set<number>>(new Set())
  const [highlightRuleId, setHighlightRuleId] = useState<number | null>(null)

  // Watchlist (modal quick pick)
  const [watchlist, setWatchlist] = useState<WatchOption[]>([])

  // Create / edit modal
  const [modalOpen, setModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create')
  const [editingRule, setEditingRule] = useState<AlertRule | null>(null)
  const [initialModalSymbol, setInitialModalSymbol] = useState<string | null>(null)
  const openedFromQueryRef = useRef(false)

  // History
  const [alerts, setAlerts] = useState<AlertItem[]>([])
  const [loading, setLoading] = useState(true)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [directionFilter, setDirectionFilter] = useState<string>('all')

  const fetchRules = useCallback(async () => {
    if (!isAuthenticated()) return
    try {
      setRulesLoading(true)
      setRulesError(null)
      setRules(await fetchAlertRules())
    } catch (err) {
      setRulesError(getApiErrorMessage(err, '加载预警规则失败'))
    } finally {
      setRulesLoading(false)
    }
  }, [])

  const fetchAlerts = useCallback(
    async (p = page, ps = pageSize, dir = directionFilter) => {
      if (!isAuthenticated()) {
        router.push('/login')
        return
      }
      try {
        setLoading(true)
        setHistoryError(null)
        const offset = (p - 1) * ps
        const params: Record<string, string | number> = { limit: ps, offset }
        if (dir && dir !== 'all') params.direction = dir
        const data = await apiGet<{ success: boolean; data?: AlertItem[]; total?: number }>(
          '/alerts',
          { params },
        )
        if (data.success) {
          setAlerts(data.data || [])
          setTotal(data.total || 0)
        }
      } catch (err) {
        setHistoryError(getApiErrorMessage(err, '加载预警历史失败'))
      } finally {
        setLoading(false)
      }
    },
    [page, pageSize, directionFilter, router],
  )

  useEffect(() => {
    if (!isAuthenticated()) {
      router.push('/login')
      return
    }
    void fetchRules()
    apiGet<{ success?: boolean; data?: WatchOption[] }>('/watchlist')
      .then((resp) => {
        if (resp?.success) setWatchlist(resp.data || [])
      })
      .catch(() => {
        /* 自选列表仅用于快捷选择，失败不影响预警管理 */
      })
  }, [fetchRules, router])

  useEffect(() => {
    if (!isAuthenticated()) return
    void fetchAlerts()
  }, [fetchAlerts])

  // 支持从其他页面跳转时携带 ?stock=600519 直接打开新建弹窗
  useEffect(() => {
    if (openedFromQueryRef.current || !isAuthenticated()) return
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const stock = params.get('stock')
    if (stock && /^\d{6}$/.test(stock)) {
      openedFromQueryRef.current = true
      setModalMode('create')
      setEditingRule(null)
      setInitialModalSymbol(stock)
      setModalOpen(true)
      params.delete('stock')
      const qs = params.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
    }
  }, [])

  // 引用已加载规则代码用于实时行情
  const ruleCodes = useMemo(() => rules.map((r) => r.stock_code), [rules])
  const quotes = useQuotes(ruleCodes, 30000)

  const filteredRules = useMemo(() => {
    const kw = rulesKeyword.trim().toLowerCase()
    return rules.filter((rule) => {
      if (rulesStatus === 'enabled' && !rule.enabled) return false
      if (rulesStatus === 'disabled' && rule.enabled) return false
      if (!kw) return true
      return (
        rule.stock_code.toLowerCase().includes(kw) ||
        (rule.stock_name || '').toLowerCase().includes(kw) ||
        (rule.note || '').toLowerCase().includes(kw)
      )
    })
  }, [rules, rulesKeyword, rulesStatus])

  const openCreateModal = (symbol?: string | null) => {
    setModalMode('create')
    setEditingRule(null)
    setInitialModalSymbol(symbol && /^\d{6}$/.test(symbol) ? symbol : null)
    setModalOpen(true)
  }

  const openEditModal = (rule: AlertRule) => {
    setModalMode('edit')
    setEditingRule(rule)
    setInitialModalSymbol(null)
    setModalOpen(true)
  }

  const handleSaved = (rule: AlertRule, mode: 'create' | 'edit') => {
    setModalOpen(false)
    setEditingRule(null)
    if (mode === 'edit') {
      setRules((prev) => prev.map((item) => (item.id === rule.id ? rule : item)))
      message.success('预警规则已更新')
    } else {
      setRules((prev) => [rule, ...prev.filter((item) => item.id !== rule.id)])
      message.success('预警规则已创建')
    }
    setRulesError(null)
    setHighlightRuleId(rule.id)
    window.setTimeout(() => setHighlightRuleId((current) => (current === rule.id ? null : current)), 2600)
  }

  const handleToggleRule = async (rule: AlertRule) => {
    if (updatingRuleIds.has(rule.id)) return
    setUpdatingRuleIds((prev) => new Set(prev).add(rule.id))
    try {
      const updated = await updateAlertRule(rule.id, { enabled: !rule.enabled })
      setRules((prev) => prev.map((item) => (item.id === rule.id ? updated : item)))
      message.success(updated.enabled ? '规则已启用' : '规则已暂停')
    } catch (err) {
      message.error(getApiErrorMessage(err, '更新失败'))
    } finally {
      setUpdatingRuleIds((prev) => {
        const next = new Set(prev)
        next.delete(rule.id)
        return next
      })
    }
  }

  const handleDeleteRule = async (id: number) => {
    try {
      await deleteAlertRule(id)
      setRules((prev) => prev.filter((item) => item.id !== id))
      message.success('已删除')
    } catch (err) {
      message.error(getApiErrorMessage(err, '删除失败'))
    }
  }

  const ruleColumns: ColumnsType<AlertRule> = useMemo(
    () => [
      {
        title: '标的',
        key: 'symbol',
        width: 150,
        render: (_, row) => (
          <Link href={`/depth?code=${row.stock_code}`} className="group block min-w-0">
            <div className="truncate text-sm font-medium text-[var(--text-strong)] group-hover:text-[var(--brand-strong)]">
              {row.stock_name || row.stock_code}
            </div>
            <div className="font-mono text-[10px] text-[var(--text-dim)]">{row.stock_code}</div>
          </Link>
        ),
      },
      {
        title: '触发条件',
        key: 'condition',
        width: 230,
        render: (_, row) => (
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag>{conditionLabel(row.condition)}</Tag>
              <span className="text-xs text-[var(--text-strong)]">{describeRule(row)}</span>
            </div>
            {row.note ? <div className="truncate text-[11px] text-[var(--text-dim)]">备注：{row.note}</div> : null}
          </div>
        ),
      },
      {
        title: '周期',
        dataIndex: 'timeframe',
        key: 'timeframe',
        width: 80,
        render: (v: string) => <span className="text-xs text-[var(--text-muted)]">{timeframeLabel(v)}</span>,
      },
      {
        title: '现价 / 触发距离',
        key: 'quote',
        width: 170,
        render: (_, row) => {
          const q = quotes[row.stock_code]
          const price = q?.price != null && Number.isFinite(Number(q.price)) ? Number(q.price) : null
          const changePct = q?.change_pct != null && Number.isFinite(Number(q.change_pct)) ? Number(q.change_pct) : null
          const distance = computePriceDistance(row.condition, row.threshold, price)
          return (
            <div className="space-y-0.5">
              <div className="flex items-baseline gap-1.5">
                <span className="text-sm font-semibold tabular-nums text-[var(--text-strong)]">
                  {price != null ? `¥${price.toFixed(2)}` : '—'}
                </span>
                {changePct != null ? (
                  <span className={`text-[11px] tabular-nums ${marketClassByValue(changePct)}`}>
                    {changePct > 0 ? '+' : ''}{changePct.toFixed(2)}%
                  </span>
                ) : null}
              </div>
              {distance ? (
                <span
                  className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    distance.triggered
                      ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)]'
                      : distance.near
                        ? 'bg-[var(--warn-bg)] text-[var(--warn-text)]'
                        : 'text-[var(--text-dim)]'
                  }`}
                >
                  {distance.text}
                </span>
              ) : (
                <span className="text-[10px] text-[var(--text-dim)]">
                  {row.condition === 'gmm_buy' || row.condition === 'gmm_sell' ? 'GMM 规则 · 服务端评估' : '等待行情'}
                </span>
              )}
            </div>
          )
        },
      },
      {
        title: '启用',
        dataIndex: 'enabled',
        key: 'enabled',
        width: 76,
        render: (v: boolean, row) => (
          <Switch
            size="small"
            checked={v}
            loading={updatingRuleIds.has(row.id)}
            onChange={() => void handleToggleRule(row)}
          />
        ),
      },
      {
        title: '最近触发',
        dataIndex: 'last_triggered_at',
        key: 'last_triggered_at',
        width: 120,
        render: (v: string | null) =>
          v ? (
            <span className="text-xs text-[var(--text-muted)]" title={new Date(v).toLocaleString()}>
              {formatRelativeTime(v)}
            </span>
          ) : (
            <Tag>未触发</Tag>
          ),
      },
      {
        title: '操作',
        key: 'action',
        width: 170,
        render: (_, row) => (
          <div className="flex items-center gap-0.5">
            <Button type="link" size="small" className="px-1.5" onClick={() => openEditModal(row)}>
              编辑
            </Button>
            <Link href={`/depth?code=${row.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
              图表
            </Link>
            <Popconfirm title={`删除 ${row.stock_code} 的这条预警？`} onConfirm={() => void handleDeleteRule(row.id)}>
              <Button danger type="link" size="small" className="px-1.5">
                删除
              </Button>
            </Popconfirm>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quotes, updatingRuleIds],
  )

  const columns: ColumnsType<AlertItem> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 130,
      render: (v) => (
        <span className="text-xs text-[var(--text-muted)]" title={new Date(v).toLocaleString()}>
          {formatRelativeTime(v)}
        </span>
      ),
    },
    {
      title: '标的',
      key: 'symbol',
      width: 150,
      render: (_, row) => (
        <Link href={`/depth?code=${row.stock_code}`} className="group block min-w-0">
          <div className="truncate text-sm font-medium text-[var(--text-strong)] group-hover:text-[var(--brand-strong)]">
            {row.stock_name || row.stock_code}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-dim)]">{row.stock_code}</div>
        </Link>
      ),
    },
    {
      title: '方向',
      dataIndex: 'alert_direction',
      key: 'alert_direction',
      width: 76,
      render: (v: string | null) => {
        if (v === 'buy') return <Tag color="red">买入</Tag>
        if (v === 'sell') return <Tag color="green">卖出</Tag>
        return <Tag>—</Tag>
      },
    },
    {
      title: '触发价 / 涨跌幅',
      key: 'price',
      width: 130,
      align: 'right',
      render: (_, row) => (
        <div>
          <div className="text-sm font-semibold tabular-nums text-[var(--text-strong)]">¥{Number(row.current_price).toFixed(2)}</div>
          {row.change_pct != null ? (
            <div className={`text-[11px] tabular-nums ${marketClassByValue(row.change_pct)}`}>
              {row.change_pct > 0 ? '+' : ''}{row.change_pct.toFixed(2)}%
            </div>
          ) : null}
        </div>
      ),
    },
    {
      title: '触发原因',
      key: 'reason',
      width: 260,
      render: (_, row) => <span className="text-xs text-[var(--text-muted)]">{historyReason(row)}</span>,
    },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_, row) => (
        <Link href={`/depth?code=${row.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
          分析
        </Link>
      ),
    },
  ]

  const enabledRules = rules.filter((r) => r.enabled).length

  return (
    <AppPage>
      <PageHeader
        eyebrow="Alerts"
        title="预警中心"
        description="为关注的标的设置价格突破或 GMM 买卖区条件，服务端定时评估并推送微信通知。"
        actions={
          <>
            <Link href="/depth" className="ve-button-secondary">图表工作区</Link>
            <Button type="primary" onClick={() => openCreateModal()}>
              新建预警规则
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <Segmented
          value={tab}
          onChange={(value) => setTab(value as 'rules' | 'history')}
          options={[
            { label: `预警规则 (${rules.length})`, value: 'rules' },
            { label: `预警历史 (${total})`, value: 'history' },
          ]}
        />
        <div className="grid w-full grid-cols-3 gap-2 sm:w-auto sm:min-w-[300px]">
          <CompactStatCard label="规则总数" value={rules.length} />
          <CompactStatCard label="启用中" value={enabledRules} tone="brand" />
          <CompactStatCard label="历史触发" value={total} />
        </div>
      </div>

      {tab === 'rules' ? (
        <SurfaceCard
          title="条件预警规则"
          description="价格突破 / GMM 买卖区条件，服务端定时评估并推送至微信（若已绑定 OpenID）。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input.Search
                size="small"
                allowClear
                placeholder="搜索代码 / 名称 / 备注"
                value={rulesKeyword}
                onChange={(e) => setRulesKeyword(e.target.value)}
                style={{ width: 190 }}
              />
              <Segmented
                size="small"
                value={rulesStatus}
                onChange={(value) => setRulesStatus(value as 'all' | 'enabled' | 'disabled')}
                options={[
                  { label: '全部', value: 'all' },
                  { label: '启用中', value: 'enabled' },
                  { label: '已暂停', value: 'disabled' },
                ]}
              />
            </div>
          }
        >
          {rulesError ? (
            <Alert
              type="error"
              showIcon
              message="预警规则加载失败"
              description={rulesError}
              action={<Button size="small" onClick={() => void fetchRules()}>重试</Button>}
            />
          ) : null}

          {rulesLoading && rules.length === 0 ? (
            <div className="py-16 text-center"><Spin /></div>
          ) : rules.length === 0 ? (
            <EmptyState
              title="还没有预警规则"
              description="为自选股设置价格或 GMM 条件，也可以在图表工作区直接点选目标价创建。"
              action={<Button type="primary" onClick={() => openCreateModal()}>新建预警规则</Button>}
            />
          ) : filteredRules.length === 0 ? (
            <EmptyState
              title="没有符合筛选条件的规则"
              description="尝试更换关键词或切换启用状态筛选。"
              action={
                <button
                  type="button"
                  className="ve-button-secondary"
                  onClick={() => {
                    setRulesKeyword('')
                    setRulesStatus('all')
                  }}
                >
                  清除筛选
                </button>
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-dim)]">
                <span>
                  {filteredRules.length === rules.length
                    ? `共 ${rules.length} 条规则`
                    : `筛选 ${filteredRules.length} / ${rules.length} 条规则`}
                </span>
                <span>现价与触发距离为实时行情估算，最终以服务端评估结果为准。</span>
              </div>

              <div className="hidden md:block">
                <Table<AlertRule>
                  rowKey="id"
                  size="small"
                  columns={ruleColumns}
                  dataSource={filteredRules}
                  rowClassName={(row) => (row.id === highlightRuleId ? 've-row-highlight' : '')}
                  pagination={{ pageSize: 20, showSizeChanger: true, hideOnSinglePage: true }}
                  scroll={{ x: 1080 }}
                />
              </div>

              <div className="space-y-2.5 md:hidden">
                {filteredRules.map((rule) => {
                  const q = quotes[rule.stock_code]
                  const price = q?.price != null && Number.isFinite(Number(q.price)) ? Number(q.price) : null
                  const changePct = q?.change_pct != null && Number.isFinite(Number(q.change_pct)) ? Number(q.change_pct) : null
                  const distance = computePriceDistance(rule.condition, rule.threshold, price)
                  return (
                    <div key={rule.id} className={`ve-list-card ${rule.id === highlightRuleId ? 've-row-highlight' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link href={`/depth?code=${rule.stock_code}`} className="truncate text-sm font-semibold text-[var(--text-strong)]">
                            {rule.stock_name || rule.stock_code}
                          </Link>
                          <div className="font-mono text-[11px] text-[var(--text-dim)]">{rule.stock_code}</div>
                        </div>
                        <Switch
                          size="small"
                          checked={rule.enabled}
                          loading={updatingRuleIds.has(rule.id)}
                          onChange={() => void handleToggleRule(rule)}
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Tag>{conditionLabel(rule.condition)}</Tag>
                        <span className="text-xs text-[var(--text-strong)]">{describeRule(rule)}</span>
                        <span className="text-[11px] text-[var(--text-dim)]">· {timeframeLabel(rule.timeframe)}</span>
                      </div>
                      {rule.note ? <p className="mt-1 text-[11px] text-[var(--text-dim)]">备注：{rule.note}</p> : null}
                      <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-2 text-xs">
                        <div>
                          <div className="ve-kv-label">现价</div>
                          <div className="ve-kv-value">
                            {price != null ? `¥${price.toFixed(2)}` : '—'}
                            {changePct != null ? (
                              <span className={`ml-1.5 text-[11px] ${marketClassByValue(changePct)}`}>
                                {changePct > 0 ? '+' : ''}{changePct.toFixed(2)}%
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div>
                          <div className="ve-kv-label">触发距离</div>
                          <div className={`ve-kv-value ${distance?.triggered ? 'text-[var(--brand-strong)]' : distance?.near ? 'text-[var(--warn-text)]' : ''}`}>
                            {distance ? distance.text : '等待行情'}
                          </div>
                        </div>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-dim)]">
                        <span title={rule.last_triggered_at ? new Date(rule.last_triggered_at).toLocaleString() : undefined}>
                          最近触发：{rule.last_triggered_at ? formatRelativeTime(rule.last_triggered_at) : '未触发'}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <Button type="link" size="small" className="px-1.5" onClick={() => openEditModal(rule)}>
                            编辑
                          </Button>
                          <Link href={`/depth?code=${rule.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
                            图表
                          </Link>
                          <Popconfirm title={`删除 ${rule.stock_code} 的这条预警？`} onConfirm={() => void handleDeleteRule(rule.id)}>
                            <Button danger type="link" size="small" className="px-1.5">
                              删除
                            </Button>
                          </Popconfirm>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </SurfaceCard>
      ) : (
        <SurfaceCard
          title="预警历史"
          description="保留自选股 GMM 双向信号与自定义规则触发的记录。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                size="small"
                value={directionFilter}
                onChange={(value) => {
                  setDirectionFilter(String(value))
                  setPage(1)
                }}
                options={[
                  { label: '全部', value: 'all' },
                  { label: '买入', value: 'buy' },
                  { label: '卖出', value: 'sell' },
                ]}
              />
              <Button size="small" loading={loading} onClick={() => void fetchAlerts(page, pageSize, directionFilter)}>
                刷新
              </Button>
            </div>
          }
        >
          {historyError ? (
            <Alert
              type="error"
              showIcon
              message="预警历史加载失败"
              description={historyError}
              action={<Button size="small" onClick={() => void fetchAlerts(page, pageSize, directionFilter)}>重试</Button>}
            />
          ) : null}

          <div className="hidden md:block">
            <Table<AlertItem>
              rowKey="id"
              size="small"
              loading={loading}
              columns={columns}
              dataSource={alerts}
              pagination={{
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                onChange: (nextPage, nextSize) => {
                  setPageSize(nextSize)
                  setPage(nextPage)
                },
              }}
              scroll={{ x: 900 }}
              locale={{ emptyText: '暂无预警记录' }}
            />
          </div>

          <div className="space-y-2.5 md:hidden">
            {loading && alerts.length === 0 ? (
              <div className="py-12 text-center"><Spin /></div>
            ) : alerts.length > 0 ? (
              alerts.map((alert) => (
                <div key={alert.id} className="ve-list-card">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/depth?code=${alert.stock_code}`} className="truncate text-sm font-semibold text-[var(--text-strong)]">
                        {alert.stock_name || alert.stock_code}
                      </Link>
                      <div className="font-mono text-[11px] text-[var(--text-dim)]">{alert.stock_code}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-dim)]" title={new Date(alert.created_at).toLocaleString()}>
                        {formatRelativeTime(alert.created_at)}
                      </div>
                    </div>
                    {alert.alert_direction === 'buy' ? <Tag color="red">买入</Tag> : alert.alert_direction === 'sell' ? <Tag color="green">卖出</Tag> : <Tag>—</Tag>}
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
                    <div>
                      <div className="ve-kv-label">触发价</div>
                      <div className="ve-kv-value">¥{Number(alert.current_price).toFixed(2)}</div>
                    </div>
                    <div>
                      <div className="ve-kv-label">涨跌幅</div>
                      <div className={`ve-kv-value ${alert.change_pct != null ? marketClassByValue(alert.change_pct) : ''}`}>
                        {alert.change_pct != null ? `${alert.change_pct > 0 ? '+' : ''}${alert.change_pct.toFixed(2)}%` : '-'}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] leading-5 text-[var(--text-muted)]">{historyReason(alert)}</p>
                  <div className="mt-2 flex justify-end">
                    <Link href={`/depth?code=${alert.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
                      查看图表
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <EmptyState title="暂无预警记录" description="触发规则或自选股信号后，记录会显示在这里。" />
            )}
            {total > pageSize ? (
              <div className="flex items-center justify-between gap-2 pt-2">
                <Button
                  size="small"
                  disabled={page <= 1}
                  onClick={() => {
                    setPage(Math.max(1, page - 1))
                  }}
                >
                  上一页
                </Button>
                <span className="text-[11px] text-[var(--text-dim)]">
                  第 {page} / {Math.max(1, Math.ceil(total / pageSize))} 页
                </span>
                <Button
                  size="small"
                  disabled={page >= Math.ceil(total / pageSize)}
                  onClick={() => {
                    setPage(page + 1)
                  }}
                >
                  下一页
                </Button>
              </div>
            ) : null}
          </div>
        </SurfaceCard>
      )}

      <AlertRuleModal
        open={modalOpen}
        mode={modalMode}
        rule={editingRule}
        watchlist={watchlist}
        initialSymbol={initialModalSymbol}
        onCancel={() => {
          setModalOpen(false)
          setEditingRule(null)
        }}
        onSaved={handleSaved}
      />
    </AppPage>
  )
}
