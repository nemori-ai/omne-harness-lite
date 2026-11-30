import { useEffect, useEffectEvent, type RefObject } from 'react'

/** Calls `shown` each time the element comes back from being laid out at no size, as a page the shell hid and shows
 * again is; not when it is first laid out. Nothing is watched where the platform cannot tell sizes. */
export function useShownAgain(element: RefObject<Element | null>, shown: () => void): void {
  const again = useEffectEvent(shown)
  useEffect(() => {
    const target = element.current
    if (target === null || typeof ResizeObserver === 'undefined') return undefined
    let hidden: boolean | undefined
    const observer = new ResizeObserver(entries => {
      const box = entries.at(-1)?.contentRect
      if (box === undefined) return
      const now = box.width === 0 && box.height === 0
      if (hidden === true && !now) again()
      hidden = now
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [element])
}
