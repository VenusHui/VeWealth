'use client'

import { ConfigProvider, theme as antdTheme, type ThemeConfig } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { getStoredTheme, THEME_EVENT, type ThemeMode } from '../lib/theme'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

const FONT_FAMILY =
  "'Inter', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Microsoft YaHei', system-ui, sans-serif"

function buildTheme(mode: ThemeMode): ThemeConfig {
  const dark = mode === 'dark'
  return {
    algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: dark ? '#2dd4bf' : '#0f766e',
      colorInfo: dark ? '#2dd4bf' : '#0f766e',
      colorSuccess: dark ? '#0ecb81' : '#0a8f5b',
      colorWarning: dark ? '#fbbf24' : '#b45309',
      colorError: dark ? '#f6465d' : '#b91c1c',
      colorBgBase: dark ? '#070b12' : '#f3f5f8',
      colorBgContainer: dark ? '#0d1420' : '#ffffff',
      colorBgElevated: dark ? '#111a2a' : '#ffffff',
      colorBgLayout: dark ? '#070b12' : '#f3f5f8',
      colorBgMask: dark ? 'rgba(2, 6, 12, 0.68)' : 'rgba(15, 23, 42, 0.42)',
      colorText: dark ? '#c3cfdf' : '#334155',
      colorTextHeading: dark ? '#f1f5f9' : '#0b1220',
      colorTextSecondary: dark ? '#93a3ba' : '#52607a',
      colorTextTertiary: dark ? '#8494ab' : '#64748b',
      colorTextLightSolid: dark ? '#042f2e' : '#ffffff',
      colorBorder: dark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(15, 23, 42, 0.13)',
      colorBorderSecondary: dark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(15, 23, 42, 0.07)',
      colorFillAlter: dark ? '#0a111c' : '#f7f9fc',
      colorFillSecondary: dark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(15, 23, 42, 0.05)',
      borderRadius: 8,
      borderRadiusLG: 12,
      borderRadiusSM: 6,
      controlHeight: 34,
      fontSize: 13,
      fontFamily: FONT_FAMILY,
      wireframe: false,
    },
    components: {
      Table: {
        headerBg: dark ? '#0a111c' : '#f7f9fc',
        headerColor: dark ? '#8494ab' : '#64748b',
        rowHoverBg: dark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.045)',
        borderColor: dark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(15, 23, 42, 0.07)',
        headerSplitColor: 'transparent',
        cellPaddingBlockSM: 7,
        cellPaddingInlineSM: 10,
        cellFontSizeSM: 13,
      },
      Modal: {
        contentBg: dark ? '#0d1420' : '#ffffff',
        headerBg: dark ? '#0d1420' : '#ffffff',
      },
      Card: {
        colorBgContainer: dark ? '#0d1420' : '#ffffff',
      },
      Segmented: {
        trackBg: dark ? '#0a111c' : '#f7f9fc',
        itemSelectedBg: dark ? '#111a2a' : '#ffffff',
        itemColor: dark ? '#93a3ba' : '#52607a',
        itemSelectedColor: dark ? '#f1f5f9' : '#0b1220',
      },
      Tooltip: {
        colorBgSpotlight: dark ? '#1c2839' : '#0b1220',
      },
      Drawer: {
        colorBgElevated: dark ? '#0d1420' : '#ffffff',
      },
    },
  }
}

export default function AntdThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('light')

  useIsomorphicLayoutEffect(() => {
    const initial: ThemeMode =
      document.documentElement.dataset.theme === 'dark' ? 'dark' : getStoredTheme()
    setMode(initial)
    const onExternal = (event: Event) => {
      const detail = (event as CustomEvent<ThemeMode>).detail
      if (detail === 'light' || detail === 'dark') setMode(detail)
    }
    window.addEventListener(THEME_EVENT, onExternal)
    return () => window.removeEventListener(THEME_EVENT, onExternal)
  }, [])

  const themeConfig = useMemo(() => buildTheme(mode), [mode])

  return (
    <ConfigProvider locale={zhCN} theme={themeConfig}>
      {children}
    </ConfigProvider>
  )
}
