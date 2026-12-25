import type { ThemeMode } from '../lib/theme'

export interface ChartPalette {
  background: string
  text: string
  grid: string
  border: string
  crosshair: string
  up: string
  down: string
  upBorder: string
  downBorder: string
  volumeUp: string
  volumeDown: string
  vpBar: string
  poc: string
  gmm: string
  gmmLabelBg: string
  gmmText: string
  badgeBg: string
  badgeText: string
  buy: string
  sell: string
  warn: string
  panel: string
  textStrong: string
  band90: string
  band70: string
}

const LIGHT: ChartPalette = {
  background: 'transparent',
  text: '#64748b',
  grid: 'rgba(15, 23, 42, 0.055)',
  border: 'rgba(15, 23, 42, 0.1)',
  crosshair: '#94a3b8',
  up: '#d92d2d',
  down: '#0a8f5b',
  upBorder: '#b91c1c',
  downBorder: '#087a4d',
  volumeUp: 'rgba(217, 45, 45, 0.42)',
  volumeDown: 'rgba(10, 143, 91, 0.42)',
  vpBar: 'rgba(15, 118, 110, 0.16)',
  poc: 'rgba(217, 45, 45, 0.55)',
  gmm: '#7c3aed',
  gmmLabelBg: 'rgba(255, 255, 255, 0.9)',
  gmmText: '#6d28d9',
  badgeBg: 'rgba(255, 255, 255, 0.92)',
  badgeText: '#334155',
  buy: '#d92d2d',
  sell: '#0a8f5b',
  warn: '#b45309',
  panel: '#ffffff',
  textStrong: '#0b1220',
  band90: 'rgba(251, 191, 36, 0.32)',
  band70: 'rgba(34, 211, 238, 0.32)',
}

const DARK: ChartPalette = {
  background: 'transparent',
  text: '#8494ab',
  grid: 'rgba(148, 163, 184, 0.08)',
  border: 'rgba(148, 163, 184, 0.14)',
  crosshair: '#64748b',
  up: '#f6465d',
  down: '#0ecb81',
  upBorder: '#ff5c72',
  downBorder: '#14d68f',
  volumeUp: 'rgba(246, 70, 93, 0.42)',
  volumeDown: 'rgba(14, 203, 129, 0.42)',
  vpBar: 'rgba(45, 212, 191, 0.15)',
  poc: 'rgba(246, 70, 93, 0.58)',
  gmm: '#a78bfa',
  gmmLabelBg: 'rgba(10, 16, 26, 0.92)',
  gmmText: '#e9d5ff',
  badgeBg: 'rgba(10, 16, 26, 0.92)',
  badgeText: '#e2e8f0',
  buy: '#f6465d',
  sell: '#0ecb81',
  warn: '#fbbf24',
  panel: '#0d1420',
  textStrong: '#f1f5f9',
  band90: 'rgba(251, 191, 36, 0.26)',
  band70: 'rgba(34, 211, 238, 0.26)',
}

export function getChartPalette(theme: ThemeMode): ChartPalette {
  return theme === 'dark' ? DARK : LIGHT
}
