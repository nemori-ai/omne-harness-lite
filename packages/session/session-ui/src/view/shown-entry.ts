import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { rowFor, rowFrom, type EntryFocus, type RowTarget } from '../model/entry-focus.ts'

/** Where a jump to a message is asked for; absent: this tree has nobody who asks. */
export const EntryFocusContext = createContext<EntryFocus | null>(null)

const NEVER = () => () => {}
const NOTHING = () => null

// A run whose start is not among the entries read has no row: the page stays where it is.
function rowOf(
  target: RowTarget,
  rows: readonly string[],
  startOf: (run: string) => string | null,
): string | null {
  if ('entry' in target) return rowFor(rows, target.entry)
  const start = startOf(target.run)
  return start === null ? null : rowFrom(rows, start)
}

// A message is shown in the middle of the page; a run is shown from its start.
const blockOf = (target: RowTarget): ScrollLogicalPosition =>
  'entry' in target ? 'center' : 'start'

/** Turns the side area to the tab that was asked for, once the session it is of is the open one. */
export function useShownSide(
  session: string | null,
  present: boolean,
  reveal: (id: string, keyboard: boolean) => void,
): void {
  const focus = useContext(EntryFocusContext)
  const target = useSyncExternalStore(focus?.subscribe ?? NEVER, focus?.read ?? NOTHING)
  useEffect(() => {
    if (focus === null || target === null || !('side' in target)) return
    if (!present || target.session !== session) return
    focus.set(null)
    reveal(target.side, false)
  }, [focus, target, session, present, reveal])
}

export type FurtherBack = Readonly<{ further: boolean; load: (() => void) | null }>

// Shows what was asked for once its row is on the page (reading further back toward it while there is
// more), scrolls it into view and gives its key to mark. The ask is taken once shown or the start is reached.
export function useShownEntry(
  session: string,
  scroller: RefObject<HTMLElement | null>,
  rows: readonly string[],
  loaded: boolean,
  startOf: (run: string) => string | null,
  back: FurtherBack = { further: false, load: null },
): string | null {
  const focus = useContext(EntryFocusContext)
  const target = useSyncExternalStore(focus?.subscribe ?? NEVER, focus?.read ?? NOTHING)
  const [found, setFound] = useState<string | null>(null)
  const { further, load } = back
  useEffect(() => {
    if (focus === null || target === null || target.session !== session || !loaded) return
    if ('side' in target) return
    const row = rowOf(target, rows, startOf)
    if (row === null && further) {
      load?.()
      return
    }
    focus.set(null)
    setFound(row)
    if (row === null) return
    const node = scroller.current?.querySelector(`[data-entry="${row}"]`)
    node?.scrollIntoView({ block: blockOf(target) })
  }, [focus, target, session, loaded, rows, scroller, startOf, further, load])
  return found
}
