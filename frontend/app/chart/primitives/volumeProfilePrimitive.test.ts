import { describe, expect, it } from 'vitest'
import { computeGmmSignal } from './volumeProfilePrimitive'

const gmm = {
  peaks: [{ price: 10, volume: 100, width: 0.5, weight: 1 }],
  curve: [
    { price: 9, fitVolume: 10 },
    { price: 10, fitVolume: 100 },
    { price: 11, fitVolume: 10 },
  ],
}

describe('computeGmmSignal', () => {
  it('returns sell when density at current price is above threshold', () => {
    const signal = computeGmmSignal(gmm, 0.7, 10)
    expect(signal.signal).toBe('sell')
    expect(signal.sellLine).toBe(10)
    expect(signal.density).toBeCloseTo(1)
  })

  it('returns buy when density is below 1 - threshold', () => {
    const signal = computeGmmSignal(gmm, 0.7, 9)
    expect(signal.signal).toBe('buy')
    expect(signal.buyLine).toBe(11)
  })

  it('returns neutral or null safely for missing data', () => {
    expect(computeGmmSignal(null, 0.7, 10).signal).toBeNull()
    expect(computeGmmSignal(gmm, 0.7, 9.5).signal).toBe('neutral')
  })
})
