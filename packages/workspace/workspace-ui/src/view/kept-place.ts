import { useCallback, useLayoutEffect, useRef, type RefObject, type UIEvent } from 'react'

/** The row at the top of what is seen, and how far below its upper edge the view begins. */
export type TopRow = Readonly<{ id: string; below: number }>

const MOVES = ['wheel', 'pointerdown', 'keydown'] as const

/** Keeps the row a person looks at where it is while rows come and go above it. At the very top the view stays at
 *  the top. A place remembered from before is found again once its row is there, unless the person moves first. */
export function useKeptPlace(
  given: Readonly<{
    scroller: RefObject<HTMLElement | null>
    ids: readonly string[]
    rowHeight: number
    /** Where a row begins, and the row that is at a place: not all are as high. */
    startOf: (index: number) => number
    rowAt: (offset: number) => Readonly<{ index: number; start: number }>
    remembered: TopRow | null
    remember: (top: TopRow | null) => void
  }>,
): (event: UIEvent<HTMLElement>) => void {
  const { scroller, ids, rowHeight, startOf, rowAt, remembered, remember } = given
  const top = useRef(remembered)
  const waiting = useRef(remembered !== null)
  const latest = useRef({ ids, remember, rowAt })
  useLayoutEffect(() => {
    latest.current = { ids, remember, rowAt }
  })
  useLayoutEffect(() => {
    const view = scroller.current
    const at = top.current === null ? -1 : ids.indexOf(top.current.id)
    if (view === null || top.current === null || at === -1) return
    waiting.current = false
    const to = startOf(at) + top.current.below
    if (view.scrollTop !== to) view.scrollTop = to
  }, [scroller, ids, rowHeight, remember])
  useLayoutEffect(() => {
    const view = scroller.current
    const moved = () => (waiting.current = false)
    for (const move of MOVES) view?.addEventListener(move, moved, { passive: true })
    return () => {
      for (const move of MOVES) view?.removeEventListener(move, moved)
    }
  }, [scroller])
  return useCallback(event => {
    if (waiting.current || event.currentTarget.clientHeight === 0) return
    const { scrollTop } = event.currentTarget
    const { index, start } = latest.current.rowAt(scrollTop)
    const id = latest.current.ids[index]
    top.current = scrollTop <= 0 || id === undefined ? null : { id, below: scrollTop - start }
    latest.current.remember(top.current)
  }, [])
}
