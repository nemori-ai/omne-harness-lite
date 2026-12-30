import { callRef, type GoalHistory, type PortRead } from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionCalls } from './ports.ts'
import {
  answersIn,
  askedIn,
  blocksOf,
  entriesSince,
  type Entry,
  type MadeCall,
  type Placed,
} from '@omne-harness/session-reading'

const UNAVAILABLE = { kind: 'unavailable' } as const
type Read = Extract<Awaited<ReturnType<GoalHistory['calls']>>, { kind: 'read' }>
type ObservedCall = Read['value'][number]
/** How many pages of the history of one segment one read of its calls takes before it says it could not tell. */
export const HISTORY_PAGE_LIMIT = 256

/** What a tool call was, and the text of it a judging reads. The assembly answers it: it knows the tools of the release. */
export type CallReading = Omit<ObservedCall, 'ref' | 'order'>
export type DescribeCall = (call: MadeCall) => CallReading
export type DescribeReminder = (text: string) => readonly CallReading[]
export type HappenedSince = CallReading & Readonly<{ ref: string }>
export type SinceTheLast = (
  at: Readonly<{ tenant: TenantId; session: string }>,
) => Promise<PortRead<readonly HappenedSince[]>>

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
