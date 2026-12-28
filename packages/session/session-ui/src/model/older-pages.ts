import { decimal } from './entry-focus.ts'
import type { HistoryAnswer, HistoryRequest, Notice } from './session-machine.ts'

export type Toward = Readonly<{ entry: string }> | 'somewhere' | null

const PAGES_AT_ONCE = 20

type Read = Extract<HistoryAnswer, { outcome: 'succeeded' }>['body']

function isThere(toward: Toward, page: Read, pages: number): boolean {
  if (toward === null || page.next === null) return true
  if (toward === 'somewhere') return pages >= PAGES_AT_ONCE
  if (!decimal(toward.entry)) return true
  return page.entries.some(({ entryId }) => BigInt(entryId) <= BigInt(toward.entry))
}

/** Reads on and gives the pages as one: the conversation is drawn once for them all. */
export async function readToward(
  request: HistoryRequest,
  toward: Toward,
  read: (request: HistoryRequest) => Promise<HistoryAnswer>,
): Promise<HistoryAnswer> {
  const entries: Read['entries'][number][] = []
  let all: Extract<HistoryAnswer, { outcome: 'succeeded' }> | null = null
  let asked = request
  for (let pages = 1; ; pages += 1) {
    const answer = await read(asked)
    if (answer.outcome !== 'succeeded') return all ?? answer
    entries.push(...answer.body.entries)
    all = { ...answer, body: { ...answer.body, entries } }
    if (answer.body.next === null || isThere(toward, answer.body, pages)) return all
    asked = { cursor: answer.body.next }
  }
}

/** How far back the history on the page reaches, and the read that goes further back. */
export type Older = Readonly<{
  cursor: string | null
  exhausted: boolean
  reading: number | null
  asked: string | null
  issued: number
  failure: Notice | null
}>

/** A page of the history: it has no next exactly when it reached the start. */
export type OlderPage = Readonly<{ next: string | null }>

export const NO_OLDER: Older = {
  cursor: null,
  exhausted: false,
  reading: null,
  asked: null,
  issued: 0,
  failure: null,
}

const UNREAD: Notice = { kind: 'unavailable', text: '更早的历史暂时读不到，往上滑会再读。' }

/** Where the first page read from the end leaves the reading further back. */
export function olderAfterOpening(older: Older, page: OlderPage): Older {
  return { ...older, cursor: page.next, exhausted: page.next === null }
}

/** A read further back, unless one is under way or the start was reached. */
export function askOlder(older: Older): Readonly<{ older: Older; request: HistoryRequest }> | null {
  if (older.reading !== null || older.exhausted) return null
  const token = older.issued + 1
  return {
    older: { ...older, reading: token, issued: token, asked: older.cursor, failure: null },
    request: { cursor: older.cursor },
  }
}

/** A page further back arrived: the next read starts where it ended. */
export function olderRead(older: Older, page: OlderPage): Older {
  return { ...older, reading: null, asked: null, cursor: page.next, exhausted: page.next === null }
}

/** The cursor was refused (it outlived the key that signed it): the next read starts from the end again. */
export function olderRestarted(older: Older): Older {
  return { ...older, cursor: null, reading: null, asked: null }
}

export function olderUnread(older: Older): Older {
  return { ...older, reading: null, asked: null, failure: UNREAD }
}
