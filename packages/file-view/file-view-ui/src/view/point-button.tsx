import { IconButton, MentionIcon } from '@omne-harness/ui-kit'
import { useLayoutEffect, useState, type RefObject } from 'react'

export const POINT = '指给 agent'

export function PointButton({ onPoint }: Readonly<{ onPoint: () => void }>) {
  return (
    <IconButton
      label={POINT}
      size="icon-compact"
      onMouseDown={event => event.preventDefault()}
      onClick={onPoint}
    >
      <MentionIcon aria-hidden="true" />
    </IconButton>
  )
}

type Beside = Readonly<{ left: number; top: number }>
const ROOM_PX = 8

function besideChosen(root: Element | null): Beside | null {
  const chosen = document.getSelection()
  if (chosen === null || chosen.rangeCount === 0 || chosen.isCollapsed) return null
  const range = chosen.getRangeAt(0)
  if (root?.contains(range.commonAncestorContainer) !== true) return null
  const last = [...range.getClientRects()].findLast(({ width }) => width > 0)
  return last === undefined ? null : { left: last.right + ROOM_PX, top: last.top }
}

/** The same button beside what is chosen, for as long as it is and wherever it scrolls to. */
export function PointBeside({
  bar,
  chosen,
  onPoint,
}: Readonly<{ bar: RefObject<HTMLElement | null>; chosen: object; onPoint: () => void }>) {
  const [at, stand] = useState<Beside | null>(null)
  useLayoutEffect(() => {
    let drawing = 0
    const look = (): void => {
      cancelAnimationFrame(drawing)
      drawing = requestAnimationFrame(() => stand(besideChosen(bar.current?.parentElement ?? null)))
    }
    look()
    window.addEventListener('scroll', look, { capture: true, passive: true })
    window.addEventListener('resize', look)
    document.addEventListener('selectionchange', look)
    return () => {
      cancelAnimationFrame(drawing)
      window.removeEventListener('scroll', look, { capture: true })
      window.removeEventListener('resize', look)
      document.removeEventListener('selectionchange', look)
    }
  }, [bar, chosen])
  return at === null ? null : (
    <div className="omne-file-pointing" style={{ left: at.left, top: at.top }}>
      <PointButton onPoint={onPoint} />
    </div>
  )
}
