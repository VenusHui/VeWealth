import { afterEach, describe, expect, it } from 'vitest'
import {
  getCachedQuote,
  mergeQuotes,
  pickQuotes,
  resetQuoteStoreForTests,
} from './quoteStore'

describe('quoteStore helpers', () => {
  afterEach(() => resetQuoteStoreForTests())

  it('merges quotes while preserving previous fields', () => {
    const merged = mergeQuotes(
      { '000001': { name: '平安银行', price: 10 } },
      { '000001': { price: 10.5 }, '600519': { name: '贵州茅台', price: 1500 } },
    )
    expect(merged['000001']).toEqual({ name: '平安银行', price: 10.5 })
    expect(merged['600519'].price).toBe(1500)
  })

  it('returns empty snapshots when cache is cold', () => {
    expect(pickQuotes(['000001'])).toEqual({})
    expect(getCachedQuote('000001')).toBeUndefined()
  })
})
