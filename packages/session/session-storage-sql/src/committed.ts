import type { SessionNotifier } from '@omne-harness/session-contract'
import type { CommitResultV2, DomainRef, ReceiptV2, SqlStorage } from '@omne-harness/sql-contract'
import {
  EXECUTION_RECORD_PARTICIPANT,
  SESSION_PARTICIPANT,
  writtenOf,
  type SessionCommittedBatch,
} from './session-reply.ts'
import {
  foldCommitted,
  refreshWorkIndex,
  sendWork,
  type CarriedAfter,
  type PublicationCarried,
  type WorkCacheBounds,
} from './work-cache.ts'

const registered = new WeakMap<object, Set<Readonly<{ notifier: SessionNotifier }>>>()

export function registerSessionNotifier(
  storage: SqlStorage,
  notifier: SessionNotifier,
): () => void {
  const database = storage.database
  let held = registered.get(database)
  if (held === undefined) {
    held = new Set()
    registered.set(database, held)
  }
  const entry = { notifier }
  held.add(entry)
  return () => {
    held.delete(entry)
  }
}

function tell(storage: SqlStorage, batch: SessionCommittedBatch): void {
  for (const { notifier } of registered.get(storage.database) ?? [])
    void Promise.resolve()
      .then(() => notifier.committed(batch))
      .catch(() => undefined)
}

export type SessionCommitHeard =
  | Readonly<{
      kind: 'applied'
      receipt: ReceiptV2
      recalled: boolean
      journal?: Readonly<{ published: string | null }>
    }>
  | Readonly<{ kind: 'not-applied' }>
  | Readonly<{ kind: 'unknown' }>

export type SessionLogAt = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  tenant: string
  session: string
  bounds?: WorkCacheBounds
}>

type Written = NonNullable<ReturnType<typeof writtenOf>>

function writtenIn(receipt: ReceiptV2): Written {
  const entry = receipt.responses.find(item => item.participant === SESSION_PARTICIPANT)
  return (entry === undefined ? null : writtenOf(entry.reply)) ?? {}
}

function publishedAfter(receipt: ReceiptV2): CarriedAfter | undefined {
  const entry = receipt.responses.find(item => item.participant === EXECUTION_RECORD_PARTICIPANT)
  if (entry?.reply.kind !== 'participated' || entry.reply.carried === undefined) return undefined
  return (JSON.parse(entry.reply.carried) as PublicationCarried).after
}

function fold(
  at: SessionLogAt,
  heard: Extract<SessionCommitHeard, { kind: 'applied' }>,
  work: Written['work'],
  stamp: number,
): Promise<void> {
  const { journal } = heard
  if (journal === undefined)
    return work === undefined ? Promise.resolve() : foldCommitted(at, work, 'same', stamp)
  if (journal.published === null) return Promise.resolve()
  return work === undefined
    ? refreshWorkIndex(at, journal.published, stamp, publishedAfter(heard.receipt))
    : foldCommitted(at, work, 'next', stamp)
}

async function landed(at: SessionLogAt, heard: SessionCommitHeard, stamp: number): Promise<void> {
  if (heard.kind !== 'applied' || heard.recalled) return
  try {
    const written = writtenIn(heard.receipt)
    await fold(at, heard, written.work, stamp)
    if (written.batch !== undefined) tell(at.storage, written.batch)
  } catch {}
}

export function heardOf(result: CommitResultV2): SessionCommitHeard {
  switch (result.kind) {
    case 'committed':
      return { kind: 'applied', receipt: result, recalled: result.recalled }
    case 'rolled_back':
    case 'identity_conflict':
      return { kind: 'not-applied' }
    case 'rejected_before_accept':
      return { kind: result.reason === 'writer_not_current' ? 'unknown' : 'not-applied' }
    case 'unknown':
      return { kind: 'unknown' }
  }
}

export async function throughSessionLog<R>(
  at: SessionLogAt,
  send: () => Promise<R>,
  hear: (result: R) => SessionCommitHeard,
): Promise<R> {
  const flight = sendWork(at)
  let heard: SessionCommitHeard = { kind: 'unknown' }
  try {
    const result = await send()
    heard = hear(result)
    return result
  } finally {
    try {
      await landed(at, heard, flight.told(heard.kind))
    } finally {
      flight.landed()
    }
  }
}
