import { callRef, type GoalHistory, type PortRead, type WorkLine } from '@omne-harness/goal'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionCalls } from './ports.ts'
import { encodePosition } from './positions.ts'
import { entriesOf, segmentsSince, type Segment } from './segments.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
type Read = Extract<Awaited<ReturnType<GoalHistory['calls']>>, { kind: 'read' }>
type ObservedCall = Read['value'][number]
/** How many pages of the history of one session one read of its calls takes before it says it could not tell. */
export const HISTORY_PAGE_LIMIT = 256

export type MadeCall = Readonly<{ tool: string; arguments: unknown; result: string }>
/** What a tool call was, and the text of it a judging reads. The assembly answers it: it knows the tools of the release. */
export type CallReading = Omit<ObservedCall, 'ref' | 'order'>
export type DescribeCall = (call: MadeCall) => CallReading

type Tagged = Readonly<{
  kind?: unknown
  value?: unknown
  lexeme?: unknown
  entries?: unknown
  items?: unknown
}>
type Block = Readonly<{
  kind?: unknown
  callId?: unknown
  name?: unknown
  arguments?: unknown
  raw?: unknown
  text?: unknown
}>
type Entry = Readonly<{
  payload?: Readonly<{ message?: Readonly<{ role?: unknown; blocks?: readonly Block[] }> }>
}>

/** The plain data of a JSON value kept in its tagged form; a value of another shape is kept as it is. */
export function plainOf(value: unknown): unknown {
  const tagged = value as Tagged | null
  if (typeof tagged !== 'object' || tagged === null) return value
  if (tagged.kind === 'object' && Array.isArray(tagged.entries))
    return Object.fromEntries(
      (tagged.entries as readonly Readonly<{ key: string; value: unknown }>[]).map(entry => [
        entry.key,
        plainOf(entry.value),
      ]),
    )
  if (tagged.kind === 'array' && Array.isArray(tagged.items)) return tagged.items.map(plainOf)
  if (tagged.kind === 'number') return Number(tagged.lexeme)
  if (tagged.kind === 'null') return null
  return 'value' in tagged ? tagged.value : value
}

type Asked = Readonly<{ ref: string; tool: string; arguments: unknown }>

const blocksOf = (entry: unknown): readonly Block[] =>
  (entry as Entry | null)?.payload?.message?.blocks ?? []

function askedIn(blocks: readonly Block[]): readonly Asked[] {
  return blocks.flatMap(({ kind, callId: ref, name: tool, arguments: given, raw }) =>
    (kind === 'tool_call' || kind === 'tool_call_unparsed') &&
    typeof ref === 'string' &&
    typeof tool === 'string'
      ? [{ ref, tool, arguments: kind === 'tool_call' ? plainOf(given) : raw }]
      : [],
  )
}

function answeredIn(blocks: readonly Block[]): Readonly<{ ref: string; result: string }> | null {
  const [head, ...rest] = blocks
  if (head?.kind !== 'tool_result' || typeof head.callId !== 'string') return null
  const texts = rest.flatMap(block => (typeof block.text === 'string' ? [block.text] : []))
  return { ref: head.callId, result: texts.join('\n') }
}

export function madeCalls(
  entries: readonly unknown[],
): readonly (MadeCall & Readonly<{ ref: string }>)[] {
  const asked = new Map<string, Asked>()
  const made: (MadeCall & { ref: string })[] = []
  for (const entry of entries) {
    const blocks = blocksOf(entry)
    for (const call of askedIn(blocks)) asked.set(call.ref, call)
    const answer = answeredIn(blocks)
    const call = answer === null ? undefined : asked.get(answer.ref)
    if (answer !== null && call !== undefined) made.push({ ...call, result: answer.result })
  }
  return made
}

/** What the agent said in the last of these entries it wrote, when it asked for no tool there; null otherwise. */
export function lastSaid(entries: readonly unknown[]): string | null {
  const last = entries.findLast(
    entry => (entry as Entry | null)?.payload?.message?.role === 'assistant',
  )
  const blocks = blocksOf(last)
  if (askedIn(blocks).length > 0) return null
  const said = blocks
    .flatMap(block => (block.kind === 'text' && typeof block.text === 'string' ? [block.text] : []))
    .join('\n')
    .trim()
  return said === '' ? null : said
}

type LineCall = Omit<ObservedCall, 'order'>

/** The tool calls of a line of work since a goal was set, read from the history of each of its sessions and described by the assembly. */
export function createGoalHistory(calls: SessionCalls, describe: DescribeCall): GoalHistory {
  /** The calls of the sessions that ended their part, kept as long as the reading of the line they were read for: their part does not change. */
  const closed = new WeakMap<WorkLine, Map<string, readonly LineCall[]>>()

  async function callsOf(segment: Segment): Promise<readonly LineCall[] | null> {
    const entries = await entriesOf(calls.callsAfter, segment, HISTORY_PAGE_LIMIT)
    if (entries === null) return null
    return madeCalls(entries).map(({ ref, ...call }) => ({
      ref: callRef(segment.number, ref),
      ...describe(call),
    }))
  }

  async function callsOn(work: WorkLine, segment: Segment): Promise<readonly LineCall[] | null> {
    if (segment.number === work.segments.length) return callsOf(segment)
    const kept = closed.get(work) ?? new Map<string, readonly LineCall[]>()
    closed.set(work, kept)
    const key = encodePosition({ session: segment.session, entry: segment.after })
    const made = kept.get(key) ?? (await callsOf(segment))
    if (made !== null) kept.set(key, made)
    return made
  }

  return {
    async calls(tenant, work, since): Promise<PortRead<readonly ObservedCall[]>> {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return { kind: 'read', value: [] }
      const segments = segmentsSince(legal.value, work, since)
      if (segments === null) return UNAVAILABLE
      const made: LineCall[] = []
      for (const segment of segments) {
        const part = await callsOn(work, segment)
        if (part === null) return UNAVAILABLE
        made.push(...part)
      }
      return { kind: 'read', value: made.map((call, order) => ({ ...call, order })) }
    },
    async said(tenant, work, since) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return { kind: 'read', value: null }
      const head = segmentsSince(legal.value, work, since)?.at(-1)
      if (head === undefined) return UNAVAILABLE
      const entries = await entriesOf(calls.callsAfter, head, HISTORY_PAGE_LIMIT)
      return entries === null ? UNAVAILABLE : { kind: 'read', value: lastSaid(entries) }
    },
  }
}
