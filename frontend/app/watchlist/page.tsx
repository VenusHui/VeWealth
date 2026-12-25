'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Popconfirm,
  Popover,
  Select,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'

type SortOrder = 'ascend' | 'descend' | null
import { getUser, isAuthenticated } from '../lib/auth'
import { apiDelete, apiGet, apiPost, apiPut, getApiErrorMessage } from '../lib/apiClient'
import { AppPage, CompactStatCard, EmptyState, PageHeader, SurfaceCard } from '../components/ui-shell'
import { marketClassByValue } from '../lib/marketColors'
import { usePersistentState } from '../lib/persistentState'
import { useQuotes } from '../lib/useQuotes'
import Sparkline from '../components/Sparkline'

interface WatchListItem {
  id: number
  stock_code: string
  stock_name?: string
  group_name?: string | null
  alert_enabled: boolean
  alert_threshold?: number
  last_alerted_at?: string
  created_at: string
  updated_at: string
  current_price?: number | null
  change_pct?: number | null
  change_amt?: number | null
  gmm_signal?: string | null
  gmm_density?: number | null
  gmm_peak_price?: number | null
  sparkline?: number[]
}

const ALL_COLUMNS = [
  { key: 'stock_code', label: '代码' },
  { key: 'stock_name', label: '名称' },
  { key: 'group_name', label: '分组' },
  { key: 'sparkline', label: '走势' },
  { key: 'current_price', label: '最新价' },
  { key: 'change_pct', label: '涨跌幅' },
  { key: 'change_amt', label: '涨跌额' },
  { key: 'alert_enabled', label: '预警' },
  { key: 'gmm_signal', label: '信号' },
  { key: 'alert_threshold', label: '阈值' },
  { key: 'last_alerted_at', label: '最近预警' },
  { key: 'action', label: '操作' },
]

interface SortState {
  key: string
  order: SortOrder
}

export default function WatchListPage() {
  const router = useRouter()
  const [watchlist, setWatchlist] = useState<WatchListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [stockCode, setStockCode] = useState('')
  const [stockName, setStockName] = useState('')
  const [groupName, setGroupName] = useState('')
  const [alertEnabled, setAlertEnabled] = useState(true)
  const [alertThreshold, setAlertThreshold] = useState<number>(0.7)
  const [addLoading, setAddLoading] = useState(false)
  const [userThreshold, setUserThreshold] = useState(0.7)
  const [keyword, setKeyword] = useState('')
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [visibleColumns, setVisibleColumns] = usePersistentState<string[]>(
    'vewealth_watchlist_columns_v1',
    ALL_COLUMNS.map((c) => c.key),
  )
  const [sortState, setSortState] = usePersistentState<SortState>('vewealth_watchlist_sort_v1', {
    key: 'change_pct',
    order: 'descend',
  })

  const fetchWatchList = useCallback(async () => {
    try {
      setLoading(true)
      setError('')
      const data = await apiGet<{ success: boolean; data?: WatchListItem[] }>('/watchlist')
      if (data.success) setWatchlist(data.data || [])
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status
      if (status === 401) {
        router.push('/login')
      } else {
        setError(getApiErrorMessage(err, '获取监控列表失败'))
      }
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    if (!isAuthenticated()) {
      router.push('/login')
      return
    }
    const user = getUser()
    if (user) {
      setUserThreshold(user.alert_threshold)
      setAlertThreshold(user.alert_threshold)
    }
    void fetchWatchList()
  }, [fetchWatchList, router])

  // Live quotes from the shared store; server watchlist refresh stays slower (GMM signals).
  const watchCodes = useMemo(() => watchlist.map((item) => item.stock_code), [watchlist])
  const liveQuotes = useQuotes(watchCodes, 30000)
  const displayWatchlist = useMemo(
    () =>
      watchlist.map((item) => {
        const q = liveQuotes[item.stock_code]
        if (!q) return item
        return {
          ...item,
          current_price: q.price != null ? Number(q.price) : item.current_price,
          change_pct: q.change_pct != null ? Number(q.change_pct) : item.change_pct,
          change_amt: q.change_amt != null ? Number(q.change_amt) : item.change_amt,
        }
      }),
    [watchlist, liveQuotes],
  )
  const groups = useMemo(
    () => Array.from(new Set(displayWatchlist.map((item) => item.group_name || '默认分组'))).sort(),
    [displayWatchlist],
  )
  const filteredWatchlist = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return displayWatchlist.filter((item) => {
      if (groupFilter !== 'all' && (item.group_name || '默认分组') !== groupFilter) return false
      if (!kw) return true
      return (
        item.stock_code.toLowerCase().includes(kw) ||
        (item.stock_name || '').toLowerCase().includes(kw)
      )
    })
  }, [displayWatchlist, groupFilter, keyword])

  useEffect(() => {
    if (!isAuthenticated()) return
    let inFlight = false
    const timer = setInterval(async () => {
      if (inFlight || document.hidden) return
      inFlight = true
      try {
        await fetchWatchList()
      } finally {
        inFlight = false
      }
    }, 30000)
    return () => clearInterval(timer)
  }, [fetchWatchList])

  const handleAddStock = async () => {
    if (!stockCode.trim()) {
      message.warning('请输入股票代码')
      return
    }
    if (!/^\d{6}$/.test(stockCode.trim())) {
      message.warning('股票代码格式错误，应为 6 位数字')
      return
    }
    try {
      setAddLoading(true)
      await apiPost('/watchlist', {
        stock_code: stockCode.trim(),
        stock_name: stockName.trim() || null,
        group_name: groupName.trim() || null,
        alert_enabled: alertEnabled,
        alert_threshold: alertThreshold || null,
      })
      setStockCode('')
      setStockName('')
      setGroupName('')
      setAlertEnabled(true)
      setAlertThreshold(userThreshold || 0.7)
      message.success('添加成功')
      void fetchWatchList()
    } catch (err) {
      message.error(getApiErrorMessage(err, '添加失败'))
    } finally {
      setAddLoading(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      await apiDelete(`/watchlist/${id}`)
      message.success('删除成功')
      void fetchWatchList()
    } catch (err) {
      message.error(getApiErrorMessage(err, '删除失败'))
    }
  }

  const handleToggleAlert = async (item: WatchListItem) => {
    try {
      await apiPut(`/watchlist/${item.id}`, { alert_enabled: !item.alert_enabled })
      void fetchWatchList()
    } catch (err) {
      message.error(getApiErrorMessage(err, '更新失败'))
    }
  }

  const handleUpdateGroup = async (item: WatchListItem, nextGroup: string) => {
    const value = nextGroup.trim()
    if ((item.group_name || '') === value) return
    try {
      await apiPut(`/watchlist/${item.id}`, { group_name: value || null })
      void fetchWatchList()
    } catch (err) {
      message.error(getApiErrorMessage(err, '更新分组失败'))
    }
  }

  const baseColumns: ColumnsType<WatchListItem> = [
    {
      title: '代码',
      dataIndex: 'stock_code',
      key: 'stock_code',
      width: 100,
      sorter: (a, b) => a.stock_code.localeCompare(b.stock_code),
    },
    {
      title: '名称',
      dataIndex: 'stock_name',
      key: 'stock_name',
      width: 120,
      sorter: (a, b) => (a.stock_name || '').localeCompare(b.stock_name || ''),
      render: (v) => v || '-',
    },
    {
      title: '分组',
      dataIndex: 'group_name',
      key: 'group_name',
      width: 120,
      render: (_v, row) => (
        <Input
          key={`${row.id}-${row.group_name || ''}`}
          size="small"
          defaultValue={row.group_name || ''}
          placeholder="默认分组"
          onBlur={(e) => handleUpdateGroup(row, e.target.value)}
          onPressEnter={(e) => (e.target as HTMLInputElement).blur()}
        />
      ),
    },
    {
      title: '走势',
      key: 'sparkline',
      width: 86,
      render: (_, row) => <Sparkline values={row.sparkline || []} />,
    },
    {
      title: '最新价',
      dataIndex: 'current_price',
      key: 'current_price',
      width: 90,
      align: 'right',
      sorter: (a, b) => (a.current_price ?? 0) - (b.current_price ?? 0),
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
        v != null ? <span className={marketClassByValue(v)}>{v > 0 ? '+' : ''}{Number(v).toFixed(2)}%</span> : '-',
    },
    {
      title: '涨跌额',
      dataIndex: 'change_amt',
      key: 'change_amt',
      width: 80,
      align: 'right',
      sorter: (a, b) => (a.change_amt ?? 0) - (b.change_amt ?? 0),
      render: (v) =>
        v != null ? <span className={marketClassByValue(v)}>{v > 0 ? '+' : ''}{Number(v).toFixed(2)}</span> : '-',
    },
    {
      title: '预警',
      dataIndex: 'alert_enabled',
      key: 'alert_enabled',
      width: 80,
      render: (_v, row) => (
        <Switch size="small" checked={row.alert_enabled} onChange={() => handleToggleAlert(row)} />
      ),
    },
    {
      title: '信号',
      dataIndex: 'gmm_signal',
      key: 'gmm_signal',
      width: 90,
      render: (_v, row) => {
        if (!row.alert_enabled) return <Tag>关闭</Tag>
        if (!row.gmm_signal) return <Tag>—</Tag>
        const densityPct = row.gmm_density != null ? `${(row.gmm_density * 100).toFixed(0)}%` : ''
        if (row.gmm_signal === 'buy') return <Tag color="red">买入 {densityPct}</Tag>
        if (row.gmm_signal === 'sell') return <Tag color="green">卖出 {densityPct}</Tag>
        return <Tag>{densityPct || '中性'}</Tag>
      },
    },
    {
      title: '阈值',
      dataIndex: 'alert_threshold',
      key: 'alert_threshold',
      width: 80,
      align: 'right',
      sorter: (a, b) => (a.alert_threshold ?? 0) - (b.alert_threshold ?? 0),
      render: (v) => {
        if (v == null) return '-'
        const upper = Number(v)
        const lower = 1 - upper
        return (
          <Tooltip title={`卖出信号: 密度 ≥ ${(upper * 100).toFixed(0)}% | 买入信号: 密度 ≤ ${(lower * 100).toFixed(0)}%`}>
            <span className="cursor-help border-b border-dotted border-[var(--text-dim)]">
              {(upper * 100).toFixed(0)}%
            </span>
          </Tooltip>
        )
      },
    },
    {
      title: '最近预警',
      dataIndex: 'last_alerted_at',
      key: 'last_alerted_at',
      width: 160,
      sorter: (a, b) => (a.last_alerted_at || '').localeCompare(b.last_alerted_at || ''),
      render: (v) => (v ? new Date(v).toLocaleString() : <Tag>未触发</Tag>),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_, row) => (
        <div className="flex items-center gap-1">
          <Link href={`/depth?code=${row.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
            工作区
          </Link>
          <Link href={`/alerts?stock=${row.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
            设预警
          </Link>
          <Popconfirm title={`确定要删除 ${row.stock_code} 吗？`} onConfirm={() => handleDelete(row.id)}>
            <Button danger type="link" size="small">
              删除
            </Button>
          </Popconfirm>
        </div>
      ),
    },
  ]

  const columns = baseColumns
    .filter((col) => visibleColumns.includes(String(col.key)))
    .map((col) => {
      if (!col.sorter) return col
      return {
        ...col,
        sortOrder: sortState.key === String(col.key) ? sortState.order : null,
      }
    })

  const enabledCount = useMemo(() => displayWatchlist.filter((item) => item.alert_enabled).length, [displayWatchlist])
  const upCount = useMemo(() => displayWatchlist.filter((item) => (item.change_pct ?? 0) > 0).length, [displayWatchlist])
  const downCount = useMemo(() => displayWatchlist.filter((item) => (item.change_pct ?? 0) < 0).length, [displayWatchlist])
  const buySignalCount = useMemo(() => displayWatchlist.filter((item) => item.gmm_signal === 'buy').length, [displayWatchlist])
  const sellSignalCount = useMemo(() => displayWatchlist.filter((item) => item.gmm_signal === 'sell').length, [displayWatchlist])

  return (
    <AppPage>
      <PageHeader
        eyebrow="Watchlist"
        title="监控台"
        description="管理自选股分组、GMM 预警阈值与实时信号，点击任意标的进入图表工作区。"
        actions={<Link href="/depth" className="ve-button-secondary">打开图表工作区</Link>}
      />

      <div className="ve-grid-fixed grid grid-cols-1 gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Left sidebar */}
        <div className="ve-scroll-col space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <CompactStatCard label="监控" value={displayWatchlist.length} tone="brand" />
            <CompactStatCard label="↑涨 / ↓跌" value={`${upCount}/${downCount}`} />
            <CompactStatCard label="预警中" value={enabledCount} tone="brand" />
            <CompactStatCard label="买入 / 卖出信号" value={`${buySignalCount}/${sellSignalCount}`} />
          </div>

          <SurfaceCard title="添加监控" description="输入代码、分组和预警阈值">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="watch-stock-code" className="ve-field-label">股票代码</label>
                  <Input id="watch-stock-code" value={stockCode} onChange={(e) => setStockCode(e.target.value)} placeholder="000001" maxLength={6} />
                </div>
                <div>
                  <label htmlFor="watch-stock-name" className="ve-field-label">股票名称</label>
                  <Input id="watch-stock-name" value={stockName} onChange={(e) => setStockName(e.target.value)} placeholder="可选" />
                </div>
              </div>
              <div>
                <label htmlFor="watch-group-name" className="ve-field-label">分组（可选）</label>
                <Input id="watch-group-name" value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="核心持仓 / 观察池" maxLength={30} />
              </div>
              <div>
                <label className="ve-field-label">预警阈值</label>
                <InputNumber
                  min={0.1} max={1} step={0.05} precision={2}
                  value={alertThreshold}
                  onChange={(v) => setAlertThreshold(Number(v || 0.7))}
                  style={{ width: '100%' }}
                />
                <div className="mt-1 font-mono text-[10px] text-[var(--text-dim)]">
                  卖出 ≥ {(alertThreshold * 100).toFixed(0)}% · 买入 ≤ {((1 - alertThreshold) * 100).toFixed(0)}%
                </div>
              </div>
              <div className="flex items-center justify-between rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
                <span className="text-xs text-[var(--text-muted)]">启用预警</span>
                <Switch checked={alertEnabled} onChange={setAlertEnabled} />
              </div>
              <Button type="primary" loading={addLoading} onClick={handleAddStock} block>
                添加到监控
              </Button>
            </div>
          </SurfaceCard>

          {error ? <Alert type="error" message={error} /> : null}
        </div>

        {/* Right table */}
        <div className="ve-scroll-col min-w-0">
          <SurfaceCard
            title="监控列表"
            description={`显示 ${filteredWatchlist.length} / ${displayWatchlist.length} 只`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Input.Search
                  size="small"
                  allowClear
                  placeholder="搜索代码/名称"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  style={{ width: 160 }}
                />
                <Select
                  size="small"
                  value={groupFilter}
                  onChange={setGroupFilter}
                  style={{ width: 120 }}
                  options={[
                    { label: '全部分组', value: 'all' },
                    ...groups.map((g) => ({ label: g, value: g })),
                  ]}
                />
                <Popover
                  trigger="click"
                  content={
                    <Checkbox.Group
                      value={visibleColumns}
                      options={ALL_COLUMNS.map((c) => ({ label: c.label, value: c.key }))}
                      onChange={(values) => setVisibleColumns(values as string[])}
                    />
                  }
                >
                  <Button size="small">列设置</Button>
                </Popover>
              </div>
            }
          >
            {loading && watchlist.length === 0 ? (
              <div className="py-16 text-center"><Spin /></div>
            ) : displayWatchlist.length > 0 ? (
              <>
                <div className="hidden md:block">
                  <Table<WatchListItem>
                    rowKey="id"
                    size="small"
                    columns={columns}
                    dataSource={filteredWatchlist}
                    pagination={{ pageSize: 20, showSizeChanger: true, pageSizeOptions: [20, 50, 100] }}
                    scroll={{ x: 1180, y: 480 }}
                    onChange={(_pagination, _filters, sorter) => {
                      const single = Array.isArray(sorter) ? sorter[0] : sorter
                      if (single?.columnKey != null) {
                        setSortState({
                          key: String(single.columnKey),
                          order: single.order ?? null,
                        })
                      }
                    }}
                  />
                </div>

                <div className="space-y-2.5 md:hidden">
                  {filteredWatchlist.map((item) => (
                    <div key={item.id} className="ve-list-card">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-[var(--text-strong)]">{item.stock_name || item.stock_code}</div>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[var(--text-dim)]">
                            {item.stock_code}
                            {item.group_name ? <Tag>{item.group_name}</Tag> : null}
                          </div>
                        </div>
                        <div className="text-right">
                          {item.current_price != null ? (
                            <>
                              <div className="text-sm font-semibold tabular-nums text-[var(--text-strong)]">¥{Number(item.current_price).toFixed(2)}</div>
                              {item.change_pct != null && (
                                <div className={`text-xs font-medium tabular-nums ${marketClassByValue(item.change_pct)}`}>
                                  {item.change_pct > 0 ? '+' : ''}{Number(item.change_pct).toFixed(2)}%
                                </div>
                              )}
                            </>
                          ) : (
                            <Tag>无行情</Tag>
                          )}
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-[var(--border-subtle)] pt-3 text-xs">
                        <div>
                          <div className="ve-kv-label">GMM 信号</div>
                          <div className="mt-0.5 font-medium text-[var(--text-strong)]">
                            {!item.alert_enabled ? <Tag>关闭</Tag> :
                             item.gmm_signal === 'buy' ? <Tag color="red">买入 {(item.gmm_density != null ? (item.gmm_density * 100).toFixed(0) : '')}%</Tag> :
                             item.gmm_signal === 'sell' ? <Tag color="green">卖出 {(item.gmm_density != null ? (item.gmm_density * 100).toFixed(0) : '')}%</Tag> :
                             item.gmm_signal === 'neutral' ? <Tag>中性</Tag> :
                             <span className="text-[var(--text-dim)]">—</span>}
                          </div>
                        </div>
                        <div>
                          <div className="ve-kv-label">阈值 / 峰值</div>
                          <div className="mt-0.5 font-medium tabular-nums text-[var(--text-strong)]">
                            {item.alert_threshold != null ? `${(Number(item.alert_threshold) * 100).toFixed(0)}%` : '-'}
                            {item.gmm_peak_price != null ? ` / ¥${item.gmm_peak_price.toFixed(2)}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Switch size="small" checked={item.alert_enabled} onChange={() => handleToggleAlert(item)} />
                          <Link href={`/depth?code=${item.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">工作区</Link>
                          <Link href={`/alerts?stock=${item.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">设预警</Link>
                        </div>
                        <Popconfirm title={`确定要删除 ${item.stock_code} 吗？`} onConfirm={() => handleDelete(item.id)}>
                          <Button danger type="link" size="small" className="p-0">删除</Button>
                        </Popconfirm>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <EmptyState
                title="还没有监控股票"
                description="先添加你关注的标的，再按阈值管理告警和最近触发状态。"
                action={
                  <button
                    type="button"
                    className="ve-button-primary"
                    onClick={() => document.getElementById('watch-stock-code')?.focus()}
                  >
                    添加第一只股票
                  </button>
                }
              />
            )}
          </SurfaceCard>
        </div>
      </div>
    </AppPage>
  )
}
