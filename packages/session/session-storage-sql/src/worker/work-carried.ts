import {
  batchCallKeys,
  type HistoryEntry,
  type SettledCallLookup,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeValue, encodeValue } from '../codec.ts'
import { writeEntryText } from '../entry-codec.ts'
import type { CarriedIndex, WorkCarried } from '../work-cache.ts'
import { indexInput, settledOf } from '../work-input.ts'
import {
  workIndexOf,
  type HistoryBasis,
  type SessionHistory,
  type WorkIndexInput,
} from './history-index.ts'
import type { SessionWorkReply } from '../participants.ts'
import { readVersion, type Executor } from './support.ts'

export const WORK_CARRIED_BYTES = 4 * 1024 * 1024

export function callsBefore(
  prepared: WorkSnapshot | null,
  batch: Readonly<{ revision: string; entries: readonly HistoryEntry[] }>,
  left: SettledCallLookup,
): JsonValue | null {
  if (prepared === null) return null
  const keys = batchCallKeys(prepared, batch as never)
  if (keys === null || keys.consumptions.length + keys.producers.length === 0)
    return encodeValue([])
  return encodeValue(left(keys))
}

const carriedIndex = (history: SessionHistory, reads: boolean): CarriedIndex => ({
  value: encodeValue(
    reads ? { index: history.index, reads: { ...history.reads, attempts: [] } } : history.index,
  ),
  attempts: history.attemptsDigest,
})

export function carriedOf(
  port: Executor,
  input: Readonly<{
    tenant: string
    session: string
    entries: readonly HistoryEntry[]
    basis: SessionHistory | null
    snapshot: WorkSnapshot
    calls: JsonValue | null
  }>,
): WorkCarried | undefined {
  const { tenant, session, basis, snapshot, calls } = input
  if (calls === null) return undefined
  const entries = input.entries.map(writeEntryText)
  const asked: WorkIndexInput = {
    ...(decodeValue(indexInput(snapshot)) as WorkIndexInput),
    executions: settledOf(snapshot).list,
  }
  const after = workIndexOf(port, tenant, session, asked, undefined, true)
  const carried: WorkCarried = {
    entries,
    calls,
    ...(basis === null ? {} : { basis: carriedIndex(basis, true) }),
    ...(after === 'too-many' ? {} : { index: carriedIndex(after, false) }),
  }
  const bytes =
    entries.reduce((sum, text) => sum + text.length, 0) +
    JSON.stringify([calls, carried.basis?.value ?? null, carried.index?.value ?? null]).length
  return bytes > WORK_CARRIED_BYTES ? undefined : carried
}

export const WORK_BASIS_BYTES = 16 * 1024

export function workOf(
  port: Executor,
  input: Readonly<{
    tenant: string
    session: string
    revision: string
    bytes: number
    entries: readonly HistoryEntry[]
    decided: HistoryBasis | 'none'
    carried?: SessionWorkReply['carried']
  }>,
): SessionWorkReply {
  const { tenant, session, revision, bytes, entries, decided, carried } = input
  const work: SessionWorkReply = {
    tail: revision,
    // Read after this transaction moved the journal row to revision.
    published: readVersion(port, { tenant, session })?.published ?? '0',
    bytes,
    first: (entries[0] as HistoryEntry).id,
    last: (entries[entries.length - 1] as HistoryEntry).id,
    indexed: decided !== 'none',
    ...(carried === undefined ? {} : { carried }),
  }
  if (decided === 'none') return work
  const encoded = encodeValue(decided)
  return JSON.stringify(encoded).length > WORK_BASIS_BYTES ? work : { ...work, basis: encoded }
}
