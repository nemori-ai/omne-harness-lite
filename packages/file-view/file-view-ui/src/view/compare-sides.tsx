import { useSizeFactor } from '@omne-harness/ui-kit'
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'

const BESIDE_FROM = 768

/** Whether two can stand beside each other here. */
export function useIsWide(): readonly [RefObject<HTMLDivElement | null>, boolean] {
  const place = useRef<HTMLDivElement>(null)
  const [isWide, setWide] = useState(false)
  const factor = useSizeFactor()
  useEffect(() => {
    if (place.current === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      if (width > 0) setWide(width >= BESIDE_FROM * factor)
    })
    observer.observe(place.current)
    return () => observer.disconnect()
  }, [factor])
  return [place, isWide]
}

function Side({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  const id = useId()
  return (
    <section className="omne-compare-side" aria-labelledby={id}>
      <h5 id={id}>{label}</h5>
      {children}
    </section>
  )
}

/** Two versions, each drawn by itself, beside each other where there is room. Null is one that is not there. */
export function CompareSides({ before, after }: Readonly<{ before: ReactNode; after: ReactNode }>) {
  const [place, isWide] = useIsWide()
  return (
    <div ref={place} className="omne-compare-apart" data-beside={isWide || undefined}>
      <Side label="之前">{before ?? <p role="status">之前没有</p>}</Side>
      <Side label="之后">{after ?? <p role="status">已删除</p>}</Side>
    </div>
  )
}
