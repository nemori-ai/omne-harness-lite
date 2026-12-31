import {
  callRef,
  callsMeant,
  type CitedCall,
  type GoalCalls,
  type PortRead,
} from '@omne-harness/goal'
import { tenantCodec } from '@omne-harness/legal-identity'
import { segmentOf, type SessionId } from '@omne-harness/session-contract'
import type { SessionCalls } from './ports.ts'
import { entriesSince, type Placed } from '@omne-harness/session-reading'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** How many pages of the history of one segment one check reads before it says it could not tell. */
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
      const real = new Set<string>()
      const likeliest = asked.flatMap(({ meant }) => meant.slice(0, 1))
      const sawEnough = (page: readonly Placed[]) => {
        for (const { segment, entry } of page)
          for (const id of answeredCalls([entry])) real.add(callRef(segment, id))
        return likeliest.every(ref => real.has(ref))
      }
      const from = { ...at, since }
      if ((await entriesSince(calls.resultsAfter, from, CITED_PAGE_LIMIT, sawEnough)) === null)
        return UNAVAILABLE
      const value = asked.flatMap(({ given, meant }) => {
        const ref = meant.find(name => real.has(name))
        return ref === undefined ? [] : [{ given, ref }]
      })
      return { kind: 'read', value }
    },
  }
}
