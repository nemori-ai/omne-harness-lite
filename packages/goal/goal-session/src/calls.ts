import {
  callRef,
  callsMeant,
  type CitedCall,
  type GoalCalls,
  type PortRead,
} from '@omne-harness/goal'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionCalls } from './ports.ts'
import { entriesOf, segmentsSince, type Segment } from './segments.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** How many pages of the history of one session one check reads before it says it could not tell. */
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

/** The tool calls an agent cites, checked against the history of its line of work after the goal was set. */
export function createGoalCalls(calls: SessionCalls): GoalCalls {
  /** Which of these ids the session answered a call of. Null: it could not be told. */
  async function answeredIn(segment: Segment, ids: ReadonlySet<string>) {
    const found = new Set<string>()
    const sawEnough = (page: readonly unknown[]) => {
      for (const id of answeredCalls(page)) if (ids.has(id)) found.add(id)
      return found.size === ids.size
    }
    const read = await entriesOf(calls.resultsAfter, segment, CITED_PAGE_LIMIT, sawEnough)
    return read === null ? null : found
  }

  return {
    async cited(tenant, work, refs, since): Promise<PortRead<readonly CitedCall[]>> {
      const legal = tenantCodec.parse(tenant)
      if (refs.length === 0 || !legal.ok) return { kind: 'read', value: [] }
      const segments = segmentsSince(legal.value, work, since)
      if (segments === null) return UNAVAILABLE
      const asked = refs.map(given => ({ given, meant: callsMeant(given, work.segments.length) }))
      const real = new Set<string>()
      for (const segment of segments) {
        const ids = asked.flatMap(({ meant }) =>
          meant.flatMap(call => (call.segment === segment.number ? [call.id] : [])),
        )
        if (ids.length === 0) continue
        const found = await answeredIn(segment, new Set(ids))
        if (found === null) return UNAVAILABLE
        for (const id of found) real.add(callRef(segment.number, id))
      }
      const value = asked.flatMap(({ given, meant }) => {
        const ref = meant
          .map(({ segment, id }) => callRef(segment, id))
          .find(name => real.has(name))
        return ref === undefined ? [] : [{ given, ref }]
      })
      return { kind: 'read', value }
    },
  }
}
