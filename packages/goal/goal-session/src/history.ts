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
/** What a reminder in the history tells of the files of the directory of the session: they were written there by no call of it. */
export type DescribeReminder = (text: string) => readonly CallReading[]
/** What came to be there since the last entry, and no entry tells of it yet. */
export type HappenedSince = CallReading & Readonly<{ ref: string }>
export type SinceTheLast = (
  at: Readonly<{ tenant: TenantId; session: string }>,
) => Promise<PortRead<readonly HappenedSince[]>>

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

type Made = MadeCall & Readonly<{ ref: string }>

/** For each entry the call it answers, or null. */
function answersIn(entries: readonly unknown[]): readonly (Made | null)[] {
  const asked = new Map<string, Asked>()
  return entries.map(entry => {
    const blocks = blocksOf(entry)
    for (const call of askedIn(blocks)) asked.set(call.ref, call)
    const answer = answeredIn(blocks)
    const call = answer === null ? undefined : asked.get(answer.ref)
    return answer === null || call === undefined ? null : { ...call, result: answer.result }
  })
}

export const madeCalls = (entries: readonly unknown[]): readonly Made[] =>
  answersIn(entries).filter(made => made !== null)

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

export type Describing = Readonly<{ ofCall: DescribeCall; ofReminder?: DescribeReminder }>
type Reading = Omit<ObservedCall, 'order'>

/** Where a reminder stands among the calls is where the files were written, as far as the session knows. */
function toldIn(entry: unknown, segment: number, reminder: DescribeReminder): readonly Reading[] {
  const { id, payload } = (entry as (Entry & { id?: unknown }) | null) ?? {}
  if (payload?.message?.role !== 'system_reminder') return []
  const text = blocksOf(entry).flatMap(block =>
    typeof block.text === 'string' ? [block.text] : [],
  )
  return reminder(text.join('\n')).map((reading, index) => ({
    ref: callRef(segment, `${String(id)}/${String(index)}`),
    ...reading,
  }))
}

/** The calls of a history that is read by its segments: a provider may use the id of a call again in another one. */
function callsIn(
  entries: readonly Placed[],
  { ofCall, ofReminder = () => [] }: Describing,
  since: readonly HappenedSince[],
): readonly ObservedCall[] {
  const segments = Map.groupBy(entries, ({ segment }) => segment)
  const read = [...segments].flatMap(([segment, part]) => {
    const answers = answersIn(part.map(({ entry }) => entry))
    return part.flatMap(({ entry }, index) => {
      const answered = answers[index] ?? null
      if (answered === null) return toldIn(entry, segment, ofReminder)
      const { ref, ...call } = answered
      return [{ ref: callRef(segment, ref), ...ofCall(call) }]
    })
  })
  return [...read, ...since].map((reading, order) => ({ ...reading, order }))
}

/** The tool calls of a session since a goal was set, read from its history and described by the assembly, and what was written beside them. */
export function createGoalHistory(
  calls: SessionCalls,
  describing: Describing,
  sinceTheLast: SinceTheLast = async () => ({ kind: 'read', value: [] }),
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
      const since = legal.ok
        ? await sinceTheLast({ tenant: legal.value, session: at[1] }).catch(() => UNAVAILABLE)
        : ({ kind: 'read', value: [] } as const)
      if (since.kind !== 'read') return UNAVAILABLE
      return read(at, [], entries => callsIn(entries, describing, since.value))
    },
    said: (...at) =>
      read<string | null>(at, null, entries => {
        const current = entries.at(-1)?.segment
        return lastSaid(entries.filter(({ segment }) => segment === current).map(e => e.entry))
      }),
  }
}
