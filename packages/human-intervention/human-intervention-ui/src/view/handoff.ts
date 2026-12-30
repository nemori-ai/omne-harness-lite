import { reachable } from '@omne-harness/ui-kit'
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const PAPER = '.hitl-paper'

/** The first answer of a paper: the tab stop of its rows, else a button at its foot that can be pressed, else its field. */
function firstAnswer(paper: Element): HTMLElement | null {
  const section = paper.querySelector('article:not([inert])')
  return (
    section?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]:not(:disabled)') ??
    paper.querySelector<HTMLElement>('.hitl-actions button:not(:disabled)') ??
    section?.querySelector<HTMLElement>('textarea:not(:disabled)') ??
    null
  )
}

const REGION = '[data-keyboard-region]'

/** The field one writes in at the foot of a keyboard region, such as the conversation's composer; not a nested region's. */
export function lastEditorOf(region: HTMLElement): HTMLElement | null {
  const editors = region.querySelectorAll<HTMLElement>(
    'textarea:not(:disabled):not([readonly]), [contenteditable="true"]',
  )
  return (
    [...editors]
      .reverse()
      .find(
        node =>
          node.closest(REGION) === region && reachable(node) && node.getClientRects().length > 0,
      ) ?? null
  )
}

const isFolded = (paper: Element): boolean => paper.closest('[data-expand-content][inert]') !== null

type Held = Readonly<{ at: number; paper: Element | null; region: HTMLElement | null }>

/** When what held the focus in `host` leaves, the focus goes to the paper now standing there, else to `fallback`. A paper out of reach is asked for with `reveal`, and takes the focus once it is drawn open. */
export function useFocusHandoff(
  host: RefObject<HTMLElement | null>,
  fallback: (region: HTMLElement | null) => void,
  reveal?: (paper: Element) => void,
): void {
  const held = useRef<Held | null>(null)
  useEffect(() => {
    const note = (event: FocusEvent): void => {
      const target = event.target
      const inside = target instanceof Element && host.current?.contains(target) === true
      if (!inside) {
        held.current = null
        return
      }
      const papers = [...(host.current?.querySelectorAll(PAPER) ?? [])]
      const paper = target.closest(PAPER)
      held.current = {
        at: paper === null ? 0 : Math.max(papers.indexOf(paper), 0),
        paper,
        region: target.closest<HTMLElement>(REGION),
      }
    }
    document.addEventListener('focusin', note)
    return () => document.removeEventListener('focusin', note)
  }, [host])
  useLayoutEffect(() => {
    const was = held.current
    if (was === null) return
    const active = document.activeElement
    if (active !== null && active !== document.body) return
    const staying = was.paper?.isConnected === true ? was.paper : null
    const papers = [...(host.current?.querySelectorAll(PAPER) ?? [])]
    const paper = staying ?? papers[Math.min(was.at, papers.length - 1)]
    if (paper !== undefined && reveal !== undefined && isFolded(paper)) return reveal(paper)
    const next = paper === undefined ? null : firstAnswer(paper)
    if (next === null && staying !== null) return
    held.current = null
    if (next === null) fallback(was.region)
    else next.focus({ preventScroll: true })
  })
}
