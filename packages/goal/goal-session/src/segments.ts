import type { GoalLines, PortRead, WorkLine, WorkSession } from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId, WorkPort } from '@omne-harness/session-contract'
import type { HistoryResults } from './ports.ts'
import { decodePosition } from './positions.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const lineIn = (text: string): WorkLine['line'] => text as unknown as WorkLine['line']
/** The entry a session ends its part of the work with. What comes after it is not of the line. */
export const HANDED_OFF = 'session.handed-off'

export const sessionOf = (session: WorkSession): SessionId => session as string as SessionId
export const addressOf = ({ line }: Pick<WorkLine, 'line'>): SessionId =>
  line as string as SessionId

/** A session that is a line of its own. */
export function ownWork(session: string): WorkLine {
  const only = session as WorkSession
  return { line: lineIn(session), segments: [only], created: true }
}

/** The lines of work as Session tells them. */
export function createGoalLines(lines: Pick<WorkPort, 'standing'>): GoalLines {
  return {
    async read(tenant, session): Promise<PortRead<WorkLine>> {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return { kind: 'read', value: ownWork(session) }
      const at = await lines.standing({ tenant: legal.value, session: session as SessionId })
      if (at.kind === 'unavailable') return UNAVAILABLE
      if (at.kind === 'none') return { kind: 'read', value: ownWork(session) }
      const created = at.kind === 'work'
      const through = created ? at.segments : [...at.segments, at.next]
      const segments = through as readonly string[] as unknown as WorkLine['segments']
      return { kind: 'read', value: { line: lineIn(at.line), segments, created } }
    },
  }
}

/** One session of a line from a place on: its number on the line, from 1, and the entry to read after. */
export type Segment = Readonly<{
  tenant: TenantId
  session: SessionId
  number: number
  after: string | null
}>

/** The sessions of a line from a place on, the first one first. Null: the place is not on this line. */
export function segmentsSince(
  tenant: TenantId,
  { segments }: WorkLine,
  since: string,
): readonly Segment[] | null {
  const place = decodePosition(since)
  const from = segments.findIndex(session => sessionOf(session) === place?.session)
  if (place === null || from === -1) return null
  return segments.slice(from).map((session, at) => ({
    tenant,
    session: sessionOf(session),
    number: from + at + 1,
    after: at === 0 ? place.entry : null,
  }))
}

type PageOf = (
  input: Pick<Segment, 'tenant' | 'session' | 'after'> & Readonly<{ cursor: string | null }>,
) => Promise<PortRead<HistoryResults>>

const endsPart = (entry: unknown): boolean =>
  (entry as Readonly<{ kind?: unknown }> | null)?.kind === HANDED_OFF

/** The entries of one session's part of the work, in pages of `limit` at most, until `sawEnough`, asked of every page, says so. Null: not readable, or longer than that. */
export async function entriesOf(
  pageOf: PageOf,
  { tenant, session, after }: Segment,
  limit: number,
  sawEnough: (page: readonly unknown[]) => boolean = () => false,
): Promise<readonly unknown[] | null> {
  const entries: unknown[] = []
  let cursor: string | null = null
  for (let page = 0; page < limit; page += 1) {
    const read: PortRead<HistoryResults> = await pageOf({ tenant, session, after, cursor }).catch(
      () => UNAVAILABLE,
    )
    if (read.kind !== 'read') return null
    const end = read.value.entries.findIndex(endsPart)
    const part = end === -1 ? read.value.entries : read.value.entries.slice(0, end)
    entries.push(...part)
    const enough = sawEnough(part)
    cursor = read.value.next
    if (enough || end !== -1 || cursor === null) return entries
  }
  return null
}
