import { Suspense } from 'react'
import DepthContent from './DepthContent'

export default function DepthPage() {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center text-sm text-[var(--text-dim)]">加载中...</div>}>
      <DepthContent />
    </Suspense>
  )
}
