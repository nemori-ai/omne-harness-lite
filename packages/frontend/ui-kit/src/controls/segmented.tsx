import { useCallback, useLayoutEffect, useRef, useState } from 'react'

import { cn } from '../lib/utils.ts'
import { ActionTooltip } from '../patterns/icon-button.tsx'

export interface SegmentedOption<T extends string> {
  readonly value: T
  readonly label: React.ReactNode
  readonly icon?: React.ReactNode
  readonly hint?: string
}

interface Thumb {
  readonly left: number
  readonly width: number

  readonly slides: boolean
}

const STEPS: Readonly<Record<string, number | 'first' | 'last'>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: 'first',
  End: 'last',
}

export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  label,
  className,
}: {
  readonly value: T
  readonly onValueChange: (value: T) => void
  readonly options: readonly SegmentedOption<T>[]

  readonly label: string
  readonly className?: string
}): React.JSX.Element {
  const track = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<Thumb | null>(null)

  const measure = useCallback((slides: boolean): void => {
    const host = track.current
    const chosen = host?.querySelector<HTMLElement>('[data-segment][aria-pressed="true"]') ?? null
    if (host === null || chosen === null) {
      setThumb(null)
      return
    }
    const next = { left: chosen.offsetLeft, width: chosen.offsetWidth }
    setThumb(current =>
      current !== null && current.left === next.left && current.width === next.width
        ? current
        : { ...next, slides: slides && current !== null },
    )
  }, [])

  useLayoutEffect(() => measure(true), [measure, value, options])
  useLayoutEffect(() => {
    const host = track.current
    if (host === null) return undefined
    const observer = new ResizeObserver(() => measure(false))
    observer.observe(host)
    return () => observer.disconnect()
  }, [measure])

  const chosen = options.some(option => option.value === value) ? value : options[0]?.value
  const step = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const by = STEPS[event.key]
    if (by === undefined || options.length === 0) return
    event.preventDefault()
    const at = options.findIndex(option => option.value === chosen)
    const to = by === 'first' ? 0 : by === 'last' ? options.length - 1 : at + by
    const next = options[(to + options.length) % options.length]
    if (next === undefined) return
    if (next.value !== value) onValueChange(next.value)
    track.current?.querySelectorAll<HTMLElement>('[data-segment]')[options.indexOf(next)]?.focus()
  }

  return (
    <div
      ref={track}
      role="group"
      aria-label={label}
      data-slot="segmented"
      className={cn('omne-segmented', className)}
      onKeyDown={step}
    >
      {thumb !== null && (
        <span
          aria-hidden="true"
          data-segmented-thumb=""
          style={{
            width: thumb.width,
            transform: `translateX(${thumb.left}px)`,
            transition: thumb.slides
              ? 'transform var(--omne-motion-state) var(--omne-motion-ease-enter), width var(--omne-motion-state) var(--omne-motion-ease-enter)'
              : 'none',
          }}
        />
      )}
      {options.map(option => {
        const segment = (
          <button
            key={option.value}
            type="button"
            data-segment=""
            data-control="segment"
            aria-pressed={option.value === value}
            tabIndex={option.value === chosen ? 0 : -1}
            onClick={() => onValueChange(option.value)}
          >
            {option.icon}
            {option.label}
          </button>
        )
        return option.hint === undefined ? (
          segment
        ) : (
          <ActionTooltip key={option.value} label={option.hint}>
            {segment}
          </ActionTooltip>
        )
      })}
    </div>
  )
}
