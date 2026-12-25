import { useEffect, useRef, useState, type RefObject } from 'react'

/** Whether an element is on show: not in a tab that is put away, nor in a side area that is folded. */
export function useSeen(): readonly [RefObject<HTMLDivElement | null>, boolean] {
  const element = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (element.current === null) return undefined
    const observer = new IntersectionObserver(entries =>
      setSeen(entries.at(-1)?.isIntersecting === true),
    )
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  return [element, seen]
}
