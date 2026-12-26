import { linesChosen, rangeWithin } from '@omne-harness/ui-kit'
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
      const chosen = document.getSelection()
      const text = chosen === null || chosen.isCollapsed ? '' : chosen.toString().trimEnd()
      const { current } = root
      const range =
        text === '' || chosen === null || current === null
          ? null
          : rangeWithin(current, chosen)
      if (range === null || current === null) {
        if (hasChosen) choose(null)
        hasChosen = false
        return
      }
      hasChosen = true
      const lines = linesChosen(source, range)
      const place = lines === null ? headingOver(current, range.startContainer) : null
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
