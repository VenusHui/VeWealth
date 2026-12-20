import { describe, expect, it } from 'vitest'
import { buildSparklinePoints } from './sparkline'

describe('buildSparklinePoints', () => {
  it('returns null for insufficient data', () => {
    expect(buildSparklinePoints([])).toBeNull()
    expect(buildSparklinePoints([1])).toBeNull()
  })

  it('maps prices into SVG coordinates and detects direction', () => {
    const rising = buildSparklinePoints([10, 12], 10, 10)
    expect(rising?.rising).toBe(true)
    expect(rising?.points).toBe('0.00,10.00 10.00,0.00')
    const falling = buildSparklinePoints([12, 10], 10, 10)
    expect(falling?.rising).toBe(false)
    expect(falling?.points).toBe('0.00,0.00 10.00,10.00')
  })
})
