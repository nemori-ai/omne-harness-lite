import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
import { bringToMiddle, markWords, soughtPassage, unfold, unfolded } from './sought-passage.ts'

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

function showWords(row: Element, scroller: Element, words: readonly string[]): boolean {
  const sought = soughtPassage(row, words)
  if (sought === null) return false
  const show = () => bringToMiddle(sought, scroller)
  if (unfold(sought, row)) void unfolded(row).then(show)
  else show()
  markWords(sought.words)
  return true
}

function show(row: Element, scroller: Element, target: RowTarget): void {
  markWords([])
  if ('entry' in target && showWords(row, scroller, target.words ?? [])) return
  const place = 'message' in target ? saidIn(row, target) : row
  place.scrollIntoView({ block: blockOf(target) })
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
  unread?: boolean
  leaveEnd?: () => void
}>
const NOWHERE = () => null

export function useFurtherBack(
  older: Older | undefined,
  session: string | null,
  driver: SessionDriver,
  leaveEnd: () => void,
) {
  const further = older !== undefined && !older.exhausted
  const ready = further && older.reading === null && session !== null
  const load = useMemo(
    () => (ready ? (toward: Toward) => driver.loadOlder(session, toward) : null),
    [ready, driver, session],
  )
  const loadPage = useMemo(() => (load === null ? null : () => load(null)), [load])
  return { back: { further, load, unread: ready && older.failure !== null, leaveEnd }, loadPage }
}

// Shows what was asked for once its row is on the page (reading further back toward it while there is
// more), scrolls it into view and gives its key to mark. The ask is taken once shown, or once no more can be read.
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
  const { further, load, leaveEnd, unread = false } = back
  const tried = useRef<typeof target>(null)
  useEffect(() => {
    if (focus === null || target === null || target.session !== session || !loaded) return
    if ('side' in target) return
    const row = rowOf(target, rows, startOf, rowSaying)
    if (row === null && further && !(unread && tried.current === target)) {
      if (load !== null) tried.current = target
      load?.('entry' in target ? { entry: target.entry } : 'somewhere')
      return
    }
    focus.take(row !== null)
    setFound(row)
    if (row === null) return
    leaveEnd?.()
    const page = scroller.current
    const node = page?.querySelector(`[data-entry="${row}"]`)
    if (page !== null && node != null) show(node, page, target)
  }, [
    focus,
    target,
    session,
    loaded,
    rows,
    scroller,
    startOf,
    rowSaying,
    further,
    load,
    leaveEnd,
    unread,
  ])
  useEffect(() => () => markWords([]), [session])
  return found
}
