import type { CitedCall, LineCalls } from '@omne-harness/long-run'
import { tenantCodec } from '@omne-harness/legal-identity'
import { segmentOf, type SessionId } from '@omne-harness/session-contract'
import {
  answersIn,
  blocksOf,
  describeCall,
  entriesBackTo,
  type Made,
  type Placed,
} from '@omne-harness/session-reading'
import type { LineReads } from './ports.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** How many pages back from the newest entry a cited call is looked for. One further back is not found. */
export const CITED_PAGE_LIMIT = 64
const QUALIFIED = /^s([1-9][0-9]*):(.+)$/u

/** A call of a line by the session of it that made it, from 1, and its id there: an id may come again in another one. */
const nameOf = (segment: number, id: string): string => `s${String(segment)}:${id}`
/** The calls a citation may mean, the likeliest first: the one it names in full, then its id in the session that cites it. */
function meant(given: string, own: number): readonly string[] {
  return QUALIFIED.test(given) ? [given, nameOf(own, given)] : [nameOf(own, given)]
}

function madeIn(placed: readonly Placed[]): ReadonlyMap<string, Made> {
  const segments = Map.groupBy(placed, ({ segment }) => segment)
  const made = [...segments].flatMap(([segment, part]) =>
    answersIn(part.map(({ entry }) => entry)).flatMap(call =>
      call === null ? [] : [[nameOf(segment, call.ref), call] as const],
    ),
  )
  return new Map(made)
}

/** Whether each of these calls was seen both asked for and answered, in the pages told of so far. */
function seenWhole(names: readonly string[]): (page: readonly Placed[]) => boolean {
  const seen = { tool_result: new Set<string>(), asked: new Set<string>() }
  return page => {
    for (const { segment, entry } of page)
      for (const { kind, callId } of blocksOf(entry))
        if (typeof callId === 'string')
          seen[kind === 'tool_result' ? kind : 'asked'].add(nameOf(segment, callId))
    return names.every(name => seen.tool_result.has(name) && seen.asked.has(name))
  }
}

type Stops = Pick<LineCalls, 'stop'>

/** The calls an agent cites, checked against the history of its line, and the calls that ask the person. */
export function createLineCalls(reads: LineReads, { stop }: Stops): LineCalls {
  return {
    async cited(tenant, session, refs, since) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok || refs.length === 0) return { kind: 'read', value: [] }
      const at = { tenant: legal.value, session: session as SessionId }
      const now = await reads.work.standing(at).catch(() => UNAVAILABLE)
      if (now.kind !== 'work') return UNAVAILABLE
      const from = { tenant: legal.value, session, since }
      const own = segmentOf(now.work)
      const likeliest = refs.flatMap(given => meant(given, own).slice(0, 1))
      const sawEnough = seenWhole(likeliest)
      const back = await entriesBackTo(reads.doneBack, from, CITED_PAGE_LIMIT, sawEnough)
      if (back === null) return UNAVAILABLE
      const made = madeIn(back.entries)
      const value = refs.flatMap((given): CitedCall[] => {
        const ref = meant(given, own).find(name => made.has(name))
        const call = ref === undefined ? undefined : made.get(ref)
        if (ref === undefined || call === undefined) return []
        const { path } = describeCall(call)
        return [{ given, ref, paths: path === null ? [] : [path] }]
      })
      return { kind: 'read', value }
    },

    async ended(tenant, session, calls) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return UNAVAILABLE
      const at = { tenant: legal.value, session: session as SessionId }
      const now = await reads.work.standing(at).catch(() => UNAVAILABLE)
      if (now.kind !== 'work') return UNAVAILABLE
      const live = new Set(
        (now.work.backgroundCalls ?? []).flatMap(({ producer, settled, ended }) =>
          settled === undefined && ended === undefined ? [producer.call as string] : [],
        ),
      )
      return { kind: 'read', value: calls.filter(call => !live.has(call)) }
    },
    stop,
  }
}
