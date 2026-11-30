import { Dialog as PalettePrimitive } from 'radix-ui'
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { Input } from '../controls/input.tsx'
import { SearchIcon } from '../icons/index.ts'
import { cn } from '../lib/utils.ts'
import { EmptyState } from './empty-state.tsx'
import { KeyCap } from './key-cap.tsx'

export type PaletteItem = Readonly<{
  id: string
  title: string
  group: string
  hint?: string
  words?: string
  unavailable?: string
}>

const rankOf = (item: PaletteItem, needle: string): number => {
  if (needle === '') return 0
  const title = item.title.toLowerCase()
  if (title === needle) return 0
  if (title.startsWith(needle)) return 1
  const texts = [title, item.id, item.hint ?? '', item.words ?? '']
  return texts.some(text => text.toLowerCase().includes(needle)) ? 2 : -1
}

function ranked(items: readonly PaletteItem[], query: string): readonly PaletteItem[] {
  const needle = query.trim().toLowerCase()
  const scored = items
    .map((item, at) => ({ item, at, rank: rankOf(item, needle), off: item.unavailable ? 1 : 0 }))
    .filter(each => each.rank >= 0)
  return scored
    .sort((a, b) => a.rank - b.rank || a.off - b.off || a.at - b.at)
    .map(each => each.item)
}

function groupsOf(items: readonly PaletteItem[]): readonly (readonly [string, PaletteItem[]])[] {
  const groups = new Map<string, PaletteItem[]>()
  for (const item of items) groups.set(item.group, [...(groups.get(item.group) ?? []), item])
  return [...groups.entries()]
}

const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 }

export function CommandPalette({
  open,
  onOpenChange,
  label,
  placeholder,
  items,
  onPick,
  empty,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly label: string
  readonly placeholder: string
  readonly items: readonly PaletteItem[]
  readonly onPick?: (id: string) => void
  readonly empty: string
}) {
  const [query, setQuery] = useState('')
  const origin = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (open) {
      origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      return
    }
    setQuery('')
    setAt(0)
  }, [open])
  useLayoutEffect(() => {
    setQuery('')
    setAt(0)
  }, [label])
  const [at, setAt] = useState(0)
  const listId = useId()
  const shown = useMemo(
    () => groupsOf(ranked(items, query)).flatMap(([, members]) => members),
    [items, query],
  )
  const picking = onPick !== undefined
  const list = useRef<HTMLDivElement>(null)
  const selected = picking ? shown[Math.min(at, shown.length - 1)] : undefined
  const pick = (item: PaletteItem | undefined): void => {
    if (item === undefined || item.unavailable !== undefined || onPick === undefined) return
    onOpenChange(false)
    onPick(item.id)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    const step = STEPS[event.key]
    if (step !== undefined && !picking) {
      event.preventDefault()
      const row = list.current?.querySelector<HTMLElement>('.omne-palette-row')
      list.current?.scrollBy({ top: step * (row?.offsetHeight ?? 0) })
    } else if (step !== undefined && shown.length > 0) {
      event.preventDefault()
      setAt((Math.min(at, shown.length - 1) + step + shown.length) % shown.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(selected)
    }
  }
  return (
    <PalettePrimitive.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <PalettePrimitive.Portal>
        <PalettePrimitive.Content
          className="omne-palette fixed z-50 bg-surface-overlay shadow-overlay"
          data-keyboard-modal=""
          aria-describedby={undefined}
          onCloseAutoFocus={event => {
            event.preventDefault()
            origin.current?.focus({ preventScroll: true })
            origin.current = null
          }}
        >
          <PalettePrimitive.Title className="sr-only">{label}</PalettePrimitive.Title>
          <Input
            className="omne-palette-search"
            aria-label={placeholder}
            placeholder={placeholder}
            {...(picking
              ? {
                  role: 'combobox',
                  'aria-expanded': true,
                  'aria-controls': listId,
                  'aria-activedescendant':
                    selected === undefined ? undefined : `${listId}-${selected.id}`,
                }
              : { 'aria-controls': listId })}
            value={query}
            onChange={event => {
              setQuery(event.target.value)
              setAt(0)
            }}
            onKeyDown={onKeyDown}
          />
          <div
            ref={list}
            id={listId}
            role={picking ? 'listbox' : 'region'}
            aria-label={label}
            className="omne-palette-list"
          >
            {shown.length === 0 ? <EmptyState icon={SearchIcon} title={empty} still /> : null}
            {groupsOf(shown).map(([group, members]) => (
              <div key={group} role={picking ? 'group' : 'list'} aria-label={group}>
                <p className="omne-palette-group" aria-hidden="true">
                  {group}
                </p>
                {members.map(item => (
                  <div
                    key={item.id}
                    id={`${listId}-${item.id}`}
                    className={cn('omne-palette-row', item === selected && 'is-selected')}
                    {...(picking
                      ? {
                          role: 'option',
                          'aria-selected': item === selected,
                          'aria-disabled': item.unavailable !== undefined,
                          'data-glide-row': '',
                          onMouseDown: (event: MouseEvent) => {
                            event.preventDefault()
                            pick(item)
                          },
                        }
                      : { role: 'listitem' })}
                  >
                    <span>{item.title}</span>
                    {item.unavailable === undefined ? null : (
                      <span className="omne-palette-why">{item.unavailable}</span>
                    )}
                    {item.hint === undefined ? null : <KeyCap>{item.hint}</KeyCap>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </PalettePrimitive.Content>
      </PalettePrimitive.Portal>
    </PalettePrimitive.Root>
  )
}
