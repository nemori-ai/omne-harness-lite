import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  EntryId,
  SessionAccess,
  SessionHistory,
  SessionId,
} from '@omne-harness/session-contract'

export type Read<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>
export type At = Readonly<{ tenant: TenantId; session: SessionId }>
/** `next` null: the end. `segment`: the one the first entry of the page was written in. */
export type HistoryPage = Readonly<{
  entries: readonly unknown[]
  next: string | null
  segment: number
}>
export type PageOf = (
  input: At & Readonly<{ after: string | null; cursor: string | null }>,
) => Promise<Read<HistoryPage>>
/** The history of a session and the access it is read with. Undefined: it cannot be read now. */
export type HistoryOf = (
  at: At,
) => Promise<
  Readonly<{ history: SessionHistory<unknown>; access: SessionAccess<unknown> }> | undefined
>

const UNAVAILABLE = { kind: 'unavailable' } as const
const PAGE_BYTES = 262_144

type Kept = Readonly<{ id: string; kind: string; payload: Parameters<typeof writeJsonText>[0] }>
/** An entry as plain data. */
export const plainEntry = ({ id, kind, payload }: Kept) => ({
  id,
  kind,
  payload: JSON.parse(writeJsonText(payload)) as unknown,
})

/** Pages of the entries of these kinds after an entry, oldest first; `after` null reads from the beginning. */
export function pagesOf(historyOf: HistoryOf, kinds: readonly string[]): PageOf {
  return async ({ after, cursor, ...at }) => {
    const found = await historyOf(at)
    if (found === undefined) return UNAVAILABLE
    const { history, access } = found
    const reading = { ...access, kinds, pageBytes: PAGE_BYTES }
    const first = () =>
      after === null
        ? history.begin({ ...reading, from: null, direction: 'forward' })
        : history.since({ ...reading, after: after as EntryId })
    const page = await (cursor === null ? first() : history.next({ ...access, cursor }))
    if (!('ok' in page)) return UNAVAILABLE
    const { entries, next, exhausted, segment = 1 } = page.ok
    const value = { entries: entries.map(plainEntry), next: exhausted ? null : next, segment }
    return { kind: 'read', value }
  }
}
