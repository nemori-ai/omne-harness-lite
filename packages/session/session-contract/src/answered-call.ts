import type { Message } from '@omne-harness/message'
import { invalid, rejected } from './decision-support.ts'
import { decodeEntry } from './entries.ts'
import type { CommitReceipt, HistoryEntry } from './faces.ts'
import type { SessionOperationId, SessionRevision } from './identity.ts'
import type { DecideReads, Decision, OperationRecord } from './judgments.ts'
import { digestOf } from './operations.ts'
import type { SessionCommand } from './ports.ts'
import { answersCall, writesCall } from './run-closure.ts'
import type { WorkSnapshot } from './values.ts'

/** The tool message a call already has, and the receipt of the commit that wrote it when the store holds one. */
export type CallAnswer = Readonly<{ message: Message; receipt: CommitReceipt | null }>

/** The kinds the answer of a call is read from: its tool message, and the assistant message that writes the call. */
export const CALL_ANSWER_KINDS = Object.freeze(['message.tool', 'message.assistant'] as const)

export type AnswerLog = Readonly<{
  /** The entries of `CALL_ANSWER_KINDS`, newest first. */
  newestFirst: () => Iterable<HistoryEntry>
  receiptAt: (revision: SessionRevision) => CommitReceipt | null
}>

/** The call a message answers although the work state no longer holds it open. The log says whether it has an answer. */
const settledCall = (
  snapshot: Pick<WorkSnapshot, 'unansweredCalls'>,
  message: Message,
): string | null => {
  const call = answersCall(message)
  return call === null || snapshot.unansweredCalls?.includes(call) === true ? null : call
}

/** The latest tool message of a call, down to the message that writes the call. Null: it has none. */
function latestAnswer(
  call: string,
  newestFirst: Iterable<HistoryEntry>,
): Readonly<{ message: Message; revision: SessionRevision }> | null | 'unreadable' {
  for (const row of newestFirst) {
    const decoded = decodeEntry(row)
    if (!('ok' in decoded)) return 'unreadable'
    const entry = decoded.ok
    if (entry.kind === 'message.tool' && answersCall(entry.message) === call)
      return { message: entry.message, revision: row.revision }
    if (
      entry.kind === 'message.assistant' &&
      entry.message.blocks.some(block => writesCall(block) && block.callId === call)
    )
      return null
  }
  return null
}

/** What a store reads for a tool message. The log is read only when the work state does not hold the call open. */
export function callAnswerReads(
  command: SessionCommand,
  snapshot: WorkSnapshot | null,
  log: AnswerLog,
): Pick<DecideReads, 'callAnswer'> {
  if (snapshot === null || command.kind !== 'recordMessage') return {}
  const { value } = command.input
  const call = 'message' in value ? settledCall(snapshot, value.message) : null
  if (call === null) return {}
  const found = latestAnswer(call, log.newestFirst())
  if (found === 'unreadable') return {}
  if (found === null) return { callAnswer: null }
  return { callAnswer: { message: found.message, receipt: log.receiptAt(found.revision) } }
}

type KeptStore = Readonly<{
  snapshot: WorkSnapshot
  entries: readonly HistoryEntry[]
  operations: ReadonlyMap<
    SessionOperationId,
    Readonly<{ record: Pick<OperationRecord, 'receipt'> }>
  >
}>

/** The reads of a writer that keeps its log and its operations in memory. */
export function keptCallAnswer(
  command: SessionCommand,
  store: KeptStore | undefined,
): Pick<DecideReads, 'callAnswer'> {
  if (store === undefined) return {}
  const kinds: readonly string[] = CALL_ANSWER_KINDS
  return callAnswerReads(command, store.snapshot, {
    newestFirst: () => store.entries.filter(row => kinds.includes(row.kind)).reverse(),
    receiptAt: revision =>
      [...store.operations.values()].find(({ record }) => record.receipt.revision === revision)
        ?.record.receipt ?? null,
  })
}

/** A call has one tool message: the same one again is recognized, another one is refused. Null: the call has none yet. */
export function judgeCallAnswer(
  snapshot: WorkSnapshot,
  message: Message,
  { callAnswer }: Pick<DecideReads, 'callAnswer'>,
): Decision | null {
  if (settledCall(snapshot, message) === null || callAnswer === null) return null
  if (callAnswer === undefined)
    return rejected({
      kind: 'unavailable',
      owner: '@omne-harness/session-contract',
      diagnostic: 'the store did not say whether the call has a tool message',
    })
  const { receipt } = callAnswer
  return receipt !== null && digestOf(callAnswer.message) === digestOf(message)
    ? { kind: 'recovered', receipt }
    : invalid('value.message', 'the call already has a tool message')
}
