import { callRef, type GoalHistory, type PortRead } from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionCalls } from './ports.ts'
import { entriesSince, type Placed } from './thread.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
type Read = Extract<Awaited<ReturnType<GoalHistory['calls']>>, { kind: 'read' }>
type ObservedCall = Read['value'][number]
/** How many pages of the history of one segment one read of its calls takes before it says it could not tell. */
export const HISTORY_PAGE_LIMIT = 256

export type MadeCall = Readonly<{ tool: string; arguments: unknown; result: string }>
/** What a tool call was, and the text of it a judging reads. The assembly answers it: it knows the tools of the release. */
export type CallReading = Omit<ObservedCall, 'ref' | 'order'>
export type DescribeCall = (call: MadeCall) => CallReading
/** What came to be in the directory of the session by no call of it: what others changed there, or a command the system ran in it. */
export type HappenedBeside = CallReading & Readonly<{ ref: string; atMs: number }>
export type BesideCalls = (
  at: Readonly<{ tenant: TenantId; session: string }>,
) => Promise<PortRead<readonly HappenedBeside[]>>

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

const timeOf = (entry: unknown): number => {
  const { at } = (entry as Readonly<{ at?: unknown }> | null) ?? {}
  return typeof at === 'string' ? Date.parse(at) : Number.NaN
}

/** When each call was answered; an entry that does not tell is as late as the one before it. */
function answerTimes(entries: readonly Placed[]): ReadonlyMap<string, number> {
  const times = new Map<string, number>()
  let latest = Number.NEGATIVE_INFINITY
  for (const { segment, entry } of entries) {
    const time = timeOf(entry)
    if (!Number.isNaN(time)) latest = time
    const answer = answeredIn(blocksOf(entry))
    if (answer !== null) times.set(callRef(segment, answer.ref), latest)
  }
  return times
}

/** The calls of a history that is read by its segments: a provider may use the id of a call again in another one. What happened beside them stands where it happened. */
function callsIn(
  entries: readonly Placed[],
  describe: DescribeCall,
  beside: readonly HappenedBeside[],
): readonly ObservedCall[] {
  const segments = Map.groupBy(entries, ({ segment }) => segment)
  const calls = [...segments].flatMap(([segment, part]) =>
    madeCalls(part.map(({ entry }) => entry)).map(({ ref, ...call }) => ({
      ref: callRef(segment, ref),
      ...describe(call),
    })),
  )
  const times = answerTimes(entries)
  const begun = entries.map(({ entry }) => timeOf(entry)).find(time => !Number.isNaN(time))
  const left = beside
    .filter(({ atMs }) => begun !== undefined && atMs >= begun)
    .toSorted((one, other) => one.atMs - other.atMs)
  const all: Omit<ObservedCall, 'order'>[] = []
  const until = (time: number) => {
    while (left[0] !== undefined && left[0].atMs < time) {
      const { atMs: _at, ...happened } = left.shift()!
      all.push(happened)
    }
  }
  for (const call of calls) {
    until(times.get(call.ref) ?? Number.NEGATIVE_INFINITY)
    all.push(call)
  }
  until(Number.POSITIVE_INFINITY)
  return all.map((call, order) => ({ ...call, order }))
}

/** The tool calls of a session since a goal was set, read from its history and described by the assembly. */
export function createGoalHistory(
  calls: SessionCalls,
  describe: DescribeCall,
  beside: BesideCalls = async () => ({ kind: 'read', value: [] }),
): GoalHistory {
  async function read<T>(
    [tenant, session, since]: Parameters<GoalHistory['calls']>,
    none: T,
    of: (entries: readonly Placed[]) => T,
  ): Promise<PortRead<T>> {
    const legal = tenantCodec.parse(tenant)
    if (!legal.ok) return { kind: 'read', value: none }
    const at = { tenant: legal.value, session, since }
    const entries = await entriesSince(calls.callsAfter, at, HISTORY_PAGE_LIMIT)
    return entries === null ? UNAVAILABLE : { kind: 'read', value: of(entries) }
  }

  return {
    async calls(...at) {
      const legal = tenantCodec.parse(at[0])
      const happened = legal.ok
        ? await beside({ tenant: legal.value, session: at[1] }).catch(() => UNAVAILABLE)
        : ({ kind: 'read', value: [] } as const)
      if (happened.kind !== 'read') return UNAVAILABLE
      return read(at, [], entries => callsIn(entries, describe, happened.value))
    },
    said: (...at) =>
      read<string | null>(at, null, entries => {
        const current = entries.at(-1)?.segment
        return lastSaid(entries.filter(({ segment }) => segment === current).map(e => e.entry))
      }),
  }
}
