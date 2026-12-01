import type { HistoryRequest, Notice } from './session-machine.ts'

/** How far back the history on the page reaches, and the read that goes further back. */
export type Older = Readonly<{
  cursor: string | null
  exhausted: boolean
  reading: number | null
  asked: string | null
  issued: number
  failure: Notice | null
}>

export type OlderPage = Readonly<{ next: string | null; exhausted: boolean }>

export const NO_OLDER: Older = {
  cursor: null,
  exhausted: false,
  reading: null,
  asked: null,
  issued: 0,
  failure: null,
}

const UNREAD: Notice = { kind: 'unavailable', text: '更早的历史暂时读不到，往上滑会再读。' }

const reachedStart = (page: OlderPage): boolean => page.exhausted || page.next === null

/** Where the first page read from the end leaves the reading further back. */
export function olderAfterOpening(older: Older, page: OlderPage): Older {
  return reachedStart(page)
    ? { ...older, cursor: null, exhausted: true }
    : { ...older, cursor: page.next, exhausted: false }
}

/** A read further back, unless one is under way or the start was reached. */
export function askOlder(older: Older): Readonly<{ older: Older; request: HistoryRequest }> | null {
  if (older.reading !== null || older.exhausted) return null
  const token = older.issued + 1
  return {
    older: { ...older, reading: token, issued: token, asked: older.cursor, failure: null },
    request: older.cursor === null ? { cursor: null } : { cursor: older.cursor },
  }
}

/** A page further back arrived: the next read starts where it ended. */
export function olderRead(older: Older, page: OlderPage): Older {
  const settled = { ...older, reading: null, asked: null }
  return reachedStart(page)
    ? { ...settled, cursor: null, exhausted: true }
    : { ...settled, cursor: page.next }
}

/** The cursor was refused (it outlived the key that signed it): the next read starts from the end again. */
export function olderRestarted(older: Older): Older {
  return { ...older, cursor: null, reading: null, asked: null }
}

export function olderUnread(older: Older): Older {
  return { ...older, reading: null, asked: null, failure: UNREAD }
}
