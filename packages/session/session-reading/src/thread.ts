import type { TenantId } from '@omne-harness/legal-identity'
import type { HistoryPage, PageBack, PageOf, Read } from './pages.ts'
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

function placed({ entries, segment }: HistoryPage): readonly Placed[] {
  let current = segment
  return entries.map(entry => {
    current = openedAs(entry) ?? current
    return { segment: current, entry }
  })
}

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
    const read: Read<HistoryPage> = await pageOf({ tenant, session, after, cursor }).catch(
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

const isAt = (place: string | null, entry: unknown): boolean =>
  place !== null && (entry as Readonly<{ id?: unknown }> | null)?.id === place

/** The same from the newest entry back to the place. `whole` false: `limit` pages did not reach it, nor what `sawEnough` waits for. */
export async function entriesBackTo(
  pageBack: PageBack,
  at: Readonly<{ tenant: TenantId; session: string; since: string }>,
  limit: number,
  sawEnough: (page: readonly Placed[]) => boolean,
): Promise<Readonly<{ entries: readonly Placed[]; whole: boolean }> | null> {
  const place = decodePosition(at.since)
  if (place?.session !== at.session) return null
  const { tenant } = at
  const { session, entry: after } = place
  const pages: (readonly Placed[])[] = []
  const answer = (whole: boolean) => ({ entries: pages.toReversed().flat(), whole })
  let cursor: string | null = null
  for (let left = limit; left > 0; left -= 1) {
    const read: Read<HistoryPage> = await pageBack({ tenant, session, cursor }).catch(
      () => UNAVAILABLE,
    )
    if (read.kind !== 'read') return null
    const page = placed(read.value)
    const from = page.findIndex(({ entry }) => isAt(after, entry))
    const later = page.slice(from + 1)
    pages.push(later)
    if (from >= 0 || sawEnough(later)) return answer(true)
    cursor = read.value.next
    if (cursor === null) return after === null ? answer(true) : null
  }
  return answer(false)
}
