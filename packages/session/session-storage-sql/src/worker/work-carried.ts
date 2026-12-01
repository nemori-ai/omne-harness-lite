import {
  batchCallKeys,
  type HistoryEntry,
  type SettledCallLookup,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import { encodeValue } from '../codec.ts'
import { writeEntryText } from '../entry-codec.ts'
import type { CarriedIndex, WorkCarried } from '../work-cache.ts'
import type { HistoryBasis, SessionHistory } from './history-index.ts'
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

const carriedIndex = (history: SessionHistory): CarriedIndex => ({
  value: encodeValue({ index: history.index, reads: { ...history.reads, attempts: [] } }),
  attempts: history.attemptsDigest,
})

export function carriedOf(
  input: Readonly<{
    entries: readonly HistoryEntry[]
    basis: SessionHistory | null
    calls: JsonValue | null
  }>,
): string | undefined {
  const { basis, calls } = input
  if (calls === null) return undefined
  const carried: WorkCarried = {
    entries: input.entries.map(writeEntryText),
    calls,
    ...(basis === null ? {} : { basis: carriedIndex(basis) }),
  }
  const text = JSON.stringify(carried)
  return text.length > WORK_CARRIED_BYTES ? undefined : text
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
  }>,
): SessionWorkReply {
  const { tenant, session, revision, bytes, entries, decided } = input
  const work: SessionWorkReply = {
    tail: revision,
    // Read after this transaction moved the journal row to revision.
    published: readVersion(port, { tenant, session })?.published ?? '0',
    bytes,
    first: (entries[0] as HistoryEntry).id,
    last: (entries[entries.length - 1] as HistoryEntry).id,
    indexed: decided !== 'none',
  }
  if (decided === 'none') return work
  const encoded = encodeValue(decided)
  return JSON.stringify(encoded).length > WORK_BASIS_BYTES ? work : { ...work, basis: encoded }
}
