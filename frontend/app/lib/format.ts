/** 通用展示格式化工具（纯函数，便于单测）。 */

/** 将时间戳格式化为「刚刚 / N 分钟前 / N 小时前 / N 天前」，超过 7 天回退完整时间。 */
export function formatRelativeTime(value?: string | null, now: Date = new Date()): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const diff = now.getTime() - date.getTime()
  if (diff < 0) return date.toLocaleString()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} 天前`
  return date.toLocaleString()
}

/** 解析用户输入的逗号 / 空格 / 换行分隔股票代码，去重并保持顺序。 */
export function parseSymbolList(input: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of input.split(/[\s,，;；]+/)) {
    const code = raw.trim()
    if (!code || seen.has(code)) continue
    seen.add(code)
    result.push(code)
  }
  return result
}
