import { useSizeFactor } from '@omne-harness/ui-kit'
import { useLayoutEffect, useRef, useState } from 'react'
import { READING_MIN, SIDE_MIN } from './side-frame.tsx'

const KEY = 'omne.session.side.width-percent'
const MIN = 24
const MAX = 70
const clamp = (value: number) => Math.min(MAX, Math.max(MIN, Math.round(value)))

function remembered(): number | undefined {
  try {
    const text = window.localStorage.getItem(KEY)
    const value = Number(text)
    return text && Number.isFinite(value) && value >= MIN && value <= MAX ? value : undefined
  } catch {
    return undefined
  }
}

function remember(value: number) {
  try {
    window.localStorage.setItem(KEY, String(value))
  } catch {
    /* The layout still works without storage. */
  }
}

/** Owns the user's width preference. The dock owns opening, closing and narrow presentations. */
export function SideDivider({
  controls,
  preview,
}: Readonly<{ controls?: string | undefined; preview: boolean }>) {
  const handle = useRef<HTMLDivElement>(null)
  const pointer = useRef<number | null>(null)
  const dragged = useRef<number | undefined>(undefined)
  const [preferred, setPreferred] = useState(remembered)
  const percent = preferred ?? (preview ? 42 : 28)
  const factor = useSizeFactor()
  useLayoutEffect(() => {
    const layout = handle.current?.closest<HTMLElement>('.omne-session-body')
    const most = `100% - var(--omne-space-page) - ${READING_MIN * factor}px`
    if (layout)
      layout.style.gridTemplateColumns = `minmax(0, 1fr) clamp(${SIDE_MIN * factor}px, ${percent}%, calc(${most}))`
    return () => {
      layout?.style.removeProperty('grid-template-columns')
    }
  }, [percent, factor])
  const store = (value: number) => {
    setPreferred(value)
    remember(value)
  }
  const at = (x: number) => {
    const box = handle.current?.closest('.omne-session-body')?.getBoundingClientRect()
    return box && box.width > 0 ? clamp(((box.right - x) * 100) / box.width) : percent
  }
  const stop = () => {
    if (dragged.current !== undefined) store(dragged.current)
    dragged.current = undefined
    pointer.current = null
    handle.current?.closest<HTMLElement>('.omne-session-body')?.removeAttribute('data-side-drag')
  }
  useLayoutEffect(() => {
    const layout = handle.current?.closest('.omne-session-body')
    return () => {
      if (dragged.current !== undefined) remember(dragged.current)
      layout?.removeAttribute('data-side-drag')
    }
  }, [])
  return (
    <div
      ref={handle}
      role="separator"
      data-control="splitter"
      tabIndex={0}
      aria-label="调整会话侧栏宽度"
      aria-orientation="vertical"
      aria-controls={controls}
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={percent}
      aria-valuetext={`侧栏占 ${percent}%`}
      className="omne-session-divider"
      onPointerDown={event => {
        if (event.button !== 0) return
        dragged.current = undefined
        pointer.current = event.pointerId
        event.currentTarget.closest('.omne-session-body')?.setAttribute('data-side-drag', '')
        event.currentTarget.setPointerCapture(event.pointerId)
        event.preventDefault()
      }}
      onPointerMove={event => {
        if (pointer.current === event.pointerId) {
          dragged.current = at(event.clientX)
          setPreferred(dragged.current)
        }
      }}
      onPointerUp={event => {
        if (pointer.current === event.pointerId) stop()
      }}
      onLostPointerCapture={stop}
      onPointerCancel={stop}
      onKeyDown={event => {
        const next = { ArrowLeft: percent + 2, ArrowRight: percent - 2, Home: MIN, End: MAX }[
          event.key
        ]
        if (next === undefined) return
        event.preventDefault()
        store(clamp(next))
      }}
    />
  )
}
