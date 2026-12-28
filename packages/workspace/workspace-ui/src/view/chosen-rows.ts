import type { HotkeyConfig, ItemInstance } from '@headless-tree/core'
import { useContext, useMemo, useState, type MouseEvent } from 'react'
import type { TreeRow } from '../model/file-tree.ts'
import type { PointedThing } from '../ports.ts'
import { PointingContext, thingOf } from './point-at.tsx'

type Row = ItemInstance<TreeRow>
type Chosen = Readonly<{ ids: ReadonlySet<string>; from: string | null; to: string | null }>

const NONE: Chosen = { ids: new Set(), from: null, to: null }

const isHeld = (event: MouseEvent): boolean => event.shiftKey || event.metaKey || event.ctrlKey

export type ChosenRows = ReturnType<typeof useChosenRows>

/** The rows chosen to be pointed at together. While none is, the file that is open is the one seen chosen. */
export function useChosenRows(rows: readonly Row[], open: string | null, focused: string | null) {
  const canPoint = useContext(PointingContext) !== null
  const [kept, keep] = useState(NONE)
  const things = useMemo(() => {
    const found = new Map<string, PointedThing>()
    if (kept.ids.size === 0) return found
    for (const row of rows) {
      const thing = kept.ids.has(row.getId()) ? thingOf(row.getItemData()) : null
      if (thing !== null) found.set(row.getId(), thing)
    }
    return found
  }, [rows, kept])
  const seen = things.size > 0 ? new Set(things.keys()) : new Set(open === null ? [] : [open])
  const canChoose = (row: Row): boolean => canPoint && thingOf(row.getItemData()) !== null

  const toggle = (row: Row): void => {
    const id = row.getId()
    if (!canChoose(row)) return
    const ids = new Set(seen)
    if (!ids.delete(id)) ids.add(id)
    keep({ ids, from: id, to: id })
  }
  const upTo = (row: Row): void => {
    const last = focused ?? open
    const from = things.size > 0 && last === kept.to ? kept.from : last
    const to = rows.indexOf(row)
    const began = rows.findIndex(each => each.getId() === from)
    const at = began === -1 ? to : began
    const between = rows.slice(Math.min(at, to), Math.max(at, to) + 1).filter(canChoose)
    keep({
      ids: new Set(between.map(each => each.getId())),
      from: rows[at]?.getId() ?? null,
      to: row.getId(),
    })
  }
  return {
    canPoint,
    has: (id: string): boolean => seen.has(id),
    /** What is pointed at from a row: all that are chosen when it is one of them, else itself. */
    thingsAt(row: Row): readonly PointedThing[] {
      if (things.has(row.getId())) return [...things.values()]
      const thing = thingOf(row.getItemData())
      return thing === null ? [] : [thing]
    },
    end: () => keep(NONE),
    /** What is chosen stays only where this row is one of it. */
    keepIf: (row: Row): void => (things.has(row.getId()) ? undefined : keep(NONE)),
    /** Shift marks the words between as well, and takes the focus from the row the choice began at. */
    keepsFocus(event: MouseEvent): void {
      if (canPoint && event.shiftKey) event.preventDefault()
    },
    /** Whether a press on a row was one that chooses. */
    press(event: MouseEvent<HTMLElement>, row: Row): boolean {
      if (!canPoint || !isHeld(event)) return (keep(NONE), false)
      if (event.shiftKey) upTo(row)
      else toggle(row)
      event.currentTarget.focus()
      return true
    },
    toggle,
    upTo,
    isAny: things.size > 0,
  }
}

const step = (
  hotkey: string,
  chosen: () => ChosenRows | null,
  next: (row: Row) => Row | undefined,
): HotkeyConfig<TreeRow> => ({
  hotkey,
  canRepeat: true,
  preventDefault: true,
  handler: (_event, tree) => {
    const row = next(tree.getFocusedItem())
    if (row === undefined) return
    chosen()?.upTo(row)
    row.setFocused()
    row.getElement()?.focus()
  },
})

export function choosingKeys(chosen: () => ChosenRows | null, isOnRow: () => boolean) {
  const isEnabled = (): boolean => isOnRow() && chosen()?.canPoint === true
  return {
    customChooseUp: { ...step('Shift+ArrowUp', chosen, row => row.getItemAbove()), isEnabled },
    customChooseDown: { ...step('Shift+ArrowDown', chosen, row => row.getItemBelow()), isEnabled },
    customChoose: {
      hotkey: 'Space',
      preventDefault: true,
      isEnabled,
      handler: (_event, tree) => chosen()?.toggle(tree.getFocusedItem()),
    },
    customChooseNone: {
      hotkey: 'Escape',
      preventDefault: true,
      isEnabled: () => isOnRow() && chosen()?.isAny === true,
      handler: () => chosen()?.end(),
    },
  } satisfies Record<`custom${string}`, HotkeyConfig<TreeRow>>
}
