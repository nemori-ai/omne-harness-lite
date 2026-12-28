import type { SessionNotifier } from '@omne-harness/session-contract'
import type { CommitResultV2, DomainRef, ReceiptV2, SqlStorage } from '@omne-harness/sql-contract'
import { noteCommittedExecution } from './execution-read.ts'
import {
  EXECUTION_RECORD_PARTICIPANT,
  SESSION_PARTICIPANT,
  writtenOf,
  type SessionCommittedBatch,
} from './session-reply.ts'
import { SessionDirectoryFactsSchema, type SessionDirectoryFacts } from './session-projection.ts'
import {
  foldCommitted,
  refreshWorkIndex,
  sendWork,
  type CarriedAfter,
  type PublicationCarried,
  type WorkCacheBounds,
} from './work-cache.ts'

const registered = new WeakMap<object, Set<Readonly<{ notifier: SessionNotifier }>>>()
const projectors = new WeakMap<object, Set<SessionDirectoryProjector>>()

/** What a commit left for the tenant domain's session view; never committed inside the session. */
export type SessionDirectoryProjector = (facts: SessionDirectoryFacts) => void

export function registerSessionProjector(
  storage: SqlStorage,
  project: SessionDirectoryProjector,
): () => void {
  const database = storage.database
  let held = projectors.get(database)
  if (held === undefined) {
    held = new Set()
    projectors.set(database, held)
  }
  held.add(project)
  return () => {
    held.delete(project)
  }
}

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

function project(storage: SqlStorage, facts: SessionDirectoryFacts): void {
  for (const op of facts.ops)
    if (op.kind === 'execution')
      noteCommittedExecution(storage, { ...op.row, position: String(op.row.position) })
  for (const projector of projectors.get(storage.database) ?? [])
    try {
      projector(facts)
    } catch {}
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

/** Every projection a commit left behind, from whichever participant computed it. */
function directoriesIn(receipt: ReceiptV2): readonly SessionDirectoryFacts[] {
  const facts: SessionDirectoryFacts[] = []
  for (const entry of receipt.responses) {
    const reply = entry.reply
    if (reply.kind !== 'participated') continue
    const response = reply.response
    if (typeof response !== 'object' || response === null || Array.isArray(response)) continue
    const parsed = SessionDirectoryFactsSchema.safeParse(
      (response as Record<string, unknown>)['batch'] === undefined
        ? undefined
        : ((response as Record<string, Record<string, unknown>>)['batch']?.[
            'directory'
          ] as unknown),
    )
    if (parsed.success) facts.push(parsed.data)
  }
  return facts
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
    if (written.directory !== undefined) project(at.storage, written.directory)
    for (const facts of directoriesIn(heard.receipt)) project(at.storage, facts)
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
