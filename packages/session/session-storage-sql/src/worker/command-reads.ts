import { readCompactionWindow } from './compaction-window.ts'
import { modelViewPrefix } from '../model-view-identity.ts'
import {
  CALL_ANSWER_KINDS,
  callAnswerReads,
  deliveryReads,
  ingressFacts,
  ingressLookup,
  TAKE_BACK_KINDS,
  takeBackFacts,
  relatedOf,
  relatedSessionOf,
  type CommitReceipt,
  type DurableEvidence,
  type ForkFacts,
  type HistoryEntry,
  type ProducerRef,
  type RelatedSession,
  type RunId,
  type SessionCallLookup,
  type SessionCommand,
  type SessionRunLookup,
  type WorkSnapshot,
  type decide,
} from '@omne-harness/session-contract'
import type { Message } from '@omne-harness/message'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort, ParticipantReply } from '@omne-harness/sql-contract/worker'
import { canonicalText, decodeValue, sha256 } from '../codec.ts'
import type { CoveringSnapshot } from './log.ts'
import { forkFacts, type ForkStart } from './fork.ts'
import { readEntryText } from '../entry-codec.ts'
import { withSharedBody } from './shared-messages.ts'
import { big, definite, oneRow, packed, PAGE_ROWS, rowsOf, text } from './support.ts'

const OWNER = '@omne-harness/session-storage-sql'
const MAX_INITIALIZATION_RECEIPTS = 1000
const PAST_EVERY_POSITION = 9_007_199_254_740_991n

type Reads = Parameters<typeof decide>[4]
type Started = Readonly<{ tenant: string; session: string; previous: WorkSnapshot | null }>

// An admitted input or command is held as a batch; an accept, knowing no command operation, gives
// its message operation twice so that every command reads with one statement.
function ingressReads(
  port: ParticipantPort,
  start: Started,
  command: SessionCommand,
): Pick<Reads, 'ingress'> {
  const lookup = ingressLookup(command)
  if (lookup === undefined) return {}
  const rows = rowsOf(
    port,
    'SELECT operation, form, receipt FROM sl_operation WHERE tenant = ? AND session = ? AND operation IN (?, ?, ?) LIMIT 3',
    [
      start.tenant,
      start.session,
      lookup.message,
      lookup.command ?? lookup.message,
      lookup.withdrawal,
    ],
  )
  const held = new Map(rows.map(row => [text(row['operation']), row]))
  return {
    ingress: ingressFacts(lookup, operation => {
      const row = held.get(operation)
      if (row === undefined) return undefined
      return {
        admission:
          text(row['form']) === 'batch'
            ? (JSON.parse(packed(row['receipt'])) as CommitReceipt)
            : null,
      }
    }),
  }
}

// Walks back from the tail a page at a time, as far as the reader asks: the words, or the call, are as old as that.
function* newestFirst(
  port: ParticipantPort,
  { tenant, session }: Started,
  [first, second]: readonly [string, string],
): Generator<HistoryEntry> {
  let below = PAST_EVERY_POSITION
  for (;;) {
    const rows = rowsOf(
      port,
      `SELECT position, entry FROM sl_entry
        WHERE tenant = ? AND session = ? AND kind IN (?, ?) AND position < ?
        ORDER BY position DESC LIMIT ?`,
      [tenant, session, first, second, below, BigInt(PAGE_ROWS)],
    )
    for (const row of rows) {
      below = big(row['position'])
      yield readEntryText(packed(row['entry']), `sl_entry ${below}`)
    }
    if (rows.length < PAGE_ROWS) return
  }
}

function takeBackReads(
  port: ParticipantPort,
  start: Started,
  command: SessionCommand,
): Pick<Reads, 'takeBack'> {
  if (command.kind !== 'takeBackInput') return {}
  const facts = takeBackFacts(command.input.input, newestFirst(port, start, TAKE_BACK_KINDS))
  return facts === 'unreadable' ? {} : { takeBack: facts }
}

function answerReads(
  port: ParticipantPort,
  start: Started,
  command: SessionCommand,
): Pick<Reads, 'callAnswer'> {
  const { tenant, session, previous } = start
  return callAnswerReads(command, previous, {
    *newestFirst() {
      for (const entry of newestFirst(port, start, CALL_ANSWER_KINDS))
        yield withSharedBody(port, tenant, entry)
    },
    receiptAt: revision => {
      const row = oneRow(
        port,
        "SELECT receipt FROM sl_operation WHERE tenant = ? AND session = ? AND revision = ? AND form = 'batch' LIMIT 1",
        [tenant, session, BigInt(revision)],
      )
      return row === undefined ? null : (JSON.parse(packed(row['receipt'])) as CommitReceipt)
    },
  })
}

function admittedMessage(
  port: ParticipantPort,
  tenant: string,
  session: string,
  input: string,
): Message | undefined {
  const row = oneRow(
    port,
    'SELECT value FROM sl_input WHERE tenant = ? AND session = ? AND input = ? LIMIT 1',
    [tenant, session, input],
  )
  if (row === undefined) return undefined
  return (decodeValue(JSON.parse(text(row['value'])) as JsonValue) as { message: Message }).message
}

function mint(record: string, content: unknown): DurableEvidence {
  return { owner: OWNER, record, revision: '1', digest: `sha256:${sha256(canonicalText(content))}` }
}

function runLookup(snapshot: WorkSnapshot, run: RunId): SessionRunLookup {
  const history = snapshot.executions?.find(item => item.run === run)
  const current =
    snapshot.run.kind === 'terminal' && snapshot.run.terminal.run === run
      ? snapshot.run.terminal
      : null
  const active = snapshot.run.kind === 'active' && snapshot.run.run === run
  if (history === undefined && current === null && !active)
    return { kind: 'absent' as const, run, covered: snapshot.revision }
  return {
    kind: 'bound' as const,
    run,
    bound: mint(`${snapshot.session}/run/${run}`, { run }),
    terminal: current ?? history?.terminal ?? null,
  }
}

function callLookup(snapshot: WorkSnapshot, producer: ProducerRef): SessionCallLookup {
  return snapshot.consumptions.some(
    item =>
      item.binding.producer.kind === producer.kind && item.binding.producer.call === producer.call,
  )
    ? {
        kind: 'bound' as const,
        producer,
        bound: mint(`${snapshot.session}/call/${producer.kind}/${producer.call}`, producer),
        terminal: null,
      }
    : { kind: 'absent' as const, producer, covered: snapshot.revision }
}

export function initializationReceipts(
  port: ParticipantPort,
  tenant: string,
  session: string,
  limit: number = MAX_INITIALIZATION_RECEIPTS,
): CommitReceipt[] | null {
  const rows = rowsOf(
    port,
    'SELECT receipt FROM sl_operation WHERE tenant = ? AND session = ? ORDER BY revision LIMIT ?',
    [tenant, session, BigInt(limit + 1)],
  )
  if (rows.length > limit) return null
  return rows.map(row => JSON.parse(packed(row['receipt'])) as CommitReceipt)
}

function controlLookups(
  command: SessionCommand,
  previous: WorkSnapshot,
): Pick<Reads, 'runs' | 'calls'> {
  if (command.kind === 'cancelRun') return { runs: [runLookup(previous, command.input.run)] }
  if (command.kind === 'stopCall') return { calls: [callLookup(previous, command.input.producer)] }
  return {}
}

/** The other end of a create's relation, read where that end is kept and carried into the commit. */
export type CarriedRelated = Readonly<{
  related: RelatedSession | null
  fork?: ForkFacts
  start?: ForkStart
}>

export function commandReads(
  port: ParticipantPort,
  command: SessionCommand,
  start: Started,
  covering: CoveringSnapshot,
  carried?: CarriedRelated,
): Reads | ParticipantReply {
  const { tenant, session, previous } = start
  const frozen =
    previous === null
      ? undefined
      : oneRow(
          port,
          `SELECT o.receipt AS receipt FROM sl_entry e JOIN sl_operation o
             ON o.tenant = e.tenant AND o.session = e.session AND o.revision = e.revision
           WHERE e.tenant = ? AND e.session = ? AND e.kind = 'session.frozen' LIMIT 1`,
          [tenant, session],
        )
  const receipts =
    command.kind === 'completeInitialization' ? initializationReceipts(port, tenant, session) : []
  if (receipts === null)
    return definite('read-bound', 'the operation receipts of the session exceed the read bound')
  const related =
    carried === undefined
      ? relatedReads(port, command, tenant, covering)
      : { related: carried.related, ...(carried.fork === undefined ? {} : { fork: carried.fork }) }
  if ('kind' in related) return related
  let projection: Pick<Reads, 'compaction' | 'compactionEpoch'> = { compaction: null }
  if (command.kind === 'commitDerived' && command.input.value.kind === 'model-projection') {
    const head = oneRow(
      port,
      'SELECT epoch FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
      [tenant, session],
    )
    if (head === undefined) return definite('missing-row', 'model projection without its journal')
    const epoch = text(head['epoch'])
    const window = readCompactionWindow(port, {
      tenant,
      session,
      epoch,
      upper: null,
      coverTo: null,
    })
    if (window.kind !== 'context')
      return definite('read-bound', 'the model projection basis is unreadable')
    projection = {
      compaction: window.value,
      compactionEpoch: `${modelViewPrefix(tenant, session)}${epoch}`,
    }
  }
  return {
    ...projection,
    ...related,
    ...(frozen === undefined
      ? {}
      : { frozenReceipt: JSON.parse(packed(frozen['receipt'])) as CommitReceipt }),
    ...(previous === null ? {} : controlLookups(command, previous)),
    ...deliveryReads(command, input => admittedMessage(port, tenant, session, input)),
    ...ingressReads(port, start, command),
    ...takeBackReads(port, start, command),
    ...answerReads(port, start, command),
    ...(command.kind === 'completeInitialization'
      ? {
          initializationReceipts: receipts,
        }
      : {}),
  }
}

export type Journal = Readonly<{ tail: bigint; seq: bigint; epoch: string; work: WorkSnapshot }>

/** The journal row of a session with the state that covers its tail; null when there is none. */
export function journalOf(
  port: ParticipantPort,
  scope: Readonly<{ tenant: string; session: string }>,
  covering: CoveringSnapshot,
): Journal | ParticipantReply | null {
  const { tenant, session } = scope
  const row = oneRow(
    port,
    'SELECT tail, commit_seq, epoch FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    [tenant, session],
  )
  if (row === undefined) return null
  const tail = big(row['tail'])
  const work = covering(port, tenant, session, tail)
  if (work === 'behind')
    return { kind: 'failed', diagnostic: 'the stored state does not cover the tail' }
  return { tail, seq: big(row['commit_seq']) + 1n, epoch: text(row['epoch']), work }
}

function relatedReads(
  port: ParticipantPort,
  command: SessionCommand,
  tenant: string,
  covering: CoveringSnapshot,
): Pick<Reads, 'related' | 'fork'> | ParticipantReply {
  const other = command.kind === 'create' ? relatedSessionOf(command.input.creation) : null
  if (other === null) return {}
  const journal = journalOf(port, { tenant, session: other }, covering)
  if (journal !== null && 'kind' in journal) return journal
  if (journal === null) return { related: null }
  const fork = command.kind === 'create' ? command.input.creation.fork : undefined
  if (fork?.source !== other) return { related: relatedOf(journal.work) }
  const running = journal.work.run.kind === 'active'
  const source = { session: other, epoch: journal.epoch, running }
  const facts = forkFacts(port, tenant, source, fork.point)
  return { related: relatedOf(journal.work), ...(facts === null ? {} : { fork: facts }) }
}
