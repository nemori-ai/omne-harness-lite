import type { PortRead } from '@omne-harness/goal'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { HistoryResults } from './ports.ts'
import { decodePosition } from './positions.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** The entry a segment of the work begins with. */
export const OPENED = 'session.opened'

/** An entry of a history and the segment of the work it was written in, from 1. */
export type Placed = Readonly<{ segment: number; entry: unknown }>

type Opened = Readonly<{ kind?: unknown; payload?: Readonly<{ ordinal?: unknown }> }>
const openedAs = (entry: unknown): number | null => {
  const { kind, payload } = (entry as Opened | null) ?? {}
  return kind === OPENED && typeof payload?.ordinal === 'number' ? payload.ordinal : null
}

function placed({ entries, segment }: HistoryResults): readonly Placed[] {
  let current = segment
  return entries.map(entry => {
    current = openedAs(entry) ?? current
    return { segment: current, entry }
  })
}

type PageOf = (
  input: Readonly<{
    tenant: TenantId
    session: SessionId
    after: string | null
    cursor: string | null
  }>,
) => Promise<PortRead<HistoryResults>>

/** The entries of a session from a place on, oldest first, until `sawEnough`, asked of every page, says so.
 * Null: the place is not in this session, a page is not readable, or a segment is not over after `limit` pages. */
export async function entriesSince(
  pageOf: PageOf,
  at: Readonly<{ tenant: TenantId; session: string; since: string }>,
  limit: number,
  sawEnough: (page: readonly Placed[]) => boolean = () => false,
): Promise<readonly Placed[] | null> {
  const place = decodePosition(at.since)
  if (place?.session !== at.session) return null
  const { tenant } = at
  const { session, entry: after } = place
  const entries: Placed[] = []
  let cursor: string | null = null
  let segment = 0
  for (let left = limit; left > 0; left -= 1) {
    const read: PortRead<HistoryResults> = await pageOf({ tenant, session, after, cursor }).catch(
      () => UNAVAILABLE,
    )
    if (read.kind !== 'read') return null
    const page = placed(read.value)
    entries.push(...page)
    cursor = read.value.next
    if (sawEnough(page) || cursor === null) return entries
    const reached = page.at(-1)?.segment ?? segment
    if (reached > segment) left = limit
    segment = reached
  }
  return null
}
