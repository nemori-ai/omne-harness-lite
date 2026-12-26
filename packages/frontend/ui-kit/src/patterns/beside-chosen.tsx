import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { rangeWithin } from '../prose/chosen-lines.ts'

type Beside = Readonly<{ left: number; top: number }>
const ROOM_PX = 8

function besideChosen(root: Element | null): Beside | null {
  const chosen = document.getSelection()
  if (root === null || chosen === null || chosen.rangeCount === 0 || chosen.isCollapsed) return null
  const range = rangeWithin(root, chosen)
  if (range === null) return null
  const last = [...range.getClientRects()].findLast(({ width }) => width > 0)
  return last === undefined ? null : { left: last.right + ROOM_PX, top: last.top }
}

export function BesideChosen({
  root,
  chosen,
  children,
}: Readonly<{ root: () => Element | null; chosen: object; children: ReactNode }>) {
  const [at, stand] = useState<Beside | null>(null)
  useLayoutEffect(() => {
    let drawing = 0
    const look = (): void => {
      cancelAnimationFrame(drawing)
      drawing = requestAnimationFrame(() => stand(besideChosen(root())))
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
  }, [chosen])
  if (at === null) return null
  return createPortal(
    <div className="omne-beside-chosen" style={{ left: at.left, top: at.top }}>
      {children}
    </div>,
    document.body,
  )
}
