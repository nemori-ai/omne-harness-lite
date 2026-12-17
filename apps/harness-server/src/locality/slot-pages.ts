/** One page a slot answered: its entries in its own order, the count with no date, and its own cursor. */
export type SlotPage<E> = Readonly<{ entries: readonly E[]; undated: number; next: string | null }>

export type PageRead<E, F> = Readonly<{ ok: SlotPage<E> }> | Readonly<{ failure: F }>

/** Where a slot is: the start of the page last read there, how many of it are given, or read through. */
type Part = Readonly<{ start: string | null; skip: number; done: boolean }>
type Merged = Readonly<{ f: string; l: number; u: number; s: readonly Part[] }>

export type MergedPagesInput<E, F> = Readonly<{
  slots: readonly string[]
  /** What the query was: a cursor of another query is refused. */
  fingerprint: string
  after: string | null
  limit: number
  order: 'ascending' | 'descending'
  at(entry: E): number
  read(slot: string, after: string | null, limit: number): Promise<PageRead<E, F>>
}>

const PREFIX = 'xs1.'
/** A slot that keeps answering empty pages is read again at the next page, not without end. */
const MAX_PAGES = 64
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0

const isPart = (value: unknown): value is Part => {
  if (typeof value !== 'object' || value === null) return false
  const { start, skip, done } = value as Record<string, unknown>
  return (start === null || typeof start === 'string') && count(skip) && typeof done === 'boolean'
}

function openCursor(cursor: string, fingerprint: string, slots: number): Merged | undefined {
  if (!cursor.startsWith(PREFIX)) return undefined
  try {
    const raw: unknown = JSON.parse(
      Buffer.from(cursor.slice(PREFIX.length), 'base64url').toString(),
    )
    if (typeof raw !== 'object' || raw === null) return undefined
    const { f, l, u, s } = raw as Record<string, unknown>
    if (f !== fingerprint || !count(l) || l === 0 || !count(u)) return undefined
    if (!Array.isArray(s) || s.length !== slots || !s.every(isPart)) return undefined
    return s.every(part => part.skip < l) ? { f, l, u, s } : undefined
  } catch {
    return undefined
  }
}

const sealCursor = (merged: Merged): string =>
  PREFIX + Buffer.from(JSON.stringify(merged)).toString('base64url')

/** What one slot has to give next: the pages from its start on, read until a page's worth is in hand. */
type Window<E> = Readonly<{
  pages: readonly (SlotPage<E> & { start: string | null })[]
  skip: number
}>

async function windowOf<E, F>(
  input: MergedPagesInput<E, F>,
  slot: string,
  part: Part,
  size: number,
): Promise<Window<E> | Readonly<{ failure: F }>> {
  const pages: (SlotPage<E> & { start: string | null })[] = []
  let start = part.start
  let held = -part.skip
  for (;;) {
    const read = await input.read(slot, start, size)
    if ('failure' in read) return read
    pages.push({ ...read.ok, start })
    held += read.ok.entries.length
    const enough = held >= input.limit || pages.length >= MAX_PAGES
    if (enough || read.ok.next === null) return { pages, skip: part.skip }
    start = read.ok.next
  }
}

const offered = <E>(window: Window<E>): readonly E[] =>
  window.pages.flatMap(page => page.entries).slice(window.skip)

function advance<E>(window: Window<E>, taken: number): Part {
  let rest = window.skip + taken
  for (const page of window.pages) {
    if (rest < page.entries.length) return { start: page.start, skip: rest, done: false }
    rest -= page.entries.length
    if (page.next === null) return { start: null, skip: 0, done: true }
  }
  const last = window.pages[window.pages.length - 1]
  return { start: last?.next ?? null, skip: 0, done: last?.next === null }
}

type Taken<E> = Readonly<{ entry: E; slot: number; at: number }>

const fresh = <E, F>(input: MergedPagesInput<E, F>): Merged => ({
  f: input.fingerprint,
  l: input.limit,
  u: 0,
  s: input.slots.map(() => ({ start: null, skip: 0, done: false })),
})

async function windowsOf<E, F>(
  input: MergedPagesInput<E, F>,
  opened: Merged,
): Promise<(Window<E> | null)[] | Readonly<{ failure: F }>> {
  const windows: (Window<E> | null)[] = []
  for (const [index, part] of opened.s.entries()) {
    if (part.done) {
      windows.push(null)
      continue
    }
    const window = await windowOf(input, input.slots[index] as string, part, opened.l)
    if ('failure' in window) return window
    windows.push(window)
  }
  return windows
}

function takenFrom<E, F>(
  input: MergedPagesInput<E, F>,
  windows: readonly (Window<E> | null)[],
): readonly Taken<E>[] {
  const sign = input.order === 'ascending' ? 1 : -1
  const pool: Taken<E>[] = windows.flatMap((window, slot) =>
    window === null
      ? []
      : offered(window)
          .slice(0, input.limit)
          .map(entry => ({ entry, slot, at: input.at(entry) })),
  )
  pool.sort((a, b) => sign * (a.at - b.at) || a.slot - b.slot)
  return pool.slice(0, input.limit)
}

/** Pages of every slot merged into one order; each slot is read until it has a page's worth past its place. */
export async function mergedPages<E, F>(
  input: MergedPagesInput<E, F>,
): Promise<PageRead<E, F> | Readonly<{ cursor: 'invalid' }>> {
  const opened =
    input.after === null
      ? fresh(input)
      : openCursor(input.after, input.fingerprint, input.slots.length)
  if (opened === undefined || input.limit > opened.l) return { cursor: 'invalid' }
  const windows = await windowsOf(input, opened)
  if ('failure' in windows) return windows
  const taken = takenFrom(input, windows)
  const parts = opened.s.map((part, slot) => {
    const window = windows[slot]
    if (window === null || window === undefined) return part
    return advance(window, taken.filter(item => item.slot === slot).length)
  })
  const undated =
    input.after === null
      ? windows.reduce((sum, window) => sum + (window?.pages[0]?.undated ?? 0), 0)
      : opened.u
  const next = parts.every(part => part.done)
    ? null
    : sealCursor({ f: opened.f, l: opened.l, u: undated, s: parts })
  return { ok: { entries: taken.map(item => item.entry), undated, next } }
}
