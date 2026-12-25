import { describe, it, expect } from 'vitest'
import { formatRelativeTime, parseSymbolList } from './format'

describe('formatRelativeTime', () => {
  const now = new Date('2026-12-25T12:00:00Z')

  it('handles empty and invalid values', () => {
    expect(formatRelativeTime(null, now)).toBe('—')
    expect(formatRelativeTime('not-a-date', now)).toBe('—')
  })

  it('formats recent timestamps', () => {
    expect(formatRelativeTime('2026-12-25T11:59:40Z', now)).toBe('刚刚')
    expect(formatRelativeTime('2026-12-25T11:45:00Z', now)).toBe('15 分钟前')
    expect(formatRelativeTime('2026-12-25T09:00:00Z', now)).toBe('3 小时前')
    expect(formatRelativeTime('2026-12-23T12:00:00Z', now)).toBe('2 天前')
  })

  it('falls back to locale string after 7 days', () => {
    const text = formatRelativeTime('2026-12-01T12:00:00Z', now)
    expect(text).not.toBe('—')
    expect(text).not.toContain('天前')
  })
})

describe('parseSymbolList', () => {
  it('splits and dedupes codes', () => {
    expect(parseSymbolList('000001, 600519；000001\n300750')).toEqual(['000001', '600519', '300750'])
    expect(parseSymbolList('  ')).toEqual([])
  })
})
