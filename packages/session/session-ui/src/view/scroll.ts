import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react'

const NEAR_BOTTOM_PX = 32
const RUN_UP_PX = 160

export type ScrollGeometry = Readonly<{
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}>

type ScrollExtent = Pick<ScrollGeometry, 'scrollHeight' | 'clientHeight'>

export function isNearBottom(geometry: ScrollGeometry): boolean {
  return geometry.scrollHeight - geometry.scrollTop - geometry.clientHeight <= NEAR_BOTTOM_PX
}

function staysAtEnd(followed: ScrollExtent | null, now: ScrollGeometry): boolean {
  if (isNearBottom(now)) return true
  return followed !== null && isNearBottom({ ...followed, scrollTop: now.scrollTop })
}

function retrack(observer: ResizeObserver, records: readonly MutationRecord[]): void {
  for (const record of records) {
    for (const node of record.removedNodes) if (node instanceof Element) observer.unobserve(node)
    for (const node of record.addedNodes) if (node instanceof Element) observer.observe(node)
  }
}

function observeRows(element: HTMLElement, onResize: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const observer = new ResizeObserver(onResize)
  observer.observe(element)
  for (const child of element.children) observer.observe(child)
  const rows =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(records => retrack(observer, records))
  rows?.observe(element, { childList: true })
  return () => {
    rows?.disconnect()
    observer.disconnect()
  }
}

const UNFOLDS = '[aria-expanded]:not([aria-haspopup])'

const READERS_OWN = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** Keeps the end in view until the reader scrolls up or unfolds a row (it stays put); sending brings it back, and so
 * does asking for the end. Where a jump put the reader is kept, however near the end, until they move themselves. */
export function useFollowBottom(sent: string | null, ...changes: readonly unknown[]) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const followed = useRef<ScrollExtent | null>(null)
  const heading = useRef(false)
  const placed = useRef(false)
  const [away, setAway] = useState(false)
  const follow = useCallback(() => {
    const element = scroller.current
    if (element === null || element.clientHeight === 0) return
    if (pinned.current && !heading.current) element.scrollTop = element.scrollHeight
    followed.current = { scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }
    setAway(!isNearBottom(element))
  }, [])
  const onScroll = useCallback(() => {
    const element = scroller.current
    if (element === null) return
    setAway(!isNearBottom(element))
    if (heading.current && !isNearBottom(element)) return
    heading.current = false
    if (!placed.current) pinned.current = staysAtEnd(followed.current, element)
  }, [])
  const toEnd = useCallback((smooth: boolean) => {
    const element = scroller.current
    if (element === null) return
    pinned.current = true
    placed.current = false
    heading.current = smooth
    const near = element.scrollHeight - element.clientHeight - RUN_UP_PX
    if (smooth && element.scrollTop < near) element.scrollTop = near
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'instant' })
  }, [])
  const onClickCapture = useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest(UNFOLDS) !== null)
      pinned.current = false
  }, [])
  useLayoutEffect(() => {
    if (sent === null) return
    pinned.current = true
    placed.current = false
    follow()
  }, [sent, follow])
  useLayoutEffect(follow, changes)
  useLayoutEffect(() => {
    const element = scroller.current
    return element === null ? undefined : observeRows(element, follow)
  }, [follow])
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null) return
    const taken = (): void => {
      if (!heading.current) return
      heading.current = false
      pinned.current = staysAtEnd(followed.current, element)
    }
    element.addEventListener('wheel', taken, { passive: true })
    element.addEventListener('touchstart', taken, { passive: true })
    element.addEventListener('scrollend', taken)
    const moved = (): void => void (placed.current = false)
    for (const own of READERS_OWN) element.addEventListener(own, moved, { passive: true })
    return () => {
      for (const own of READERS_OWN) element.removeEventListener(own, moved)
      element.removeEventListener('wheel', taken)
      element.removeEventListener('touchstart', taken)
      element.removeEventListener('scrollend', taken)
    }
  }, [])
  const leaveEnd = useCallback(() => {
    pinned.current = false
    heading.current = false
    placed.current = true
  }, [])
  return { scroller, onScroll, onClickCapture, away, toEnd, leaveEnd }
}

export function isNearTop(geometry: ScrollGeometry): boolean {
  return geometry.scrollTop <= geometry.clientHeight
}

type Seen = { first: string | null; height: number; top: number }

/** Asks for what lies further back when the reader moves up to within a screen of the top, or wheels
 * up where the content cannot move; a render alone asks nothing. Rows above keep the reader's place. */
export function useOlderAbove(
  scroller: RefObject<HTMLDivElement | null>,
  first: string | null,
  load: (() => void) | null,
): () => void {
  const seen = useRef<Seen | null>(null)
  const lastTop = useRef<number | null>(null)
  const ask = useCallback(() => {
    const element = scroller.current
    if (element === null) return
    if (load !== null && element.clientHeight > 0 && isNearTop(element)) load()
  }, [scroller, load])
  const onScroll = useCallback(() => {
    const element = scroller.current
    if (element === null) return
    if (seen.current !== null) seen.current.top = element.scrollTop
    const before = lastTop.current
    lastTop.current = element.scrollTop
    if (before !== null && element.scrollTop < before) ask()
  }, [ask])
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null || load === null) return
    const wheel = (event: WheelEvent) => {
      if (event.deltaY < 0) ask()
    }
    element.addEventListener('wheel', wheel)
    return () => element.removeEventListener('wheel', wheel)
  }, [scroller, ask, load])
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null) return
    const before = seen.current
    const above =
      before !== null &&
      before.first !== null &&
      first !== before.first &&
      element.scrollTop === before.top
    if (above) element.scrollTop = before.top + element.scrollHeight - before.height
    if (lastTop.current === null) lastTop.current = element.scrollTop
    seen.current = { first, height: element.scrollHeight, top: element.scrollTop }
  })
  return onScroll
}
