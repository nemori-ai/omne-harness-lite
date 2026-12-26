import { linesChosen } from '@omne-harness/ui-kit'
import { useEffect, type RefObject } from 'react'
import type { Chosen } from '../view-point.ts'

const HEADINGS = 'h1, h2, h3, h4, h5, h6'

function headingOver(root: Element, place: Node): string | null {
  const over = [...root.querySelectorAll(HEADINGS)].findLast(
    heading =>
      heading.contains(place) ||
      (heading.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  )
  const words = over?.textContent.trim() ?? ''
  return words === '' ? null : `「${words}」`
}

/** Tells what the person chose in something drawn to be read, by the lines of its source it is from. */
export function useChosenReading(
  root: RefObject<HTMLElement | null>,
  source: string | null,
  choose: (chosen: Chosen | null) => void,
): void {
  useEffect(() => {
    if (source === null) return undefined
    let hasChosen = false
    const look = (): void => {
      const range = document.getSelection()
      const text = range === null || range.isCollapsed ? '' : range.toString()
      const { current } = root
      const isHere =
        range?.anchorNode != null &&
        range.focusNode !== null &&
        current?.contains(range.anchorNode) === true &&
        current.contains(range.focusNode)
      if (!isHere || text.trim() === '' || current === null) {
        if (hasChosen) choose(null)
        hasChosen = false
        return
      }
      hasChosen = true
      const lines = linesChosen(source, range.getRangeAt(0))
      const place = lines === null ? headingOver(current, range.getRangeAt(0).startContainer) : null
      choose({
        text,
        ...(lines === null ? {} : { lines }),
        ...(place === null ? {} : { place }),
      })
    }
    document.addEventListener('selectionchange', look)
    return () => {
      document.removeEventListener('selectionchange', look)
      if (hasChosen) choose(null)
    }
  }, [root, source, choose])
}
