'use client'

import { buildSparklinePoints } from '../lib/sparkline'

export { buildSparklinePoints }


export default function Sparkline({
  values,
  width = 72,
  height = 22,
}: {
  values?: number[] | null
  width?: number
  height?: number
}) {
  const built = buildSparklinePoints(values || [], width, height)
  if (!built) return <span className="text-[var(--text-dim)]">—</span>
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline
        fill="none"
        stroke={built.rising ? 'var(--up)' : 'var(--down)'}
        strokeWidth="1.3"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={built.points}
      />
    </svg>
  )
}
