import { describe, expect, it } from 'vitest'
import axios from 'axios'
import { getApiErrorMessage } from './apiClient'

function axiosError(data: unknown) {
  const err = new axios.AxiosError('bad request')
  err.response = {
    data,
    status: 422,
    statusText: 'Unprocessable Entity',
    headers: {},
    config: {} as never,
  }
  return err
}

describe('getApiErrorMessage', () => {
  it('reads string detail', () => {
    expect(getApiErrorMessage(axiosError({ detail: '股票代码错误' }), 'fallback')).toBe('股票代码错误')
  })

  it('formats FastAPI 422 validation arrays into strings', () => {
    const message = getApiErrorMessage(
      axiosError({
        detail: [
          { loc: ['body', 'threshold'], msg: 'Input should be greater than 0', type: 'greater_than' },
          { loc: ['body', 'stock_code'], msg: 'String should match pattern', type: 'string_pattern_mismatch' },
        ],
      }),
      'fallback',
    )
    expect(typeof message).toBe('string')
    expect(message).toContain('body.threshold: Input should be greater than 0')
    expect(message).toContain('body.stock_code: String should match pattern')
  })

  it('falls back for unknown error payloads', () => {
    expect(getApiErrorMessage(axiosError({ detail: { unexpected: true } }), 'fallback')).toBe('fallback')
    expect(getApiErrorMessage(new Error('x'), 'fallback')).toBe('fallback')
  })
})
