import { useSizeFactor } from '@omne-harness/ui-kit'
import { useMemo } from 'react'

const STANDARD = 32

/** The height of a control at the size step in force: the rows are as high, and where each stands is counted by it. */
export function useRowHeight(): number {
  const factor = useSizeFactor()
  return useMemo(() => {
    const height = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--omne-control-height'),
    )
    return Number.isFinite(height) && height > 0 ? height : STANDARD * factor
  }, [factor])
}
