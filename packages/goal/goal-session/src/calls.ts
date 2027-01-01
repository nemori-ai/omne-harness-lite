import {
  callRef,
  callsMeant,
  type CitedCall,
  type GoalCalls,
  type PortRead,
} from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { segmentOf, type SessionId } from '@omne-harness/session-contract'
import type { SessionCalls } from './ports.ts'
import { entriesBackTo, entriesSince, type Placed } from '@omne-harness/session-reading'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** How many pages one check reads from either end of what came after the goal was set before it says it could not tell. */
export const CITED_PAGE_LIMIT = 64

type Block = Readonly<{ kind?: unknown; callId?: unknown }>
type Payload = Readonly<{ message?: Readonly<{ blocks?: readonly Block[] }> }>

/** The call ids the tool results of these entries answer. An entry of another shape answers none. */
export function answeredCalls(entries: readonly unknown[]): readonly string[] {
  return entries.flatMap(entry => {
    const blocks = (entry as Readonly<{ payload?: Payload }> | null)?.payload?.message?.blocks ?? []
    return blocks.flatMap(block =>
      block.kind === 'tool_result' && typeof block.callId === 'string' ? [block.callId] : [],
    )
  })
}

const namesIn = (placed: readonly Placed[]): readonly string[] =>
  placed.flatMap(({ segment, entry }) => answeredCalls([entry]).map(id => callRef(segment, id)))

/** The calls answered after a place, as far as it takes to see these: from the newest back, and where that does not reach, from the place on. */
async function answered(
  calls: SessionCalls,
  from: Readonly<{ tenant: TenantId; session: SessionId; since: string }>,
  wanted: readonly string[],
): Promise<ReadonlySet<string> | null> {
  const all = (names: readonly string[]) => {
    const seen = new Set<string>()
    return (page: readonly Placed[]) => {
      for (const name of namesIn(page)) seen.add(name)
      return names.every(name => seen.has(name))
    }
  }
  const back = await entriesBackTo(calls.resultsBack, from, CITED_PAGE_LIMIT, all(wanted))
  const near = new Set(namesIn(back?.entries ?? []))
  if (back?.whole === true) return near
  const rest = wanted.filter(name => !near.has(name))
  const on = await entriesSince(calls.resultsAfter, from, CITED_PAGE_LIMIT, all(rest))
  return on === null ? null : new Set([...near, ...namesIn(on)])
}

/** The tool calls an agent cites, checked against the history of its session after the goal was set. */
export function createGoalCalls(calls: SessionCalls): GoalCalls {
  return {
    async cited(tenant, session, refs, since): Promise<PortRead<readonly CitedCall[]>> {
      const legal = tenantCodec.parse(tenant)
      if (refs.length === 0 || !legal.ok) return { kind: 'read', value: [] }
      const at = { tenant: legal.value, session: session as SessionId }
      const now = await calls.work.standing(at).catch(() => UNAVAILABLE)
      if (now.kind !== 'work') return UNAVAILABLE
      const own = segmentOf(now.work)
      const asked = refs.map(given => ({
        given,
        meant: callsMeant(given, own).map(({ segment, id }) => callRef(segment, id)),
      }))
      const likeliest = asked.flatMap(({ meant }) => meant.slice(0, 1))
      const real = await answered(calls, { ...at, since }, likeliest)
      if (real === null) return UNAVAILABLE
      const value = asked.flatMap(({ given, meant }) => {
        const ref = meant.find(name => real.has(name))
        return ref === undefined ? [] : [{ given, ref }]
      })
      return { kind: 'read', value }
    },
  }
}
