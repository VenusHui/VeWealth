'use client'

import { Tooltip } from 'antd'
import { useTheme } from '../lib/useTheme'

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()
  return (
    <Tooltip title={theme === 'dark' ? '切换到浅色主题' : '切换到暗色终端主题'}>
      <button
        type="button"
        onClick={toggleTheme}
        className="ve-button-secondary whitespace-nowrap px-3 py-2 text-sm"
        aria-label="切换主题"
      >
        {theme === 'dark' ? '☀ 亮色' : '☾ 暗色'}
      </button>
    </Tooltip>
  )
}
