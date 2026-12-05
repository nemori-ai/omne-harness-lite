import {
  maintainModelView,
  writeEntries,
  batchReceipt,
  advanceTail,
  insertOperation,
  storeEvidence,
} from './commit-write.ts'
import { positioned } from './positions.ts'
import { runCompactionCommand } from './compaction-command.ts'
import { writePermissionCurrent } from './permission-current.ts'
import { writeCompactionIndex } from './compaction-index.ts'
import { callsLeft, lentTo, writeCallsLeft, type CallsLeft } from './call-left.ts'
import { callsBefore, carriedOf, indexAfter, workOf } from './work-carried.ts'
import { pendingReasons } from './pending-reasons.ts'
import { readSessionBasis } from './session-basis.ts'
import { SESSION_COMMIT_PROTOCOL, type SessionCommitBasis } from '../commit-basis.ts'
import type { SessionPermissionChangeBasis } from '@omne-harness/session-contract'
import {
  commandDigest,
  controlAnswer,
  sessionIntakeLimits,
  type SessionIntakeLimits,
  childRecorded,
  consumptionIdOf,
  decide,
  judgeIdle,
  reduce,
  advanceAnswerOf,
  startAnswerOf,
  type CommitReceipt,
  type GuardCommand,
  type HistoryEntry,
  type OperationRecord,
  type SessionCommand,
  type SessionFailure,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { JsonValue } from '@omne-harness/sql-contract'
import {
  type ParticipantModule,
  type ParticipantPort,
  type ParticipantReply,
} from '@omne-harness/sql-contract/worker'
import { decodeValue, encodeValue, plainOf } from '../codec.ts'
import { runChecks } from './check.ts'
import { maintainResidents } from './resident-index.ts'
import { commandReads, journalOf, type CarriedRelated } from './command-reads.ts'
import { carriedRelatedOf, runPrefixImport } from './related-carried.ts'
import { judgeEntries, type EntriesBatch } from './entries.ts'
import { admittedInputs, writeInputs } from './input-rows.ts'
import { LogGap, readHistory, type HistoryBasis, type SessionHistory } from './history-index.ts'
import { commandBasis, commandHistory } from './command-history.ts'
import { judgeLog, type LogBatch } from './log.ts'
import { planSessionDirectory } from './session-list.ts'
import type { SessionDirectoryOperation } from '../session-projection.ts'
import { writeState } from './state-rows.ts'
import {
  assignPositions,
  big,
  definite,
  definiteBasis,
  oneRow,
  packed,
  refusingMalformedEntries,
  text,
  type Row,
} from './support.ts'
import { parsedSnapshots } from './parsed-snapshots.ts'

export {
  ParsedSnapshots,
  parsedSnapshots,
  PARTICIPANT_SNAPSHOT_SESSIONS,
  PARTICIPANT_SNAPSHOT_TEXT,
} from './parsed-snapshots.ts'

type Decision = ReturnType<typeof decide>

const isControl = (command: SessionCommand): boolean =>
  command.kind === 'cancelRun' || command.kind === 'stopCall'

const participated = (
  result: unknown,
  recovered: boolean,
  work?: JsonValue,
  batch?: JsonValue,
  carried?: string,
): ParticipantReply => ({
  kind: 'participated',
  response: {
    result: encodeValue(result),
    recovered,
    ...(work === undefined ? {} : { work }),
    ...(batch === undefined ? {} : { batch }),
  },
  ...(carried === undefined ? {} : { carried }),
})

const stopped = (failure: SessionFailure): ParticipantReply => ({
  kind: 'conflict',
  basis: { failure: encodeValue(failure) },
})

export function resultOf(
  command: SessionCommand,
  snapshot: WorkSnapshot,
  receipt: CommitReceipt,
): unknown {
  switch (command.kind) {
    case 'addTodo':
    case 'removeTodo':
    case 'markTodoComplete': {
      const item = snapshot.todos?.find(todo =>
        command.kind === 'addTodo'
          ? todo.createdAt === receipt.revision
          : todo.id === command.input.item,
      )
      return item === undefined ? null : { receipt, item }
    }
    case 'create':
      return { receipt, state: snapshot }
    case 'startRun':
      return startAnswerOf(command, snapshot, receipt)
    case 'claim':
    case 'reload':
      return advanceAnswerOf(command, snapshot, receipt)
    case 'finishRun': {
      if (snapshot.run.kind !== 'terminal')
        throw new Error('finishRun committed without a terminal')
      return { receipt, terminal: snapshot.run.terminal }
    }
    case 'preserveResult':
    case 'completeConsumption':
    case 'completeExternalConsumption':
      return receipt.source
    case 'bindExternalCall':
      return { receipt, consumption: consumptionIdOf(command.input.binding) }
    case 'control':
    case 'interrupt':
      return { receipt, ...controlAnswer(snapshot, command) }
    case 'cancelRun':
    case 'stopCall': {
      const progress = snapshot.controls.find(item => item.operation === command.input.operation)
      if (progress === undefined) return null
      return {
        operation: receipt.operation,
        source: receipt.source,
        answer: { kind: 'requested', progress },
      }
    }
    case 'considerAutoArchive':
      return { result: 'archived', receipt }
    default:
      return receipt
  }
}

function autoArchiveResult(snapshot: WorkSnapshot): string {
  const observation = snapshot.idle?.observation
  if (snapshot.autoArchive?.kind !== 'enabled') return 'disabled'
  if (snapshot.resident === true) return 'exempt'
  if (observation === undefined) return 'not-due'
  return judgeIdle(snapshot, {
    observation,
    policy: snapshot.autoArchive,
    coverage:
      observation.kind === 'interval'
        ? observation.coverage
        : {
            own: observation.source,
            relations: observation.source,
            calls: [],
            children: [],
            completeScope: observation.source,
          },
  }).kind
}

export type DerivedProjection = Readonly<{
  ops: readonly SessionDirectoryOperation[]
  // What the tenant view should hold after this commit; the reconcile compares against it.
  pending: readonly string[]
  scopes: readonly Readonly<{ scope: string; generation: string }>[]
}>

export function planDerived(
  port: ParticipantPort,
  tenant: string,
  session: string,
  previous: WorkSnapshot | null,
  snapshot: WorkSnapshot,
): DerivedProjection {
  const before = new Set(pendingReasons(previous))
  const after = new Set(pendingReasons(snapshot))
  const ops: SessionDirectoryOperation[] = []
  for (const reason of before)
    if (!after.has(reason)) ops.push({ kind: 'pending-remove', row: { tenant, reason, session } })
  for (const reason of after)
    if (!before.has(reason)) ops.push({ kind: 'pending', row: { tenant, reason, session } })
  maintainResidents(port, tenant, session, previous, snapshot)
  port.execute('DELETE FROM sl_released_scope_idx WHERE tenant = ? AND session = ?', [
    tenant,
    session,
  ])
  const bindings = new Map(
    (snapshot.contextScopes ?? []).map(item => [item.scope, item.generation]),
  )
  for (const scope of snapshot.releasedScopes ?? []) {
    port.execute(
      'INSERT OR REPLACE INTO sl_released_scope_idx (tenant, session, scope, data) VALUES (?, ?, ?, ?)',
      [tenant, session, scope.scope, JSON.stringify(encodeValue(scope))],
    )
    ops.push({
      kind: 'scope-remove',
      row: { tenant, scope: scope.scope, session, generation: bindings.get(scope.scope) ?? '' },
    })
  }
  const scopes = (snapshot.contextScopes ?? []).map(binding => ({
    scope: binding.scope,
    generation: binding.generation,
  }))
  for (const { scope, generation } of scopes)
    ops.push({ kind: 'scope', row: { tenant, scope, session, generation } })
  return { ops, pending: [...after], scopes }
}

type Written = Readonly<{ kind: 'written'; epoch: string; bytes: number; batch: JsonValue }>

function writeBatch(
  port: ParticipantPort,
  batch: Readonly<{
    tenant: string
    session: string
    revision: string
    epoch: string
    previous: WorkSnapshot | null
    snapshot: WorkSnapshot
    entries: readonly HistoryEntry[]
    receipt: CommitReceipt
    seq: bigint
    at: string | null
    left: CallsLeft
  }>,
): Written | ParticipantReply {
  const { tenant, session, revision, previous, snapshot, entries, receipt } = batch
  const projected: SessionDirectoryOperation[] = []
  const unindexed = writeEntries(port, tenant, session, entries, projected)
  if (unindexed !== null) return unindexed
  const epoch = maintainModelView(port, tenant, session, batch.epoch, entries)
  if (epoch === null)
    return definite('read-bound', 'the model view epoch exceeds the read bound of a compaction')
  const covered = BigInt(revision)
  const stored = writeState(port, { tenant, session, covered }, previous, snapshot)
  parsedSnapshots.wrote(tenant, session, covered, stored)
  writeCallsLeft(port, { tenant, session }, covered, batch.left)
  writeCompactionIndex(port, { tenant, session, previous, snapshot, entries })
  writePermissionCurrent(port, { tenant, session }, previous, snapshot, entries)
  const derived = planDerived(port, tenant, session, previous, snapshot)
  const ops = [
    ...projected,
    ...derived.ops,
    ...planSessionDirectory(port, {
      tenant,
      session,
      seq: batch.seq,
      at: batch.at,
      previous,
      snapshot,
      entries,
      pending: derived.pending,
      scopes: derived.scopes,
    }),
  ]
  return {
    kind: 'written',
    epoch,
    bytes: stored.layout.bytes,
    batch: {
      tenant,
      session,
      revision,
      source: receipt.source,
      kinds: [...new Set(entries.map(entry => entry.kind))],
      directory: encodeValue({ kind: 'projection', ops }),
    },
  }
}

function runQuery(
  port: ParticipantPort,
  tenant: string,
  session: string,
  operation: string,
): ParticipantReply {
  if (
    oneRow(port, 'SELECT tail FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1', [
      tenant,
      session,
    ]) === undefined
  )
    return { kind: 'participated', response: { kind: 'no-session' } }
  const row = oneRow(
    port,
    'SELECT input_digest, form, receipt, result FROM sl_operation WHERE tenant = ? AND session = ? AND operation = ? LIMIT 1',
    [tenant, session, operation],
  )
  if (row === undefined) return { kind: 'participated', response: { kind: 'unknown' } }
  const stored = oneRow(
    port,
    'SELECT evidence FROM sl_operation_evidence WHERE tenant = ? AND session = ? AND operation = ? LIMIT 1',
    [tenant, session, operation],
  )
  return {
    kind: 'participated',
    response: {
      kind: 'operation',
      digest: text(row['input_digest']),
      form: text(row['form']),
      receipt: JSON.parse(packed(row['receipt'])) as JsonValue,
      result: JSON.parse(packed(row['result'])) as JsonValue,
      evidence: stored === undefined ? null : (JSON.parse(text(stored['evidence'])) as JsonValue),
    },
  }
}

function withIndex(port: ParticipantPort, command: SessionCommand, snapshot: WorkSnapshot) {
  if (command.kind !== 'create') return snapshot
  const tenant = tenantCodec.encode(snapshot.tenant)
  if (!tenant.ok) return snapshot
  const history = readHistory(port, tenant.value, snapshot.session, snapshot, {
    kind: 'pending',
    inputs: snapshot.pending,
  })
  return history === 'too-many' ? snapshot : { ...snapshot, historyIndex: history.index }
}

type CommandStart = Readonly<{
  tenant: string
  session: string
  operation: string
  held: Row | undefined
  journal: Row | undefined
  previous: WorkSnapshot | null
}>

type Received = Readonly<{
  command: SessionCommand
  guards: readonly GuardCommand[]
  evidence: string | null
  at: string | null
  carried?: CarriedRelated
}>

function commandStart(
  command: SessionCommand,
  port: ParticipantPort,
): CommandStart | ParticipantReply {
  const tenantText = tenantCodec.encode(command.input.tenant)
  if (!tenantText.ok)
    return stopped({ kind: 'invalid', field: 'tenant', reason: 'not minted by legal-identity' })
  const tenant = tenantText.value
  const session = command.input.session
  const operation = command.input.operation

  const held = oneRow(
    port,
    'SELECT input_digest, form, receipt, result FROM sl_operation WHERE tenant = ? AND session = ? AND operation = ? LIMIT 1',
    [tenant, session, operation],
  )
  if (held !== undefined && text(held['form']) === 'answer')
    return isControl(command) && text(held['input_digest']) === commandDigest(command)
      ? participated(decodeValue(JSON.parse(packed(held['result'])) as JsonValue), true)
      : stopped({ kind: 'conflict', operation })

  const journal = oneRow(
    port,
    'SELECT tail, commit_seq, epoch FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    [tenant, session],
  )
  if (journal === undefined && command.kind !== 'create')
    return stopped({ kind: 'denied', action: command.kind })
  const previous =
    journal === undefined
      ? null
      : parsedSnapshots.covering(port, tenant, session, big(journal['tail']))
  if (previous === 'behind')
    return { kind: 'failed', diagnostic: 'sl_state does not cover the tail' }
  return { tenant, session, operation, held, journal, previous }
}

const isStart = (value: CommandStart | ParticipantReply): value is CommandStart =>
  !('kind' in value)

/** Writes into the log of the parent that it has this child, under the operation derived for it. */
function recordChild(
  port: ParticipantPort,
  command: SessionCommand,
  tenant: string,
  at: string | null,
): ParticipantReply | null {
  const record = command.kind === 'create' ? childRecorded(command.input) : null
  if (record === null) return null
  const session = record.parent
  const journal = journalOf(port, { tenant, session }, parsedSnapshots.covering)
  if (journal === null) return definite('missing-row', 'a child was created under no parent')
  if ('kind' in journal) return journal
  const { tail, seq, epoch, work: previous } = journal
  const revision = String(tail + 1n)
  const entries = assignPositions(port, { tenant, session }, revision, [record.entry])
  const reduced = reduce(
    previous,
    { revision, entries } as never,
    undefined,
    callsLeft(port, { tenant, session }),
  )
  if (reduced.kind === 'quarantined')
    return definite('quarantined', `reduce quarantined: ${reduced.diagnostic}`)
  const batch: ChildRecordBatch = {
    tenant,
    session,
    operation: record.operation,
    digest: commandDigest(command),
    journal: { tail, seq, epoch },
    previous,
    snapshot: reduced.snapshot,
    entries,
    left: reduced,
    answer: null,
  }
  return publishSameLog(port, batch, at, receipt => ({
    form: 'batch',
    receipt,
    result: receipt,
  }))
}

/** One domain keeps both sessions: the log of the parent takes its entry in the commit of the create. */
function withChildRecord(
  port: ParticipantPort,
  received: Received,
  tenant: string,
  settled: ParticipantReply,
): ParticipantReply {
  if (received.carried !== undefined) return settled
  const reply = recordChild(port, received.command, tenant, received.at)
  return reply === null || reply.kind === 'participated' ? settled : reply
}

/** The parent keeps its own domain: its entry is a commit of its own, asked again until it is there. */
function runChildRecord(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
  at: string | null,
): ParticipantReply {
  const command = decodeValue(facts['command'] as JsonValue) as SessionCommand
  const record = command.kind === 'create' ? childRecorded(command.input) : null
  const tenant = record === null ? null : tenantCodec.encode(command.input.tenant)
  if (record === null || tenant === null || !tenant.ok)
    return { kind: 'unsupported', basis: { reason: 'not the create of a child' } }
  const held = oneRow(
    port,
    'SELECT input_digest FROM sl_operation WHERE tenant = ? AND session = ? AND operation = ? LIMIT 1',
    [tenant.value, record.parent, record.operation],
  )
  if (held !== undefined) return withDigest(participated(null, true), text(held['input_digest']))
  const reply = recordChild(port, command, tenant.value, at)
  if (reply === null || reply.kind !== 'participated')
    return reply ?? { kind: 'unsupported', basis: { reason: 'not the create of a child' } }
  // The view of the parent is read again, not folded: this batch carries no basis for a fold.
  const { work: _work, ...response } = reply.response as Record<string, JsonValue>
  return withDigest({ kind: 'participated', response }, commandDigest(command))
}

function saveControlAnswer(
  port: ParticipantPort,
  received: Received,
  start: CommandStart,
  decision: Extract<Decision, { kind: 'control-answer' }>,
): ParticipantReply {
  const { tenant, session, operation } = start
  const receipt = { operation, source: decision.source, answer: decision.answer }
  insertOperation(port, {
    tenant,
    session,
    operation,
    digest: commandDigest(received.command),
    form: 'answer',
    revision: null,
    receipt: JSON.stringify(encodeValue(receipt)),
    result: JSON.stringify(encodeValue(receipt)),
  })
  storeEvidence(port, { tenant, session, operation }, received.evidence)
  return participated(receipt, false)
}

function recallOriginal(
  port: ParticipantPort,
  received: Received,
  start: CommandStart,
  decision: Extract<Decision, { kind: 'recovered' }>,
): ParticipantReply {
  const { command, evidence } = received
  const { tenant, session, operation, held } = start
  const original = oneRow(
    port,
    'SELECT result, receipt FROM sl_operation WHERE tenant = ? AND session = ? AND operation = ? LIMIT 1',
    [tenant, session, decision.receipt.operation],
  )
  if (original === undefined)
    return definite('missing-row', 'a recalled operation without a record')
  const receipt = packed(original['receipt'])
  if (held === undefined && command.kind === 'completeInitialization') {
    insertOperation(port, {
      tenant,
      session,
      operation,
      digest: commandDigest(command),
      form: 'batch',
      revision: BigInt((JSON.parse(receipt) as CommitReceipt).revision),
      receipt,
      result: receipt,
    })
    storeEvidence(port, { tenant, session, operation }, evidence)
  }
  const value =
    command.kind === 'completeInitialization'
      ? { ...(JSON.parse(receipt) as CommitReceipt), recovered: true }
      : decodeValue(JSON.parse(packed(original['result'])) as JsonValue)
  return participated(value, true)
}

type CommandBatch = Readonly<{
  prepared: WorkSnapshot | null
  history: SessionHistory | null
  basis: HistoryBasis | null
  entries: Extract<Decision, { kind: 'entries' }>['entries']
  admitted?: Extract<Decision, { kind: 'entries' }>['admitted']
}>

function publishCommand(
  port: ParticipantPort,
  received: Received,
  start: CommandStart,
  batch: CommandBatch,
): ParticipantReply {
  const { command, evidence } = received
  const { tenant, session, operation, journal, previous } = start
  const forkStart = received.carried?.start
  const { tail, seq, revision, entries } = positioned(
    port,
    start,
    batch.entries,
    command,
    forkStart,
  )
  const left = callsLeft(port, { tenant, session })
  const reduced = reduce(
    batch.prepared,
    { revision, entries } as never,
    batch.history === null ? undefined : batch.history.reads,
    left,
  )
  if (reduced.kind === 'quarantined')
    return definite('quarantined', `reduce quarantined: ${reduced.diagnostic}`)
  const calls = callsBefore(batch.prepared, { revision, entries }, left)
  const { historyIndex: _index, ...snapshot } = reduced.snapshot
  const receipt = batchReceipt({ tenant, session, operation, seq, revision, entries })

  const written = writeBatch(port, {
    tenant,
    session,
    revision,
    epoch: journal === undefined ? 'epoch:0' : text(journal['epoch']),
    previous,
    snapshot,
    entries,
    receipt,
    seq,
    at: received.at,
    left: reduced,
  })
  if (written.kind !== 'written') return written
  const { epoch, bytes, batch: committed } = written
  const granted = recordAttemptGrants(port, { tenant, session, entries, receipt })
  if (granted !== null) return granted
  writeInputs(port, { tenant, session }, admittedInputs(command, batch.admitted))
  const result = resultOf(command, withIndex(port, command, snapshot), receipt)
  if (result === null)
    return {
      kind: 'failed',
      diagnostic: `${command.kind} committed without a control progress item`,
    }
  insertOperation(port, {
    tenant,
    session,
    operation,
    digest: commandDigest(command),
    form: isControl(command) ? 'control' : 'batch',
    revision: BigInt(revision),
    receipt: JSON.stringify(encodeValue(receipt)),
    result: JSON.stringify(encodeValue(result)),
  })
  storeEvidence(port, { tenant, session, operation }, evidence)
  const moved = moveJournal(port, start, { tail, revision, seq, epoch })
  if (moved !== null) return moved
  const work =
    batch.history === null || batch.basis === null
      ? undefined
      : workOf(port, { tenant, session, revision, bytes, entries, decided: batch.basis })
  const carried =
    batch.history === null || batch.basis === null
      ? undefined
      : carriedOf({
          entries,
          basis: batch.history,
          calls,
          after: indexAfter(port, { tenant, session }, snapshot),
        })
  const settled = participated(result, false, work, committed, carried)
  return withChildRecord(port, received, tenant, settled)
}

function moveJournal(
  port: ParticipantPort,
  start: CommandStart,
  move: Readonly<{ tail: bigint; revision: string; seq: bigint; epoch: string }>,
): ParticipantReply | null {
  const { tenant, session, journal } = start
  const { tail, revision, seq, epoch } = move
  if (journal !== undefined)
    return advanceTail(port, { tenant, session, tail, revision, seq, epoch })
  port.execute(
    'INSERT INTO sl_journal (tenant, session, tail, commit_seq, epoch) VALUES (?, ?, ?, ?, ?)',
    [tenant, session, BigInt(revision), seq, epoch],
  )
  return null
}

function recordOf(command: SessionCommand, start: CommandStart): OperationRecord | null {
  const { held } = start
  return held === undefined
    ? null
    : {
        operation: command.input.operation,
        digest: text(held['input_digest']),
        receipt: JSON.parse(packed(held['receipt'])) as CommitReceipt,
      }
}

function settleDecision(
  port: ParticipantPort,
  received: Received,
  start: CommandStart,
  decision: Decision,
  judged: Omit<CommandBatch, 'entries'>,
): ParticipantReply {
  const { command } = received
  const { previous } = start
  if (decision.kind === 'rejected') return stopped(decision.failure)
  if (decision.kind === 'control-answer') return saveControlAnswer(port, received, start, decision)
  if (decision.kind === 'recovered') return recallOriginal(port, received, start, decision)
  if (decision.entries.length === 0 && command.kind === 'considerAutoArchive' && previous !== null)
    return participated({ result: autoArchiveResult(previous), receipt: null }, false)
  return publishCommand(port, received, start, { ...judged, ...decision })
}

function runCommand(
  received: Received,
  port: ParticipantPort,
  intakeLimits: SessionIntakeLimits,
  permissionChange: SessionPermissionChangeBasis | undefined,
): ParticipantReply {
  const { command, guards } = received
  if (command.kind === 'commitDerived' && command.input.value.kind === 'compaction')
    return runCompactionCommand(port, command, received.evidence, received.at)
  const start = commandStart(command, port)
  if (!isStart(start)) return start
  const reads = commandReads(port, command, start, parsedSnapshots.covering, received.carried)
  if ('kind' in reads) return reads
  const basis = commandBasis(command, start.previous)
  const history = commandHistory(port, start, basis)
  if (history === 'too-many')
    return definite('read-bound', 'the history index of the session exceeds the read bound')
  const { previous } = start
  const prepared =
    history === null || previous === null ? previous : { ...previous, historyIndex: history.index }
  const lent = lentTo(port, start, prepared, command)
  const decision: Decision = decide(lent, command, guards, recordOf(command, start), {
    ...reads,
    ...(permissionChange === undefined ? {} : { permissionChange }),
    intakeLimits,
    ...(history === null ? {} : { history: history.reads }),
  })
  return settleDecision(port, received, start, decision, { prepared, history, basis })
}

type ChildRecordBatch = Omit<EntriesBatch, 'admitted' | 'answer'> & Readonly<{ answer: null }>
type SameLogBatch = EntriesBatch | LogBatch | ChildRecordBatch
type SameLogRecord = Readonly<{
  form: 'entries' | 'log' | 'batch'
  receipt: unknown
  result: unknown
}>

function publishSameLog(
  port: ParticipantPort,
  batch: SameLogBatch,
  at: string | null,
  record: (receipt: CommitReceipt) => SameLogRecord,
): ParticipantReply {
  const { tenant, session, operation, journal, previous, snapshot, entries } = batch
  const revision = String(journal.tail + 1n)
  const receipt = batchReceipt({ tenant, session, operation, seq: journal.seq, revision, entries })
  const written = writeBatch(port, {
    tenant,
    session,
    revision,
    epoch: journal.epoch,
    previous,
    snapshot,
    entries,
    receipt,
    seq: journal.seq,
    at,
    left: batch.left,
  })
  if (written.kind !== 'written') return written
  const { epoch, bytes, batch: committed } = written
  const granted = recordAttemptGrants(port, { tenant, session, entries, receipt })
  if (granted !== null) return granted
  writeInputs(port, { tenant, session }, 'admitted' in batch ? batch.admitted : [])
  const saved = record(receipt)
  insertOperation(port, {
    tenant,
    session,
    operation,
    digest: batch.digest,
    form: saved.form,
    revision: BigInt(revision),
    receipt: JSON.stringify(encodeValue(saved.receipt)),
    result: JSON.stringify(encodeValue(saved.result)),
  })
  const moved = advanceTail(port, {
    tenant,
    session,
    tail: journal.tail,
    revision,
    seq: journal.seq,
    epoch,
  })
  if (moved !== null) return moved
  const decided = 'decision' in batch ? batch.decision : 'none'
  const carried =
    batch.calls === undefined
      ? undefined
      : carriedOf({
          entries,
          basis: 'history' in batch && batch.history !== undefined ? batch.history : null,
          calls: batch.calls,
          after: indexAfter(port, { tenant, session }, snapshot),
        })
  return participated(
    batch.answer,
    false,
    workOf(port, { tenant, session, revision, bytes, entries, decided }),
    committed,
    carried,
  )
}

function withDigest(reply: ParticipantReply, digest: string, extra: object = {}): ParticipantReply {
  return reply.kind === 'participated'
    ? { ...reply, response: { ...(reply.response as object), ...extra, digest } }
    : reply
}

function runEntries(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
  at: string | null,
) {
  const judged = judgeEntries(facts, port, parsedSnapshots.covering)
  switch (judged.kind) {
    case 'unsupported':
      return { kind: 'unsupported', basis: { reason: judged.reason } } as const
    case 'stopped':
      return stopped(judged.failure)
    case 'definite':
      return definite(judged.failure, judged.diagnostic)
    case 'failed':
      return { kind: 'failed', diagnostic: judged.diagnostic } as const
    case 'recovered':
      return withDigest(participated(judged.result, true), judged.digest)
    case 'publish':
      return withDigest(
        publishSameLog(port, judged.batch, at, receipt => ({
          form: 'entries',
          receipt,
          result: judged.batch.answer,
        })),
        judged.batch.digest,
      )
  }
}

function runLog(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
  at: string | null,
) {
  const judged = judgeLog(facts, port, parsedSnapshots.covering)
  switch (judged.kind) {
    case 'unsupported':
      return { kind: 'unsupported', basis: { reason: judged.reason } } as const
    case 'stopped':
      return {
        kind: 'conflict',
        basis: { failure: encodeValue(judged.failure), recorded: false },
      } as const
    case 'definite':
      return {
        kind: 'conflict',
        basis: { ...definiteBasis(judged.failure, judged.diagnostic), recorded: false },
      } as const
    case 'failed':
      return { kind: 'failed', diagnostic: judged.diagnostic } as const
    case 'recovered':
      return withDigest(participated(judged.result, true), judged.digest, {
        recorded: judged.recorded,
      })
    case 'publish': {
      const { answer } = judged.batch
      return withDigest(
        publishSameLog(port, judged.batch, at, () => ({
          form: 'log',
          receipt: answer,
          result: answer,
        })),
        judged.batch.digest,
        { recorded: true },
      )
    }
  }
}

function evidenceOf(value: JsonValue | undefined): string | null | 'malformed' {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return 'malformed'
  const { owner, record, revision, digest } = value as Readonly<Record<string, JsonValue>>
  return [owner, record, revision, digest].every(member => typeof member === 'string')
    ? JSON.stringify({ owner, record, revision, digest })
    : 'malformed'
}

function recordAttemptGrants(
  port: ParticipantPort,
  input: Readonly<{
    tenant: string
    session: string
    entries: readonly HistoryEntry[]
    receipt: CommitReceipt
  }>,
): ParticipantReply | null {
  const { tenant, session, entries, receipt } = input
  for (const entry of entries) {
    if (entry.kind !== 'run.attempt-started') continue
    const { attempt } = (plainOf(entry.payload) ?? {}) as Record<string, unknown>
    if (typeof attempt !== 'string')
      return { kind: 'failed', diagnostic: 'an SE15 entry without its attempt' }
    port.execute(
      'INSERT INTO sl_attempt_grant (tenant, session, attempt, position, grant) VALUES (?, ?, ?, ?, ?)',
      [tenant, session, attempt, BigInt(entry.id), JSON.stringify(encodeValue(receipt.source))],
    )
  }
  return null
}

function intakeLimitsOf(value: JsonValue | undefined): SessionIntakeLimits | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  if (!('maxPendingInputs' in value) || !('maxInputBytes' in value)) return null
  const { maxPendingInputs, maxInputBytes } = value
  if (typeof maxPendingInputs !== 'number' || typeof maxInputBytes !== 'number') return null
  try {
    return sessionIntakeLimits({ maxPendingInputs, maxInputBytes })
  } catch (error) {
    if (error instanceof TypeError) return null
    throw error
  }
}

function runCommandFacts(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
  basis: SessionCommitBasis,
  at: string | null,
): ParticipantReply {
  if (typeof facts['command'] !== 'object' || !Array.isArray(facts['guards']))
    return {
      kind: 'unsupported',
      basis: {
        reason: 'the facts are neither a command, a check, a same-log commit nor a query',
      },
    }
  let command: SessionCommand
  let guards: GuardCommand[]
  try {
    command = decodeValue(facts['command'] as JsonValue) as SessionCommand
    guards = decodeValue(facts['guards'] as JsonValue) as GuardCommand[]
  } catch (error) {
    return {
      kind: 'unsupported',
      basis: { reason: error instanceof Error ? error.message : 'undecodable facts' },
    }
  }
  const evidence = evidenceOf(facts['evidence'])
  if (evidence === 'malformed')
    return {
      kind: 'unsupported',
      basis: { reason: 'the access evidence of the command is not a durable evidence' },
    }
  const intakeLimits = intakeLimitsOf(facts['intakeLimits'])
  if (intakeLimits === null)
    return { kind: 'unsupported', basis: { reason: 'invalid intake limits' } }
  const permissionChange =
    basis.kind === 'permission-change' &&
    basis.permissionChange.operation === command.input.operation
      ? { ...basis.permissionChange, operation: command.input.operation }
      : undefined
  const carried = carriedRelatedOf(facts['carried'])
  const received = { command, guards, evidence, at, ...(carried === undefined ? {} : { carried }) }
  const reply = runCommand(received, port, intakeLimits, permissionChange)
  return reply.kind === 'participated'
    ? { ...reply, response: { ...(reply.response as object), digest: commandDigest(command) } }
    : reply
}

function runQueryFacts(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
): ParticipantReply {
  const { tenant, session, operation } = facts as Record<string, unknown>
  return typeof tenant === 'string' && typeof session === 'string' && typeof operation === 'string'
    ? runQuery(port, tenant, session, operation)
    : { kind: 'unsupported', basis: { reason: 'query facts are incomplete' } }
}

function executeSession(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
  basis: SessionCommitBasis,
): ParticipantReply {
  const at = facts['at'] ?? null
  if (at !== null && typeof at !== 'string')
    return { kind: 'unsupported', basis: { reason: 'the commit time is not a text' } }
  switch (facts['intent']) {
    case 'query':
      return runQueryFacts(facts, port)
    case 'entries':
      return runEntries(facts, port, at)
    case 'log':
      return runLog(facts, port, at)
    case 'check':
      return runChecks(facts, port)
    case 'command':
      return runCommandFacts(facts, port, basis, at)
    case 'child-record':
      return runChildRecord(facts, port, at)
    case 'prefix-import':
      return runPrefixImport(facts, port)
    default:
      return {
        kind: 'unsupported',
        basis: {
          reason: 'the facts are neither a command, a check, a same-log commit nor a query',
        },
      }
  }
}

const participant: ParticipantModule = {
  participant: 'session',
  protocol: SESSION_COMMIT_PROTOCOL,
  execute(facts, port) {
    const basis = readSessionBasis(facts, port)
    if (basis === null)
      return { kind: 'unsupported', basis: { reason: 'Session commit basis mismatch' } }
    let reply: ParticipantReply
    try {
      reply = executeSession(facts, port, basis)
    } catch (error) {
      if (error instanceof LogGap) return { kind: 'failed', diagnostic: error.message }
      throw error
    }
    return reply
  },
}

export default refusingMalformedEntries(participant)
