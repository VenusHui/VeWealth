'use client'

import { useCallback, useEffect, useState } from 'react'
import { applyTheme, getStoredTheme, THEME_EVENT, type ThemeMode } from './theme'

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>('light')

  useEffect(() => {
    const initial = getStoredTheme()
    setThemeState(initial)
    applyTheme(initial)
    const onExternal = (event: Event) => {
      const detail = (event as CustomEvent<ThemeMode>).detail
      if (detail === 'light' || detail === 'dark') setThemeState(detail)
    }
    window.addEventListener(THEME_EVENT, onExternal)
    return () => window.removeEventListener(THEME_EVENT, onExternal)
  }, [])

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode)
    applyTheme(mode)
  }, [])

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      return next
    })
  }, [])

  return { theme, setTheme, toggleTheme }
}
