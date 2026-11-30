import { useId, useRef, useSyncExternalStore } from 'react'

import { cn } from '../lib/utils.ts'
import { useMotionCue } from '../motion/motion.ts'
import { type DataAttributes } from './ai/data-attributes.ts'
import { GlideMenu } from './ai/glide-menu.tsx'

export interface RailItem {
  readonly id: string
  readonly label: React.ReactNode
  readonly pane: React.ReactNode | null
}

const NARROW = '(max-width: 1099px)'

const narrowNow = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches

const followNarrow = (notify: () => void): (() => void) => {
  if (typeof window.matchMedia !== 'function') return () => undefined
  const query = window.matchMedia(NARROW)
  query.addEventListener('change', notify)
  return () => query.removeEventListener('change', notify)
}

const STEPS: Readonly<Record<string, number | 'first' | 'last'>> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
  Home: 'first',
  End: 'last',
}

export function RailPane({
  label,
  items,
  selected,
  onSelect,
  railData,
  rowData,
  paneData,
  className,
  ...data
}: DataAttributes & {
  readonly label: string
  readonly items: readonly RailItem[]
  readonly selected: string
  readonly onSelect: (id: string) => void
  readonly railData?: DataAttributes
  readonly rowData?: DataAttributes
  readonly paneData?: DataAttributes
  readonly className?: string
}): React.JSX.Element {
  const base = useId()
  const rail = useRef<HTMLDivElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const narrow = useSyncExternalStore(followNarrow, narrowNow, () => false)
  useMotionCue(panes, selected, { kind: 'content' })
  const rowId = (index: number) => `${base}-row-${index}`
  const paneId = (index: number) => `${base}-pane-${index}`
  const step = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const by = STEPS[event.key]
    if (by === undefined || items.length === 0) return
    const rows = [...(rail.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const at = rows.findIndex(row => row === document.activeElement)
    if (at < 0) return
    event.preventDefault()
    const to = by === 'first' ? 0 : by === 'last' ? rows.length - 1 : at + by
    rows[(to + rows.length) % rows.length]?.focus()
  }
  return (
    <div {...data} className={cn('omne-rail-pane', className)}>
      <GlideMenu key={narrow ? 'across' : 'down'} className="omne-rail">
        <div
          ref={rail}
          {...railData}
          role="tablist"
          aria-label={label}
          aria-orientation={narrow ? 'horizontal' : 'vertical'}
          className="omne-rail-rows"
          onKeyDown={step}
        >
          {items.map((item, index) => (
            <button
              key={item.id}
              {...rowData}
              type="button"
              role="tab"
              id={rowId(index)}
              aria-selected={item.id === selected}
              aria-controls={item.pane === null ? undefined : paneId(index)}
              tabIndex={item.id === selected ? 0 : -1}
              data-control="row"
              data-glide-row=""
              data-selected={item.id === selected}
              className="omne-rail-row"
              onClick={() => onSelect(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </GlideMenu>
      <div ref={panes} className="omne-rail-panes">
        {items.map((item, index) =>
          item.pane === null ? null : (
            <section
              key={item.id}
              {...paneData}
              role="tabpanel"
              id={paneId(index)}
              aria-labelledby={rowId(index)}
              hidden={item.id !== selected}
              className="omne-rail-pane-body"
            >
              {item.pane}
            </section>
          ),
        )}
      </div>
    </div>
  )
}
