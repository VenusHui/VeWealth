import { describe, expect, it } from 'vitest'
import {
  DEFAULT_STUDY_SPECS,
  GMM_DEFAULT_MAX_COMPONENTS,
  GMM_DEFAULT_THRESHOLD,
  MA_DEFAULT_PERIODS,
  VOLUME_PROFILE_DEFAULT_BINS,
  getStudyParamNumber,
} from './registry'

describe('study registry', () => {
  it('exposes the canonical study ids and defaults shared with backend', () => {
    expect(DEFAULT_STUDY_SPECS.map((s) => s.id)).toEqual([
      'ma',
      'vwap',
      'volume_profile',
      'gmm',
      'cyq',
    ])
    const gmm = DEFAULT_STUDY_SPECS.find((s) => s.id === 'gmm')
    expect(getStudyParamNumber(gmm, 'threshold', 0)).toBe(GMM_DEFAULT_THRESHOLD)
    expect(getStudyParamNumber(gmm, 'max_components', 0)).toBe(GMM_DEFAULT_MAX_COMPONENTS)
    const ma = DEFAULT_STUDY_SPECS.find((s) => s.id === 'ma')
    expect(ma?.params.find((p) => p.key === 'periods')?.default).toEqual(MA_DEFAULT_PERIODS)
    const vp = DEFAULT_STUDY_SPECS.find((s) => s.id === 'volume_profile')
    expect(getStudyParamNumber(vp, 'bins', 0)).toBe(VOLUME_PROFILE_DEFAULT_BINS)
  })

  it('falls back when param or spec is missing', () => {
    expect(getStudyParamNumber(undefined, 'threshold', 0.42)).toBe(0.42)
  })
})
