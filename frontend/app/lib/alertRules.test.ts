import { describe, it, expect } from 'vitest'
import {
  computePriceDistance,
  describeCondition,
  describeRuleSentence,
  nextThresholdForCondition,
  timeframeLabel,
} from './alertRules'

describe('alert rule descriptions', () => {
  it('formats timeframes', () => {
    expect(timeframeLabel('5min')).toBe('5 分钟')
    expect(timeframeLabel('daily')).toBe('日线')
    expect(timeframeLabel('custom')).toBe('custom')
  })

  it('describes conditions with threshold semantics', () => {
    expect(describeCondition('price_above', 1800)).toBe('最新价 ≥ ¥1800.00')
    expect(describeCondition('price_below', 12.5)).toBe('最新价 ≤ ¥12.50')
    expect(describeCondition('gmm_buy', 0.7)).toBe('GMM 密度 ≤ 30%（买入区）')
    expect(describeCondition('gmm_sell', 0.7)).toBe('GMM 密度 ≥ 70%（卖出区）')
  })

  it('builds a preview sentence', () => {
    expect(
      describeRuleSentence({
        stockCode: '600519',
        stockName: '贵州茅台',
        condition: 'price_above',
        threshold: 1800,
        timeframe: 'daily',
      }),
    ).toBe('当 贵州茅台(600519) 在日线周期满足「最新价 ≥ ¥1800.00」时，通过微信提醒我。')
  })
})

describe('computePriceDistance', () => {
  it('returns null for non-price rules or missing quotes', () => {
    expect(computePriceDistance('gmm_buy', 0.7, 100)).toBeNull()
    expect(computePriceDistance('price_above', 100, null)).toBeNull()
    expect(computePriceDistance('price_above', 0, 100)).toBeNull()
  })

  it('detects triggered price rules', () => {
    const above = computePriceDistance('price_above', 100, 105)
    expect(above?.triggered).toBe(true)
    expect(above?.text).toBe('已达触发条件')
    const below = computePriceDistance('price_below', 100, 95)
    expect(below?.triggered).toBe(true)
  })

  it('computes distance and near flag', () => {
    const near = computePriceDistance('price_above', 102, 100)
    expect(near?.triggered).toBe(false)
    expect(near?.near).toBe(true)
    expect(near?.text).toBe('距触发 2.00%')
    const far = computePriceDistance('price_below', 80, 100)
    expect(far?.near).toBe(false)
    expect(far?.text).toBe('距触发 20.00%')
  })
})

describe('nextThresholdForCondition', () => {
  it('clears a density threshold when switching to price conditions', () => {
    expect(nextThresholdForCondition('price_above', 0.7)).toBeNull()
    expect(nextThresholdForCondition('price_below', 1)).toBeNull()
    expect(nextThresholdForCondition('price_above', 1680)).toBe(1680)
  })

  it('keeps or seeds a density threshold when switching to GMM conditions', () => {
    expect(nextThresholdForCondition('gmm_buy', 0.6)).toBe(0.6)
    expect(nextThresholdForCondition('gmm_sell', null)).toBe(0.7)
    expect(nextThresholdForCondition('gmm_buy', 1680)).toBe(0.7)
  })
})
