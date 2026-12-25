export function LoadingHint({ text }: { text: string }) {
  return (
    <div className="ve-subpanel text-sm text-[var(--text-dim)]">
      {text}
    </div>
  )
}
