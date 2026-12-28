import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import {
  rowFor,
  rowFrom,
  type EntryFocus,
  type RowTarget,
  type SaidTarget,
} from '../model/entry-focus.ts'
import type { Older, Toward } from '../model/older-pages.ts'
import type { SessionDriver } from '../model/session-driver.ts'

/** Where a jump to a message is asked for; absent: this tree has nobody who asks. */
export const EntryFocusContext = createContext<EntryFocus | null>(null)

const NEVER = () => () => {}
const NOTHING = () => null

// A run whose start is not among the entries read has no row: the page stays where it is.
function rowOf(
  target: RowTarget,
  rows: readonly string[],
  startOf: (run: string) => string | null,
  rowSaying: (message: string) => string | null,
): string | null {
  if ('message' in target) return rowSaying(target.message)
  if ('entry' in target) return rowFor(rows, target.entry)
  const start = startOf(target.run)
  return start === null ? null : rowFrom(rows, start)
}

// A message is shown in the middle of the page; a run is shown from its start.
const blockOf = (target: RowTarget): ScrollLogicalPosition => ('run' in target ? 'start' : 'center')

function saidIn(row: Element, { block, line }: SaidTarget): Element {
  if (line === null) return row
  const codes = row.querySelectorAll<HTMLElement>(
    `[data-passage="${CSS.escape(block)}"] .omne-code[data-line]`,
  )
  const over = [...codes].findLast(code => Number(code.dataset['line']) <= line)
  const lines = over?.querySelector('code')?.textContent.split('\n').length ?? 0
  return over !== undefined && line <= Number(over.dataset['line']) + lines ? over : row
}

const PASSAGES = 'p, li, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6'

function passageWithMost(row: Element, words: readonly string[]): Element | null {
  let [best, most] = [null as Element | null, 0]
  for (const passage of row.querySelectorAll(PASSAGES)) {
    const text = passage.textContent.toLowerCase()
    const held = words.filter(word => text.includes(word.toLowerCase())).length
    if (held > most) [best, most] = [passage, held]
  }
  return best
}

function placeIn(row: Element, target: RowTarget): Element {
  if ('message' in target) return saidIn(row, target)
  if (!('entry' in target) || target.words === undefined) return row
  return passageWithMost(row, target.words) ?? row
}

export function useSeeking(session: string): boolean {
  const focus = useContext(EntryFocusContext)
  const target = useSyncExternalStore(focus?.subscribe ?? NEVER, focus?.read ?? NOTHING)
  return target !== null && target.session === session && !('side' in target)
}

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

export type FurtherBack = Readonly<{
  further: boolean
  load: ((toward: Toward) => void) | null
  leaveEnd?: () => void
}>
const NOWHERE = () => null

export function useFurtherBack(
  older: Older | undefined,
  session: string | null,
  driver: SessionDriver,
) {
  const further = older !== undefined && !older.exhausted
  const ready = further && older.reading === null && session !== null
  const loadOlder = useMemo(
    () => (ready ? (toward: Toward) => driver.loadOlder(session, toward) : null),
    [ready, driver, session],
  )
  const loadPage = useMemo(() => (loadOlder === null ? null : () => loadOlder(null)), [loadOlder])
  return { further, loadOlder, loadPage }
}

// Shows what was asked for once its row is on the page (reading further back toward it while there is
// more), scrolls it into view and gives its key to mark. The ask is taken once shown or the start is reached.
export function useShownEntry(
  session: string,
  scroller: RefObject<HTMLElement | null>,
  rows: readonly string[],
  loaded: boolean,
  startOf: (run: string) => string | null,
  back: FurtherBack = { further: false, load: null },
  rowSaying: (message: string) => string | null = NOWHERE,
): string | null {
  const focus = useContext(EntryFocusContext)
  const target = useSyncExternalStore(focus?.subscribe ?? NEVER, focus?.read ?? NOTHING)
  const [found, setFound] = useState<string | null>(null)
  const { further, load, leaveEnd } = back
  useEffect(() => {
    if (focus === null || target === null || target.session !== session || !loaded) return
    if ('side' in target) return
    const row = rowOf(target, rows, startOf, rowSaying)
    if (row === null && further) {
      load?.('entry' in target ? { entry: target.entry } : 'somewhere')
      return
    }
    focus.take(row !== null)
    setFound(row)
    if (row === null) return
    leaveEnd?.()
    const node = scroller.current?.querySelector(`[data-entry="${row}"]`)
    if (node != null) placeIn(node, target).scrollIntoView({ block: blockOf(target) })
  }, [focus, target, session, loaded, rows, scroller, startOf, rowSaying, further, load, leaveEnd])
  return found
}
