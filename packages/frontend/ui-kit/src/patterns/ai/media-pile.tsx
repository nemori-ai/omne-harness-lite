import { createContext, useContext, useId, useRef, useState } from 'react'

import { cn } from '../../lib/utils.ts'
import { DisclosureTrigger } from '../disclosure.tsx'

const BEHIND = 3
const FLIP_AT = 40
const FLIP_IDLE_MS = 180

export type MediaPileItem = Readonly<{ key: string; content: React.ReactNode }>

const InMediaPile = createContext(false)

export const useInMediaPile = (): boolean => useContext(InMediaPile)

const positionOf = (at: number, count: number): string =>
  at === 0 ? String(count) : `${String(at + 1)}/${String(count)}`

export function MediaPile({
  items,
  label,
  side = 'end',
  className,
  ...rest
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  readonly items: readonly MediaPileItem[]
  readonly label: string
  readonly side?: 'start' | 'end'
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const region = useId()
  const wheel = useRef(0)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const turned = useRef(false)
  const count = items.length
  if (count === 0) return null
  const step = (by: number): void => {
    setAt(value => (value + by + count) % count)
  }
  const front = at % count
  const layers = items
    .map((item, index) => ({ item, depth: (index - front + count) % count }))
    .filter(({ depth }) => depth <= BEHIND)
  return (
    <div
      {...rest}
      data-media-pile=""
      data-open={open}
      data-side={side}
      className={cn('omne-media-pile', className)}
    >
      <div
        id={region}
        className={open ? 'omne-media-pile-open' : 'omne-media-pile-stage'}
        data-count={Math.min(count, BEHIND + 1)}
        tabIndex={open ? undefined : -1}
        aria-label={open ? undefined : `${label}，第 ${String(front + 1)} 张`}
        onWheel={event => {
          if (open || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
          if (idle.current !== null) clearTimeout(idle.current)
          idle.current = setTimeout(() => {
            wheel.current = 0
            turned.current = false
          }, FLIP_IDLE_MS)
          if (turned.current) return
          wheel.current += event.deltaX
          if (Math.abs(wheel.current) < FLIP_AT) return
          turned.current = true
          step(wheel.current > 0 ? 1 : -1)
        }}
        onKeyDown={event => {
          if (open || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          step(event.key === 'ArrowLeft' ? -1 : 1)
        }}
      >
        {open
          ? items.map(item => (
              <div key={item.key} className="omne-media-pile-card">
                <InMediaPile.Provider value={true}>{item.content}</InMediaPile.Provider>
              </div>
            ))
          : layers.map(({ item, depth }) => (
              <div
                key={item.key}
                className="omne-media-pile-card"
                data-depth={depth}
                style={{ '--omne-media-pile-depth': depth } as React.CSSProperties}
                inert={depth !== 0}
              >
                <InMediaPile.Provider value={true}>{item.content}</InMediaPile.Provider>
              </div>
            ))}
      </div>
      <DisclosureTrigger
        open={open}
        controls={region}
        size="compact"
        className="omne-media-pile-toggle"
        aria-label={open ? `收起这 ${label}` : `展开这 ${label}`}
        onToggle={() => {
          setOpen(value => !value)
        }}
      >
        <span className="omne-media-pile-count">
          {open ? String(count) : positionOf(front, count)}
        </span>
      </DisclosureTrigger>
    </div>
  )
}
