import type { JsonValue } from '@omne-harness/sql-contract'
import { recordOf } from './session-reply.ts'

export type ExecutionRecordDenied = Readonly<{ kind: 'denied' }>
export type ExecutionRecordMissing = Readonly<{ kind: 'missing'; published: string }>

export const isTextOrNull = (value: JsonValue | undefined): value is string | null =>
  value === null || typeof value === 'string'

export function listDecoded<T>(
  value: JsonValue | undefined,
  decode: (item: JsonValue) => T | null,
): T[] | null {
  if (!Array.isArray(value)) return null
  const out: T[] = []
  for (const item of value as readonly JsonValue[]) {
    const decoded = decode(item)
    if (decoded === null) return null
    out.push(decoded)
  }
  return out
}

export function refusalOf(
  value: Readonly<{ readonly [key: string]: JsonValue }>,
): ExecutionRecordDenied | ExecutionRecordMissing | null {
  if (value['kind'] === 'denied') return { kind: 'denied' }
  const published = value['published']
  return value['kind'] === 'missing' && typeof published === 'string'
    ? { kind: 'missing', published }
    : null
}

export type ExecutionEvent = Readonly<{
  sequence: string
  published: string
  ord: number
  kind: string
  kinds: readonly string[]
  source: JsonValue
  consequences: JsonValue
  control: JsonValue
  batch: JsonValue
  body: JsonValue
}>
export type ExecutionRecordEventsPage =
  | Readonly<{
      kind: 'events'
      revision: string
      receipt: JsonValue
      emittedThrough: string
      ended: JsonValue
      events: readonly ExecutionEvent[]
      next: string | null
    }>
  | ExecutionRecordMissing
  | ExecutionRecordDenied

function eventOf(value: JsonValue): ExecutionEvent | null {
  const event = recordOf(value)
  if (event === null) return null
  const { sequence, published, ord, kind, kinds } = event
  return typeof sequence === 'string' &&
    typeof published === 'string' &&
    typeof ord === 'number' &&
    typeof kind === 'string' &&
    Array.isArray(kinds) &&
    kinds.every(item => typeof item === 'string')
    ? {
        sequence,
        published,
        ord,
        kind,
        kinds: kinds as string[],
        source: event['source'] ?? null,
        consequences: event['consequences'] ?? null,
        control: event['control'] ?? null,
        batch: event['batch'] ?? null,
        body: event['body'] ?? null,
      }
    : null
}

export function decodeExecutionRecordEvents(output: JsonValue): ExecutionRecordEventsPage | null {
  const value = recordOf(output)
  if (value === null) return null
  if (value['kind'] !== 'events') return refusalOf(value)
  const events = listDecoded(value['events'], eventOf)
  const { revision, emittedThrough, next } = value
  return typeof revision === 'string' &&
    typeof emittedThrough === 'string' &&
    isTextOrNull(next ?? null) &&
    events !== null
    ? {
        kind: 'events',
        revision,
        receipt: value['receipt'] ?? null,
        emittedThrough,
        ended: value['ended'] ?? null,
        events,
        next: (next ?? null) as string | null,
      }
    : null
}
