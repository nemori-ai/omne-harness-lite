import {
  batchCallKeys,
  type HistoryEntry,
  type SettledCallLookup,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeValue, encodeValue } from '../codec.ts'
import { writeEntryText } from '../entry-codec.ts'
import type { CarriedAfter, CarriedIndex, WorkCarried } from '../work-cache.ts'
import { indexDigest, indexInput, settledOf } from '../work-input.ts'
import {
  readHistory,
  WORK_INDEX_PAGE,
  type HistoryBasis,
  type SessionHistory,
  type WorkIndexInput,
} from './history-index.ts'
import type { SessionWorkReply } from '../participants.ts'
import { readVersion, type Executor } from './support.ts'

export function callsBefore(
  prepared: WorkSnapshot | null,
  batch: Readonly<{ revision: string; entries: readonly HistoryEntry[] }>,
  left: SettledCallLookup,
): JsonValue | null {
  if (prepared === null) return null
  const keys = batchCallKeys(prepared, batch as never)
  return encodeValue(keys === null ? [] : left(keys))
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
    after?: CarriedAfter | undefined
  }>,
): string | undefined {
  const { basis, calls, after } = input
  if (calls === null) return undefined
  const carried: WorkCarried = {
    entries: input.entries.map(writeEntryText),
    calls,
    ...(basis === null ? {} : { basis: carriedIndex(basis) }),
    ...(after === undefined ? {} : { after }),
  }
  return JSON.stringify(carried)
}

export const CARRIED_INDEX_BYTES = 256 * 1024

// The index of the session as this transaction leaves it, as a read of `session.work-index` answers it.
export function indexAfter(
  port: Executor,
  scope: Readonly<{ tenant: string; session: string }>,
  snapshot: WorkSnapshot,
): CarriedAfter | undefined {
  const version = readVersion(port, scope)
  if (version === undefined || version.tail !== snapshot.revision) return undefined
  const asked: WorkIndexInput = {
    ...(decodeValue(indexInput(snapshot)) as WorkIndexInput),
    executions: settledOf(snapshot).list,
  }
  try {
    const pending = { kind: 'pending', inputs: asked.pending } as const
    // This transaction has not settled: what the read folds is not kept for the next one.
    const history = readHistory(port, scope.tenant, scope.session, asked, pending, {
      page: WORK_INDEX_PAGE,
      keeps: false,
    })
    if (history === 'too-many') return undefined
    const index = encodeValue(history.index)
    if (JSON.stringify(index).length > CARRIED_INDEX_BYTES) return undefined
    return { ...version, input: indexDigest(snapshot), index, attempts: history.attemptsDigest }
  } catch {
    // What the index cannot answer here the caller reads as before.
    return undefined
  }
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
