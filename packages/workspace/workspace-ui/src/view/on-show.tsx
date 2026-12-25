import { useEffect, useRef } from 'react'

/** Stands in the pane of something and tells each time the person comes to see that pane. It goes by whether it has
 *  room there: put away or folded it has none, and scrolled past it still does. */
export function OnShow({ shown }: Readonly<{ shown: () => void }>) {
  const element = useRef<HTMLDivElement>(null)
  const tell = useRef(shown)
  useEffect(() => {
    tell.current = shown
  })
  useEffect(() => {
    if (element.current === null) return undefined
    let hasRoom = false
    const observer = new ResizeObserver(entries => {
      const had = hasRoom
      hasRoom = (entries.at(-1)?.contentRect.width ?? 0) > 0
      if (hasRoom && !had) tell.current()
    })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={element} aria-hidden />
}
