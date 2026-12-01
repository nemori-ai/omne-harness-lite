import type { JsonValue } from '@omne-harness/sql-contract'
import {
  decodeExecutionRecordEvents,
  type ExecutionEvent,
  type ExecutionRecordEventsPage,
} from './execution-record-codec.ts'
import { recordOf } from './session-reply.ts'

const KEPT_SESSIONS = 4_096
const KEPT_EVENTS = 512

type Page = Extract<ExecutionRecordEventsPage, { kind: 'events' }>

export type KeptEventsRead = Readonly<{
  revision: string
  receipt: NonNullable<JsonValue>
  emittedThrough: string
  ended: JsonValue
  events: readonly ExecutionEvent[]
}>

type Kept = {
  first: bigint
  last: bigint
  head: Omit<Page, 'events' | 'next' | 'kind'>
  events: ExecutionEvent[]
}

type Session = { pub: number; executions: Map<string, Kept> }

const sequenceOf = (event: ExecutionEvent): bigint => BigInt(event.sequence)

function touchedOf(text: string | undefined): Map<string, Page | null> | null {
  const carried = text === undefined ? undefined : (JSON.parse(text) as JsonValue)
  if (!Array.isArray(carried)) return null
  const touched = new Map<string, Page | null>()
  for (const item of carried) {
    const record = recordOf(item)
    const execution = record?.['execution']
    if (record === null || typeof execution !== 'string') return null
    const page =
      record['page'] === null ? null : decodeExecutionRecordEvents(record['page'] ?? null)
    if (page !== null && page.kind !== 'events') return null
    touched.set(execution, page)
  }
  return touched
}

function folded(before: Kept | undefined, page: Page): Kept | null {
  const { events, next: _next, kind: _kind, ...head } = page
  if (before === undefined && events.length === 0) return null
  const first = events.length === 0 ? null : sequenceOf(events[0] as ExecutionEvent)
  const joins = before !== undefined && (first === null || first === before.last + 1n)
  const kept = joins
    ? { ...before, head, events: [...before.events, ...events] }
    : { first: first as bigint, last: (first as bigint) - 1n, head, events: [...events] }
  if (kept.events.length > KEPT_EVENTS) return null
  return { ...kept, last: kept.last + BigInt(events.length) }
}

// The events this process published, by session and execution: a read of an execution's events is
// answered here while the process knows of no publication of the session since the kept one.
export class KeptEvents {
  readonly #sessions = new Map<string, Session>()

  published(session: string, pub: number, carried: string | undefined): void {
    const known = this.#sessions.get(session)
    if (carried === undefined && known?.pub === pub) return
    const touched = touchedOf(carried)
    const executions =
      known !== undefined && known.pub === pub - 1 && touched !== null
        ? known.executions
        : new Map<string, Kept>()
    for (const [execution, page] of touched ?? []) {
      const kept = page === null ? null : folded(executions.get(execution), page)
      if (kept === null) executions.delete(execution)
      else executions.set(execution, kept)
    }
    this.#sessions.delete(session)
    this.#sessions.set(session, { pub, executions })
    if (this.#sessions.size <= KEPT_SESSIONS) return
    const oldest = this.#sessions.keys().next().value
    if (oldest !== undefined) this.#sessions.delete(oldest)
  }

  read(
    session: string,
    execution: string,
    after: bigint,
    known: number | undefined,
  ): KeptEventsRead | null {
    const held = this.#sessions.get(session)
    if (held === undefined || known === undefined || held.pub !== known) return null
    const kept = held.executions.get(execution)
    const receipt = kept?.head.receipt ?? null
    if (kept === undefined || after + 1n < kept.first || receipt === null) return null
    const events = kept.events.filter(event => sequenceOf(event) > after)
    if (after + BigInt(events.length) < BigInt(kept.head.emittedThrough)) return null
    if (after >= kept.first) held.executions.set(execution, { ...kept, first: after + 1n, events })
    return { ...kept.head, receipt, events }
  }
}
