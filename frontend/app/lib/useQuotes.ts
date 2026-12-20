'use client'

import { useEffect, useMemo, useState } from 'react'
import { pickQuotes, subscribeQuotes, type Quote } from './quoteStore'

/** 订阅一组代码的实时行情；多组件共享同一个底层轮询/SSE。 */
export function useQuotes(codes: string[], intervalMs = 15000): Record<string, Quote> {
  const key = useMemo(
    () => Array.from(new Set(codes.map((c) => String(c).trim()).filter(Boolean))).sort().join(','),
    [codes],
  )
  const [quotes, setQuotes] = useState<Record<string, Quote>>(() => (key ? pickQuotes(key.split(',')) : {}))

  useEffect(() => {
    if (!key) {
      setQuotes({})
      return
    }
    return subscribeQuotes(key.split(','), setQuotes, { intervalMs })
  }, [key, intervalMs])

  return quotes
}
