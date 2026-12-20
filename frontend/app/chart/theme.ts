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
  grid: 'rgba(226,232,240,0.5)',
  border: 'rgba(226,232,240,0.8)',
  crosshair: '#94a3b8',
  up: '#d92d2d',
  down: '#0f9d58',
  upBorder: '#b91c1c',
  downBorder: '#15803d',
  volumeUp: 'rgba(217,45,45,0.45)',
  volumeDown: 'rgba(15,157,88,0.45)',
  vpBar: 'rgba(15,118,110,0.16)',
  poc: 'rgba(217,45,45,0.55)',
  gmm: '#9333ea',
  gmmLabelBg: 'rgba(255,255,255,0.88)',
  gmmText: '#7e22ce',
  badgeBg: 'rgba(255,255,255,0.9)',
  badgeText: '#334155',
  buy: '#d92d2d',
  sell: '#0b8043',
  warn: '#b45309',
  panel: '#ffffff',
  textStrong: '#0f172a',
  band90: 'rgba(251,191,36,0.35)',
  band70: 'rgba(34,211,238,0.35)',
}

const DARK: ChartPalette = {
  background: 'transparent',
  text: '#94a3b8',
  grid: 'rgba(148,163,184,0.12)',
  border: 'rgba(148,163,184,0.2)',
  crosshair: '#64748b',
  up: '#f87171',
  down: '#34d399',
  upBorder: '#ef4444',
  downBorder: '#10b981',
  volumeUp: 'rgba(248,113,113,0.45)',
  volumeDown: 'rgba(52,211,153,0.45)',
  vpBar: 'rgba(45,212,191,0.16)',
  poc: 'rgba(248,113,113,0.6)',
  gmm: '#c084fc',
  gmmLabelBg: 'rgba(15,23,42,0.9)',
  gmmText: '#e9d5ff',
  badgeBg: 'rgba(15,23,42,0.9)',
  badgeText: '#e2e8f0',
  buy: '#f87171',
  sell: '#34d399',
  warn: '#fbbf24',
  panel: '#111a2e',
  textStrong: '#e2e8f0',
  band90: 'rgba(251,191,36,0.25)',
  band70: 'rgba(34,211,238,0.25)',
}

export function getChartPalette(theme: ThemeMode): ChartPalette {
  return theme === 'dark' ? DARK : LIGHT
}
