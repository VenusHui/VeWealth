export function buildSparklinePoints(
  values: number[],
  width = 72,
  height = 22,
): { points: string; rising: boolean } | null {
  if (!values || values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const stepX = width / (values.length - 1)
  const points = values
    .map((value, index) => {
      const x = index * stepX
      const y = height - ((value - min) / range) * height
      return `${x.toFixed(2)},${y.toFixed(2)}`
    })
    .join(' ')
  return { points, rising: values[values.length - 1] >= values[0] }
}
