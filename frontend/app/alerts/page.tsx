'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Button,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Select,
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
import {
  ALERT_CONDITIONS,
  conditionLabel,
  conditionThresholdKind,
  createAlertRule,
  deleteAlertRule,
  describeRule,
  fetchAlertRules,
  updateAlertRule,
  type AlertCondition,
  type AlertRule,
} from '../lib/alertRules'
import { AppPage, CompactStatCard, EmptyState, SurfaceCard } from '../components/ui-shell'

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

export default function AlertsPage() {
  const router = useRouter()
  const [tab, setTab] = useState<'rules' | 'history'>('rules')

  // Rules
  const [rules, setRules] = useState<AlertRule[]>([])
  const [rulesLoading, setRulesLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [symbol, setSymbol] = useState('')
  const [symbolName, setSymbolName] = useState('')
  const [condition, setCondition] = useState<AlertCondition>('price_above')
  const [threshold, setThreshold] = useState<number | null>(null)
  const [timeframe, setTimeframe] = useState('daily')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  // History
  const [alerts, setAlerts] = useState<AlertItem[]>([])
  const [loading, setLoading] = useState(true)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [directionFilter, setDirectionFilter] = useState<string>('all')

  const fetchRules = useCallback(async () => {
    if (!isAuthenticated()) return
    try {
      setRulesLoading(true)
      setRules(await fetchAlertRules())
    } catch {
      /* ignore */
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
      } catch {
        /* ignore */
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
  }, [fetchRules, router])

  useEffect(() => {
    if (!isAuthenticated()) return
    void fetchAlerts()
  }, [fetchAlerts])

  const openCreateModal = () => {
    setSymbol('')
    setSymbolName('')
    setCondition('price_above')
    setThreshold(null)
    setTimeframe('daily')
    setNote('')
    setModalOpen(true)
  }

  const handleCreateRule = async () => {
    if (!/^\d{6}$/.test(symbol.trim())) {
      message.warning('请输入 6 位股票代码')
      return
    }
    if (threshold == null) {
      message.warning('请输入阈值')
      return
    }
    try {
      setSaving(true)
      await createAlertRule({
        stock_code: symbol.trim(),
        stock_name: symbolName.trim() || null,
        condition,
        threshold,
        timeframe,
        note: note.trim() || null,
      })
      message.success('预警规则已创建')
      setModalOpen(false)
      await fetchRules()
    } catch (err) {
      message.error(getApiErrorMessage(err, '创建失败'))
    } finally {
      setSaving(false)
    }
  }

  const handleToggleRule = async (rule: AlertRule) => {
    try {
      await updateAlertRule(rule.id, { enabled: !rule.enabled })
      await fetchRules()
    } catch (err) {
      message.error(getApiErrorMessage(err, '更新失败'))
    }
  }

  const handleDeleteRule = async (id: number) => {
    try {
      await deleteAlertRule(id)
      message.success('已删除')
      await fetchRules()
    } catch (err) {
      message.error(getApiErrorMessage(err, '删除失败'))
    }
  }

  const ruleColumns: ColumnsType<AlertRule> = [
    { title: '代码', dataIndex: 'stock_code', key: 'stock_code', width: 100 },
    {
      title: '名称',
      dataIndex: 'stock_name',
      key: 'stock_name',
      width: 120,
      render: (v) => v || '-',
    },
    {
      title: '条件',
      dataIndex: 'condition',
      key: 'condition',
      width: 130,
      render: (v: string) => <Tag>{conditionLabel(v)}</Tag>,
    },
    {
      title: '规则',
      key: 'desc',
      render: (_, row) => (
        <span className="text-sm text-[var(--text-strong)]">
          {describeRule(row)}
          {row.note ? <span className="ml-2 text-xs text-[var(--text-dim)]">（{row.note}）</span> : null}
        </span>
      ),
    },
    {
      title: '周期',
      dataIndex: 'timeframe',
      key: 'timeframe',
      width: 80,
      render: (v: string) => <Tag>{v}</Tag>,
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 80,
      render: (v: boolean, row) => <Switch size="small" checked={v} onChange={() => handleToggleRule(row)} />,
    },
    {
      title: '最近触发',
      dataIndex: 'last_triggered_at',
      key: 'last_triggered_at',
      width: 160,
      render: (v) => (v ? new Date(v).toLocaleString() : <Tag>未触发</Tag>),
    },
    {
      title: '操作',
      key: 'action',
      width: 130,
      render: (_, row) => (
        <div className="flex items-center gap-1">
          <Link href={`/depth?code=${row.stock_code}`} className="ve-tab-button px-2 py-1 text-xs">
            图表
          </Link>
          <Popconfirm title={`删除 ${row.stock_code} 的这条预警？`} onConfirm={() => handleDeleteRule(row.id)}>
            <Button danger type="link" size="small">
              删除
            </Button>
          </Popconfirm>
        </div>
      ),
    },
  ]

  const columns: ColumnsType<AlertItem> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 170,
      render: (v) => new Date(v).toLocaleString(),
    },
    { title: '代码', dataIndex: 'stock_code', key: 'stock_code', width: 100 },
    {
      title: '名称',
      dataIndex: 'stock_name',
      key: 'stock_name',
      width: 120,
      render: (v) => v || '-',
    },
    {
      title: '方向',
      dataIndex: 'alert_direction',
      key: 'alert_direction',
      width: 80,
      render: (v: string | null) => {
        if (v === 'buy') return <Tag color="red">买入</Tag>
        if (v === 'sell') return <Tag color="green">卖出</Tag>
        return <Tag>—</Tag>
      },
    },
    {
      title: '触发价',
      dataIndex: 'current_price',
      key: 'current_price',
      width: 100,
      align: 'right',
      render: (v) => `¥${Number(v).toFixed(2)}`,
    },
    {
      title: '涨跌幅',
      dataIndex: 'change_pct',
      key: 'change_pct',
      width: 90,
      align: 'right',
      render: (v) =>
        v != null ? <span className={marketClassByValue(v)}>{v > 0 ? '+' : ''}{v.toFixed(2)}%</span> : '-',
    },
    {
      title: '阈值',
      dataIndex: 'alert_threshold',
      key: 'alert_threshold',
      width: 90,
      align: 'right',
      render: (v, row) => {
        if (v == null) return '-'
        if (row.density_value != null) return `${(Number(v) * 100).toFixed(0)}%`
        return `¥${Number(v).toFixed(2)}`
      },
    },
    {
      title: '密级峰值',
      dataIndex: 'density_value',
      key: 'density_value',
      width: 110,
      align: 'right',
      render: (v) => (v != null ? `${(Number(v) * 100).toFixed(0)}%` : '-'),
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Segmented
            value={tab}
            onChange={(value) => setTab(value as 'rules' | 'history')}
            options={[
              { label: `预警规则 (${rules.length})`, value: 'rules' },
              { label: `预警历史 (${total})`, value: 'history' },
            ]}
          />
          {tab === 'rules' ? <CompactStatCard label="启用中" value={enabledRules} tone="brand" /> : null}
        </div>
        {tab === 'rules' ? (
          <Button type="primary" onClick={openCreateModal}>
            新建预警规则
          </Button>
        ) : null}
      </div>

      {tab === 'rules' ? (
        <SurfaceCard title="条件预警规则" description="价格突破 / GMM 买卖区条件，服务端定时评估并推送至微信（若已绑定 OpenID）。">
          {rulesLoading ? (
            <div className="py-16 text-center"><Spin /></div>
          ) : rules.length > 0 ? (
            <Table<AlertRule>
              rowKey="id"
              size="small"
              columns={ruleColumns}
              dataSource={rules}
              pagination={{ pageSize: 20, showSizeChanger: true }}
              scroll={{ x: 960 }}
            />
          ) : (
            <EmptyState
              title="还没有预警规则"
              description="创建价格或 GMM 密度条件规则，也可以在图表工作区直接点选目标价。"
              action={<Button type="primary" onClick={openCreateModal}>新建预警规则</Button>}
            />
          )}
        </SurfaceCard>
      ) : (
        <SurfaceCard
          title="预警历史"
          description="保留原有自选股 GMM 双向信号与自定义规则触发的记录。"
          actions={
            <Segmented
              size="small"
              value={directionFilter}
              onChange={(value) => {
                const next = String(value)
                setDirectionFilter(next)
                setPage(1)
                void fetchAlerts(1, pageSize, next)
              }}
              options={[
                { label: '全部', value: 'all' },
                { label: '买入', value: 'buy' },
                { label: '卖出', value: 'sell' },
              ]}
            />
          }
        >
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
                setPage(nextPage)
                setPageSize(nextSize)
                void fetchAlerts(nextPage, nextSize, directionFilter)
              },
            }}
            scroll={{ x: 1000 }}
            locale={{ emptyText: '暂无预警记录' }}
          />
        </SurfaceCard>
      )}

      <Modal
        title="新建预警规则"
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleCreateRule}
        okText="创建"
        confirmLoading={saving}
        destroyOnClose
      >
        <div className="space-y-3">
          <div>
            <label className="ve-field-label">股票代码</label>
            <Input
              value={symbol}
              maxLength={6}
              onChange={(e) => setSymbol(e.target.value.replace(/\D/g, ''))}
              placeholder="如：600519"
            />
          </div>
          <div>
            <label className="ve-field-label">股票名称（可选）</label>
            <Input value={symbolName} maxLength={30} onChange={(e) => setSymbolName(e.target.value)} />
          </div>
          <div>
            <label className="ve-field-label">条件</label>
            <Select
              className="w-full"
              value={condition}
              onChange={(value) => {
                const next = value as AlertCondition
                setCondition(next)
                setThreshold(conditionThresholdKind(next) === 'density' ? 0.7 : null)
              }}
              options={ALERT_CONDITIONS.map((item) => ({
                value: item.value,
                label: `${item.label}（${item.hint}）`,
              }))}
            />
          </div>
          <div>
            <label className="ve-field-label">
              {conditionThresholdKind(condition) === 'price' ? '目标价格' : 'GMM 密度阈值 (0-1)'}
            </label>
            <InputNumber
              className="w-full"
              min={conditionThresholdKind(condition) === 'price' ? 0.01 : 0.5}
              max={conditionThresholdKind(condition) === 'price' ? undefined : 0.95}
              step={conditionThresholdKind(condition) === 'price' ? 0.01 : 0.05}
              value={threshold}
              onChange={(value) => setThreshold(value == null ? null : Number(value))}
            />
          </div>
          <div>
            <label className="ve-field-label">评估周期</label>
            <Select
              className="w-full"
              value={timeframe}
              onChange={setTimeframe}
              options={[
                { label: '1 分钟', value: '1min' },
                { label: '5 分钟', value: '5min' },
                { label: '15 分钟', value: '15min' },
                { label: '60 分钟', value: '60min' },
                { label: '日线', value: 'daily' },
              ]}
            />
          </div>
          <div>
            <label className="ve-field-label">备注（可选）</label>
            <Input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
      </Modal>
    </AppPage>
  )
}
