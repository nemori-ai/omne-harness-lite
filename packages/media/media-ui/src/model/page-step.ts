/** The page a paging key leads to, kept inside the first and the last page. */
export function pageStep(at: number, count: number, key: string): number {
  const last = Math.max(0, count - 1)
  const current = Math.max(0, Math.min(last, at))
  if (key === 'Home') return 0
  if (key === 'End') return last
  if (key === 'ArrowRight' || key === 'PageDown') return Math.min(last, current + 1)
  if (key === 'ArrowLeft' || key === 'PageUp') return Math.max(0, current - 1)
  return current
}

export const PAGING_KEYS: readonly string[] = [
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]
