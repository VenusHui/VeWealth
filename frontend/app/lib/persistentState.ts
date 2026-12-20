'use client'

import { useCallback, useEffect, useState } from 'react'

/**
 * 与 localStorage 同步的状态（工作区布局 / 表格偏好）。
 * SSR 阶段使用 initial，挂载后从本地存储恢复。
 */
export function usePersistentState<T>(
  key: string,
  initial: T,
): [T, (next: T | ((prev: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial)
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw != null) setValue(JSON.parse(raw) as T)
    } catch {
      /* ignore malformed storage */
    }
    setHydrated(true)
  }, [key])

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
        try {
          window.localStorage.setItem(key, JSON.stringify(resolved))
        } catch {
          /* ignore quota errors */
        }
        return resolved
      })
    },
    [key],
  )

  return [value, update, hydrated]
}
