'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AutoComplete, Input, InputNumber, Modal, Select, Slider, Switch, message } from 'antd'
import { createVeWealthDatafeed } from '../../chart/datafeed/vewealthDatafeed'
import type { StockSearchResult } from '../../chart/types'
import { useQuotes } from '../../lib/useQuotes'
import {
  ALERT_CONDITIONS,
  ALERT_TIMEFRAMES,
  computePriceDistance,
  conditionThresholdKind,
  createAlertRule,
  describeRuleSentence,
  updateAlertRule,
  type AlertCondition,
  type AlertRule,
} from '../../lib/alertRules'
import { getApiErrorMessage } from '../../lib/apiClient'

export interface WatchOption {
  stock_code: string
  stock_name?: string | null
}

export function AlertRuleModal({
  open,
  mode,
  rule,
  watchlist,
  initialSymbol,
  onCancel,
  onSaved,
}: {
  open: boolean
  mode: 'create' | 'edit'
  rule?: AlertRule | null
  watchlist?: WatchOption[]
  initialSymbol?: string | null
  onCancel: () => void
  onSaved: (rule: AlertRule, mode: 'create' | 'edit') => void
}) {
  const datafeed = useMemo(() => createVeWealthDatafeed(), [])
  const watchlistRef = useRef<WatchOption[]>(watchlist || [])
  watchlistRef.current = watchlist || []

  const [symbol, setSymbol] = useState('')
  const [stockName, setStockName] = useState('')
  const [symbolInput, setSymbolInput] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [searchResults, setSearchResults] = useState<StockSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [fallbackPrice, setFallbackPrice] = useState<number | null>(null)

  const [condition, setCondition] = useState<AlertCondition>('price_above')
  const [threshold, setThreshold] = useState<number | null>(null)
  const [timeframe, setTimeframe] = useState('daily')
  const [note, setNote] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<{ symbol?: string; threshold?: string }>({})

  // 每次打开时按模式初始化
  useEffect(() => {
    if (!open) return
    setErrors({})
    setSearchKeyword('')
    setSearchResults([])
    setFallbackPrice(null)
    if (mode === 'edit' && rule) {
      setSymbol(rule.stock_code)
      setStockName(rule.stock_name || '')
      setSymbolInput(`${rule.stock_name || rule.stock_code} (${rule.stock_code})`)
      setCondition(rule.condition)
      setThreshold(
        rule.threshold ?? (conditionThresholdKind(rule.condition) === 'density' ? 0.7 : null),
      )
      setTimeframe(rule.timeframe || 'daily')
      setNote(rule.note || '')
      setEnabled(rule.enabled)
    } else {
      const code = initialSymbol && /^\d{6}$/.test(initialSymbol) ? initialSymbol : ''
      const match = code ? watchlistRef.current.find((w) => w.stock_code === code) : undefined
      setSymbol(code)
      setStockName(match?.stock_name || '')
      setSymbolInput(code ? `${match?.stock_name || code} (${code})` : '')
      setCondition('price_above')
      setThreshold(null)
      setTimeframe('daily')
      setNote('')
      setEnabled(true)
    }
  }, [open, mode, rule, initialSymbol])

  // 搜索股票（防抖）
  useEffect(() => {
    if (!open || mode === 'edit') return
    const kw = searchKeyword.trim()
    if (!kw) {
      setSearchResults([])
      setSearching(false)
      return
    }
    let active = true
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const results = await datafeed.searchSymbols(kw)
        if (active) setSearchResults(results.slice(0, 8))
      } catch {
        if (active) setSearchResults([])
      } finally {
        if (active) setSearching(false)
      }
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [searchKeyword, open, mode, datafeed])

  // 选中/输入代码后补齐名称与参考价
  useEffect(() => {
    if (!symbol) return
    const match = searchResults.find((r) => r.code === symbol)
    const wl = watchlistRef.current.find((w) => w.stock_code === symbol)
    if (!stockName) {
      const name = match?.name || wl?.stock_name || ''
      if (name) setStockName(name)
    }
    if (fallbackPrice == null) {
      const price = match?.current_price
      if (price != null && Number.isFinite(Number(price)) && Number(price) > 0) {
        setFallbackPrice(Number(price))
      }
    }
  }, [symbol, searchResults, stockName, fallbackPrice])

  const quotes = useQuotes(symbol ? [symbol] : [], 15000)
  const quote = symbol ? quotes[symbol] : undefined
  const quotePrice = Number(quote?.price)
  const currentPrice =
    Number.isFinite(quotePrice) && quotePrice > 0
      ? quotePrice
      : fallbackPrice != null && fallbackPrice > 0
        ? fallbackPrice
        : null
  const changePct = Number(quote?.change_pct)
  const hasChange = Number.isFinite(changePct)

  useEffect(() => {
    if (quote?.name && !stockName) {
      setStockName(String(quote.name))
    }
  }, [quote?.name, stockName])

  const pickerOptions = useMemo(() => {
    if (mode === 'edit') return []
    const options: Array<{ value: string; label: ReactNode }> = []
    const seen = new Set<string>()
    const push = (code: string, name?: string | null, price?: number | null) => {
      if (!code || seen.has(code)) return
      seen.add(code)
      options.push({
        value: code,
        label: (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">
              <span className="font-medium text-[var(--text-strong)]">{name || code}</span>
              <span className="ml-1.5 font-mono text-[10px] text-[var(--text-dim)]">{code}</span>
            </span>
            {price != null && Number(price) > 0 ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                ¥{Number(price).toFixed(2)}
              </span>
            ) : null}
          </div>
        ),
      })
    }
    if (!searchKeyword.trim()) {
      for (const item of watchlistRef.current.slice(0, 8)) {
        push(item.stock_code, item.stock_name)
      }
    }
    for (const item of searchResults) {
      push(item.code, item.name, item.current_price)
    }
    const raw = symbolInput.trim()
    if (/^\d{6}$/.test(raw) && !seen.has(raw)) {
      push(raw, stockName || raw)
    }
    return options
  }, [mode, searchKeyword, searchResults, symbolInput, stockName])

  const selectSymbol = (code: string, name?: string | null, price?: number | null) => {
    const clean = code.trim()
    const wl = watchlistRef.current.find((w) => w.stock_code === clean)
    const matched = searchResults.find((r) => r.code === clean)
    const resolvedName = name || matched?.name || wl?.stock_name || ''
    setSymbol(clean)
    setStockName(resolvedName)
    setSymbolInput(resolvedName ? `${resolvedName} (${clean})` : clean)
    setSearchKeyword('')
    setSearchResults([])
    setErrors((prev) => ({ ...prev, symbol: undefined }))
    const refPrice = price ?? matched?.current_price
    if (refPrice != null && Number.isFinite(Number(refPrice)) && Number(refPrice) > 0) {
      setFallbackPrice(Number(refPrice))
    } else {
      setFallbackPrice(null)
    }
  }

  const handleConditionChange = (next: AlertCondition) => {
    setCondition(next)
    setErrors((prev) => ({ ...prev, threshold: undefined }))
    if (conditionThresholdKind(next) === 'density') {
      setThreshold((prev) => (prev != null && prev > 0 && prev <= 1 ? prev : 0.7))
    } else {
      setThreshold((prev) => (prev != null && prev > 0 ? prev : null))
    }
  }

  const isDensity = conditionThresholdKind(condition) === 'density'
  const applyPriceOffset = (ratio: number) => {
    if (currentPrice == null) return
    const next = Number((currentPrice * (1 + ratio)).toFixed(2))
    setThreshold(next)
    setErrors((prev) => ({ ...prev, threshold: undefined }))
  }

  const priceOffsets =
    condition === 'price_above'
      ? [
          { ratio: 0, label: '现价' },
          { ratio: 0.03, label: '+3%' },
          { ratio: 0.05, label: '+5%' },
          { ratio: 0.1, label: '+10%' },
        ]
      : [
          { ratio: 0, label: '现价' },
          { ratio: -0.03, label: '-3%' },
          { ratio: -0.05, label: '-5%' },
          { ratio: -0.1, label: '-10%' },
        ]

  const distance = computePriceDistance(condition, threshold, currentPrice)
  const densityThreshold = threshold ?? 0.7
  const previewSentence = describeRuleSentence({
    stockCode: symbol || (mode === 'create' ? symbolInput.trim() : ''),
    stockName,
    condition,
    threshold: threshold ?? undefined,
    timeframe,
  })
  const previewText = !symbol && !(mode === 'create' && symbolInput.trim())
    ? '选择标的后将在这里显示完整规则说明。'
    : !isDensity && threshold == null
      ? '输入目标价格后将在预览中显示触发条件。'
      : previewSentence

  const handleSubmit = async () => {
    const typedCode = /^\d{6}$/.test(symbolInput.trim()) ? symbolInput.trim() : ''
    const code = /^\d{6}$/.test(symbol) ? symbol : typedCode
    const nextErrors: { symbol?: string; threshold?: string } = {}
    if (!code) nextErrors.symbol = '请选择或输入 6 位股票代码'
    if (threshold == null || !Number.isFinite(threshold) || threshold <= 0) {
      nextErrors.threshold = isDensity ? '请设置 GMM 密度阈值（0.5 ~ 0.95）' : '请输入大于 0 的目标价格'
    } else if (isDensity && threshold > 1) {
      nextErrors.threshold = 'GMM 密度阈值不能大于 1'
    }
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    try {
      setSubmitting(true)
      if (mode === 'edit' && rule) {
        const updated = await updateAlertRule(rule.id, {
          stock_name: stockName.trim() || null,
          condition,
          threshold: threshold as number,
          timeframe,
          enabled,
          note: note.trim() || null,
        })
        onSaved(updated, 'edit')
      } else {
        const created = await createAlertRule({
          stock_code: code,
          stock_name: stockName.trim() || null,
          condition,
          threshold: threshold as number,
          timeframe,
          enabled,
          note: note.trim() || null,
        })
        onSaved(created, 'create')
      }
    } catch (err) {
      message.error(getApiErrorMessage(err, mode === 'edit' ? '保存修改失败' : '创建预警规则失败'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={mode === 'edit' ? `编辑预警规则${rule?.stock_name ? ` · ${rule.stock_name}` : ''}` : '新建预警规则'}
      open={open}
      onCancel={onCancel}
      onOk={() => void handleSubmit()}
      okText={mode === 'edit' ? '保存修改' : '创建规则'}
      confirmLoading={submitting}
      destroyOnClose
      width={620}
    >
      <div className="space-y-4">
        {/* 标的 */}
        <div className="space-y-1.5">
          <label className="ve-field-label" htmlFor="alert-symbol-picker">预警标的</label>
          {mode === 'edit' ? (
            <div className="flex items-center justify-between rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
              <span className="text-sm font-medium text-[var(--text-strong)]">
                {stockName || symbol}
                <span className="ml-2 font-mono text-[11px] text-[var(--text-dim)]">{symbol}</span>
              </span>
              <span className="text-[11px] text-[var(--text-dim)]">标的不可修改</span>
            </div>
          ) : (
            <>
              <AutoComplete
                id="alert-symbol-picker"
                className="w-full"
                value={symbolInput}
                options={pickerOptions}
                onSearch={(value) => {
                  setSymbolInput(value)
                  setSearchKeyword(value)
                  const raw = value.trim()
                  if (/^\d{6}$/.test(raw)) {
                    if (raw !== symbol) {
                      setSymbol(raw)
                      setStockName('')
                      setFallbackPrice(null)
                    }
                    setErrors((prev) => ({ ...prev, symbol: undefined }))
                  } else if (symbol && raw !== `${stockName} (${symbol})`) {
                    setSymbol('')
                    setStockName('')
                    setFallbackPrice(null)
                  }
                }}
                onSelect={(value) => {
                  const code = String(value)
                  const matched = searchResults.find((r) => r.code === code)
                  const wl = watchlistRef.current.find((w) => w.stock_code === code)
                  selectSymbol(code, matched?.name || wl?.stock_name || stockName, matched?.current_price)
                }}
                onChange={(value) => {
                  // 选中下拉项时 onChange 也会收到代码，这里统一格式化为「名称 (代码)」
                  const text = String(value ?? '')
                  if (/^\d{6}$/.test(text)) {
                    const matched = searchResults.find((r) => r.code === text)
                    const wl = watchlistRef.current.find((w) => w.stock_code === text)
                    if (matched || wl) {
                      selectSymbol(text, matched?.name || wl?.stock_name, matched?.current_price)
                      return
                    }
                  }
                  setSymbolInput(text)
                  if (!text.trim()) {
                    setSymbol('')
                    setStockName('')
                    setFallbackPrice(null)
                  }
                }}
                placeholder="输入代码或名称搜索，如 600519 / 茅台"
                allowClear
              >
                <Input
                  aria-invalid={Boolean(errors.symbol)}
                  prefix={
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                  }
                />
              </AutoComplete>
              {searching ? <p className="text-[11px] text-[var(--text-dim)]">正在搜索股票…</p> : null}
              {!symbol && (watchlist || []).length > 0 && !symbolInput ? (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(watchlist || []).slice(0, 6).map((item) => (
                    <button
                      key={item.stock_code}
                      type="button"
                      className="ve-info-pill transition-colors hover:border-[var(--brand-line)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand-strong)]"
                      onClick={() => selectSymbol(item.stock_code, item.stock_name)}
                    >
                      {item.stock_name || item.stock_code}
                    </button>
                  ))}
                </div>
              ) : null}
              {errors.symbol ? <p className="text-[11px] text-[var(--danger)]">{errors.symbol}</p> : null}
            </>
          )}

          {symbol ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
              <span>
                现价：
                {currentPrice != null ? (
                  <span className="font-semibold tabular-nums text-[var(--text-strong)]">¥{currentPrice.toFixed(2)}</span>
                ) : (
                  '等待行情'
                )}
              </span>
              {hasChange ? (
                <span className={changePct > 0 ? 'text-[var(--up)]' : changePct < 0 ? 'text-[var(--down)]' : 'text-[var(--text-dim)]'}>
                  {changePct > 0 ? '+' : ''}{changePct.toFixed(2)}%
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* 条件 */}
        <div className="space-y-1.5">
          <span className="ve-field-label">触发条件</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ALERT_CONDITIONS.map((item) => (
              <label key={item.value} className="ve-choice-card">
                <input
                  type="radio"
                  name="alert-condition"
                  value={item.value}
                  checked={condition === item.value}
                  onChange={() => handleConditionChange(item.value)}
                />
                <span className="text-xs font-semibold text-[var(--text-strong)]">{item.label}</span>
                <span className="text-[11px] leading-4 text-[var(--text-muted)]">{item.hint}</span>
              </label>
            ))}
          </div>
        </div>

        {/* 阈值 */}
        <div className="space-y-1.5">
          <label className="ve-field-label" htmlFor="alert-threshold-input">
            {isDensity ? 'GMM 密度阈值' : condition === 'price_above' ? '目标价格（上破触发）' : '目标价格（下破触发）'}
          </label>
          {isDensity ? (
            <div className="space-y-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-muted)]">
                  {condition === 'gmm_buy'
                    ? `触发线：GMM 密度 ≤ ${Math.round((1 - densityThreshold) * 100)}%`
                    : `触发线：GMM 密度 ≥ ${Math.round(densityThreshold * 100)}%`}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[var(--text-strong)]">
                  阈值 {Math.round(densityThreshold * 100)}%
                </span>
              </div>
              <Slider
                min={0.5}
                max={0.95}
                step={0.01}
                value={densityThreshold}
                onChange={(value) => {
                  setThreshold(Number(value))
                  setErrors((prev) => ({ ...prev, threshold: undefined }))
                }}
                tooltip={{ formatter: (value) => `${Math.round(Number(value ?? 0) * 100)}%` }}
              />
              <p className="text-[11px] leading-4 text-[var(--text-dim)]">
                阈值越高越严格；买入区使用 1 − 阈值作为密度上限，卖出区直接使用阈值作为密度下限。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <InputNumber
                id="alert-threshold-input"
                className="w-full"
                min={0.01}
                step={0.01}
                precision={2}
                prefix="¥"
                value={threshold}
                status={errors.threshold ? 'error' : undefined}
                onChange={(value) => {
                  setThreshold(value == null ? null : Number(value))
                  setErrors((prev) => ({ ...prev, threshold: undefined }))
                }}
                placeholder="输入目标价"
              />
              {currentPrice != null ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {priceOffsets.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="ve-tab-button border border-[var(--border-subtle)] bg-[var(--panel)] px-2 py-1 text-[11px]"
                      onClick={() => applyPriceOffset(item.ratio)}
                    >
                      {item.label}
                      {item.ratio !== 0 ? ` (¥${(currentPrice * (1 + item.ratio)).toFixed(2)})` : ` (¥${currentPrice.toFixed(2)})`}
                    </button>
                  ))}
                </div>
              ) : null}
              {distance && threshold != null ? (
                <p className={`text-[11px] ${distance.triggered ? 'text-[var(--up)]' : distance.near ? 'text-[var(--warn-text)]' : 'text-[var(--text-dim)]'}`}>
                  按现价 ¥{currentPrice?.toFixed(2)} 计算：{distance.triggered ? '当前价格已满足该条件' : `${distance.text}（价差 ¥${distance.amount.toFixed(2)}）`}
                </p>
              ) : null}
            </div>
          )}
          {errors.threshold ? <p className="text-[11px] text-[var(--danger)]">{errors.threshold}</p> : null}
        </div>

        {/* 周期 / 启用 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="ve-field-label" htmlFor="alert-timeframe">评估周期</label>
            <Select
              id="alert-timeframe"
              className="w-full"
              value={timeframe}
              onChange={setTimeframe}
              options={ALERT_TIMEFRAMES}
            />
          </div>
          <div>
            <span className="ve-field-label">规则状态</span>
            <div className="flex h-[34px] items-center justify-between rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3">
              <span className="text-xs text-[var(--text-muted)]">{enabled ? '启用（服务端定时评估）' : '暂停（不触发）'}</span>
              <Switch checked={enabled} onChange={setEnabled} />
            </div>
          </div>
        </div>

        {/* 备注 */}
        <div>
          <label className="ve-field-label" htmlFor="alert-note">备注（可选）</label>
          <Input
            id="alert-note"
            value={note}
            maxLength={80}
            onChange={(e) => setNote(e.target.value)}
            placeholder="如：突破前高 / 回踩买入"
            showCount
          />
        </div>

        {/* 实时预览 */}
        <div className="rounded-[var(--radius-control)] border border-[var(--brand-line)] bg-[var(--brand-soft)] px-3 py-2.5">
          <div className="ve-kv-label mb-1">规则预览</div>
          <p className="text-xs leading-5 text-[var(--text-strong)]">{previewText}</p>
          <p className="mt-1 text-[11px] text-[var(--text-dim)]">
            服务端按评估周期定时检查；同一规则 1 小时内不重复触发，触发后通过微信通知（需绑定 OpenID）。
          </p>
        </div>
      </div>
    </Modal>
  )
}
