import { useEffect, useRef, type RefObject } from 'react'
import { useReducedMotion } from '../motion/motion.ts'

export const LINE_WRITTEN = {
  duration: 900,
  easing: 'cubic-bezier(0.25, 0.4, 0.3, 1)',
} as const

const written = new Set<string>()

export function useWritten(name: string, asked: boolean): RefObject<HTMLDivElement | null> {
  const plot = useRef<HTMLDivElement>(null)
  const still = useReducedMotion()
  useEffect(() => {
    if (!asked || written.has(name)) return
    written.add(name)
    if (still) return
    for (const line of plot.current?.querySelectorAll<SVGPathElement>('.recharts-line-curve') ??
      []) {
      const length = line.getTotalLength?.() ?? 0
      if (length > 0)
        line.animate(
          [
            { strokeDasharray: `${length} ${length}`, strokeDashoffset: length },
            { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 },
          ],
          LINE_WRITTEN,
        )
    }
  }, [asked, name, still])
  return plot
}
