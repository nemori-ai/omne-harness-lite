import type { JsonValue } from '@omne-harness/sql-contract'
import type { ExecutionEvent, ExecutionRecordEventsPage } from './execution-record-codec.ts'

const KEPT_EVENTS = 512

type Page = Extract<ExecutionRecordEventsPage, { kind: 'events' }>
type Head = Omit<Page, 'events' | 'next' | 'kind'>
type Touched = Readonly<{ execution: string; page: Page | null }>

// `events` run without a gap from `first` to `last`.
type Kept = Readonly<{ first: bigint; last: bigint; head: Head; events: readonly ExecutionEvent[] }>

export type KeptExecutions = Map<string, Kept>

export type KeptEventsRead = Readonly<{
  revision: string
  receipt: NonNullable<JsonValue>
  emittedThrough: string
  ended: JsonValue
  events: readonly ExecutionEvent[]
}>

const sequenceOf = (event: ExecutionEvent): bigint => BigInt(event.sequence)

function folded(before: Kept | undefined, page: Page): Kept | null {
  const { events, next: _next, kind: _kind, ...head } = page
  const first = events[0] === undefined ? null : sequenceOf(events[0])
  const last = (start: bigint) => start + BigInt(events.length) - 1n
  if (before !== undefined && (first === null || first === before.last + 1n)) {
    const all = [...before.events, ...events]
    if (all.length > KEPT_EVENTS) return null
    return { first: before.first, last: last(before.last + 1n), head, events: all }
  }
  if (first === null || events.length > KEPT_EVENTS) return null
  return { first, last: last(first), head, events: [...events] }
}

export function keptAfter(executions: KeptExecutions, carried: JsonValue): KeptExecutions {
  for (const { execution, page } of carried as unknown as Touched[]) {
    const kept = page === null ? null : folded(executions.get(execution), page)
    if (kept === null) executions.delete(execution)
    else executions.set(execution, kept)
  }
  return executions
}

export function readKept(
  executions: KeptExecutions,
  execution: string,
  after: bigint,
): KeptEventsRead | null {
  const kept = executions.get(execution)
  const receipt = kept?.head.receipt ?? null
  if (kept === undefined || receipt === null || after + 1n < kept.first) return null
  const events = kept.events.filter(event => sequenceOf(event) > after)
  if (after + BigInt(events.length) < BigInt(kept.head.emittedThrough)) return null
  executions.set(execution, { ...kept, first: after + 1n, events })
  return { ...kept.head, receipt, events }
}
