import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { HistoryEntry, SessionFailure, SessionHistory } from './faces.ts'
import { NO_SUCH_SEGMENT, segmentRefusal } from './segment.ts'
import { segmentRange } from './testing-residents.ts'
import type { EntryId, SessionId } from './identity.ts'

/** Where a history read of the memory double stands; `inherited` counts the pages of the prefix given. */
export type Cursor = Readonly<{
  tenant: string
  session: SessionId
  kinds: readonly string[]
  direction: 'forward' | 'backward'
  /** Set for a read of one session of the thread: where its entries begin. */
  lower?: number
  upper: number
  scanned: number
  pageBytes: number
  inherited?: number
  withoutMessages?: true
}>

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

export function decodeCursor(text: string): Cursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    const cursor = parsed as Record<string, unknown>
    if (typeof cursor['tenant'] !== 'string' || typeof cursor['session'] !== 'string') return null
    if (!Array.isArray(cursor['kinds']) || typeof cursor['upper'] !== 'number') return null
    if (typeof cursor['scanned'] !== 'number' || typeof cursor['pageBytes'] !== 'number')
      return null
    if (cursor['direction'] !== 'forward' && cursor['direction'] !== 'backward') return null
    return cursor as Cursor
  } catch {
    return null
  }
}

type Held = Readonly<{ entries: readonly HistoryEntry[] }>
const wrong = (field: string, reason: string) => fail({ kind: 'invalid', field, reason } as const)

export function beginCursor(
  { entries }: Held,
  input: Parameters<SessionHistory<unknown>['begin']>[0],
): Outcome<Cursor, SessionFailure> {
  const { session, kinds, direction, pageBytes, from } = input
  if (!Number.isInteger(pageBytes) || pageBytes < 1)
    return wrong('pageBytes', 'not a positive integer')
  const refused = segmentRefusal(input)
  if (refused !== null) return fail(refused)
  const range = segmentRange(entries, input.segment)
  if (range === null) return fail(NO_SUCH_SEGMENT)
  const at = from === null ? null : entries.findIndex(entry => entry.id === from)
  if (at !== null && (at < range.lower || at >= range.upper))
    return wrong('from', 'not an entry of this session')
  const forward = direction === 'forward'
  const tenant = (tenantCodec.encode(input.tenant) as { ok: true; value: string }).value
  return succeed({
    tenant,
    session,
    kinds,
    direction,
    pageBytes,
    lower: range.lower,
    upper: forward ? range.upper : (at ?? range.upper),
    scanned: forward ? (at === null ? range.lower : at + 1) : 0,
    ...(input.withoutMessages === true ? { withoutMessages: true as const } : {}),
  })
}

export function sinceCursor(
  store: Readonly<{ entries: readonly HistoryEntry[] }>,
  input: Readonly<{
    tenant: TenantId
    session: SessionId
    after: EntryId
    kinds: readonly string[]
    pageBytes: number
  }>,
): Outcome<Cursor, SessionFailure> {
  if (!Number.isInteger(input.pageBytes) || input.pageBytes < 1)
    return fail({ kind: 'invalid', field: 'pageBytes', reason: 'not a positive integer' })
  const at = store.entries.findIndex(entry => entry.id === input.after)
  if (at === -1)
    return fail({ kind: 'invalid', field: 'after', reason: 'not an entry of this session' })
  return succeed({
    tenant: (tenantCodec.encode(input.tenant) as { ok: true; value: string }).value,
    session: input.session,
    kinds: input.kinds,
    direction: 'forward',
    upper: store.entries.length,
    scanned: at + 1,
    pageBytes: input.pageBytes,
  })
}

export const withoutMessage = (entry: HistoryEntry): HistoryEntry =>
  entry.payload.kind !== 'object'
    ? entry
    : {
        ...entry,
        payload: {
          kind: 'object',
          entries: entry.payload.entries.filter(({ key }) => key !== 'message'),
        },
      }

export function entryIn(
  entries: readonly HistoryEntry[],
  input: Readonly<{ entry: EntryId; kinds: readonly string[] }>,
): HistoryEntry | null {
  const shown = (kind: string) => input.kinds.length === 0 || input.kinds.includes(kind)
  return entries.find(each => each.id === input.entry && shown(each.kind)) ?? null
}
