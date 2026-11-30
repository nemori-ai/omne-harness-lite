import { useCallback, useLayoutEffect, useRef, type MouseEvent } from 'react'

const NEAR_BOTTOM_PX = 32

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

/** Keeps the end in view until the reader scrolls up or unfolds a row (it stays put); sending brings it back. */
export function useFollowBottom(sent: string | null, ...changes: readonly unknown[]) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const followed = useRef<ScrollExtent | null>(null)
  const follow = useCallback(() => {
    const element = scroller.current
    if (element === null || element.clientHeight === 0) return
    if (pinned.current) element.scrollTop = element.scrollHeight
    followed.current = { scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }
  }, [])
  const onScroll = useCallback(() => {
    const element = scroller.current
    if (element !== null) pinned.current = staysAtEnd(followed.current, element)
  }, [])
  const onClickCapture = useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest(UNFOLDS) !== null)
      pinned.current = false
  }, [])
  useLayoutEffect(() => {
    if (sent === null) return
    pinned.current = true
    follow()
  }, [sent, follow])
  useLayoutEffect(follow, changes)
  useLayoutEffect(() => {
    const element = scroller.current
    return element === null ? undefined : observeRows(element, follow)
  }, [follow])
  return { scroller, onScroll, onClickCapture }
}
