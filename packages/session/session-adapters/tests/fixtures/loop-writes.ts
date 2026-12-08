import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import {
  decodeActionId,
  decodePassageId,
  decodeStepId,
  foldLoopRecord,
  type Access,
  type AgentExecutionId,
  type AgentJournal,
  type AgentLoopJournal,
  type Authority,
  type DurableEvidence,
  type LoopIssueTarget,
  type LoopJournalCommit,
  type LoopOutcome,
  type LoopRecordEntry,
  type LoopRecordRead,
  type PendingCall,
  type PendingHandoff,
  type Waiting,
} from '@omne-harness/agent-contract'
import type { Message } from '@omne-harness/message'
import { evidence, ok, operation } from './common-journal.ts'

export type LoopScene = Readonly<{
  access: Access<string>
  execution: AgentExecutionId
  view: Readonly<{ journal: AgentJournal<string>; loopJournal: AgentLoopJournal<string> }>
}>
type Commit = LoopJournalCommit<string>
export type LoopWrite = Pick<Commit, 'append'> &
  Partial<Omit<Commit, keyof Access<string> | 'execution' | 'operation' | 'append'>>

export const at = (s: LoopScene) => ({ ...s.access, execution: s.execution })

export async function read(s: LoopScene): Promise<LoopRecordRead> {
  return ok(await s.view.loopJournal.loadLoop(at(s)))
}

export const nextCall = (record: LoopRecordRead): number =>
  ok(foldLoopRecord(record.entries)).calls.length + 1

function holder(record: LoopRecordRead): Authority {
  if (record.executionAttachment === null) throw new Error('an active attachment is expected')
  return record.executionAttachment
}

export async function commitOf(s: LoopScene, name: string, write: LoopWrite): Promise<Commit> {
  const record = await read(s)
  return {
    ...at(s),
    operation: operation(name),
    authority: write.authority ?? holder(record),
    expected: record.revision,
    events: [],
    effects: [],
    caller: { kind: 'none' },
    ...write,
  }
}

export async function append(s: LoopScene, name: string, write: LoopWrite) {
  return s.view.loopJournal.appendLoop(await commitOf(s, name, write))
}

export async function takeWrite(
  s: LoopScene,
  name = 'take',
  waits: readonly Waiting[] = [],
): Promise<Commit> {
  const record = await read(s)
  const { batch } = ok(await s.view.journal.inputs({ ...at(s), watermark: record.inputWatermark }))
  const call = nextCall(record)
  return commitOf(s, name, {
    append: [
      { kind: 'taken', call, batch: batch.id },
      { kind: 'fed', call, answer: { kind: 'inline', value: null } },
    ],
    events: [
      { kind: 'input-taken', batch },
      ...(waits.length > 0 ? [{ kind: 'waiting' as const, waits }] : []),
    ],
  })
}

export async function takeLoop(s: LoopScene, name = 'take', waits: readonly Waiting[] = []) {
  return ok(await s.view.loopJournal.appendLoop(await takeWrite(s, name, waits)))
}

/** A call as the engine asks it: the request, then its before-call pass with no members. */
export function asking(call: number, target: LoopIssueTarget): LoopRecordEntry[] {
  const point = target.kind === 'model' ? 'before_model_call' : 'before_action'
  return [
    { kind: 'asked', call, target, request: null },
    { kind: 'agent-pass', call, point, action: null, chain: [] },
    { kind: 'agent-passed', call, point, action: null, outcome: 'go', effect: null },
  ]
}

export const targetOf = (pending: PendingCall): LoopIssueTarget =>
  pending.kind === 'model'
    ? { kind: 'model', action: pending.action }
    : { kind: 'tool', tool: 'tool', action: pending.action }

export async function issueWrite(
  s: LoopScene,
  name: string,
  calls: readonly PendingCall[],
  extra: Partial<LoopWrite> = {},
): Promise<Commit> {
  const record = await read(s)
  const first = nextCall(record)
  const authority = extra.authority ?? holder(record)
  return commitOf(s, name, {
    append: calls.flatMap((pending, index) => {
      const target = targetOf(pending)
      const call = first + index
      return [...asking(call, target), { kind: 'issued' as const, call, target }]
    }),
    effects: calls.map(pending => ({ action: pending.action, pending, authority })),
    ...extra,
  })
}

export async function issue(
  s: LoopScene,
  name: string,
  calls: readonly PendingCall[],
  extra: Partial<LoopWrite> = {},
) {
  return ok(await s.view.loopJournal.appendLoop(await issueWrite(s, name, calls, extra)))
}

export async function callOf(s: LoopScene, action: PendingCall['action']): Promise<number> {
  const found = (await read(s)).entries.find(
    entry =>
      entry.kind === 'issued' && entry.target.kind !== 'finish' && entry.target.action === action,
  )
  if (found?.kind !== 'issued') throw new Error(`no issued call of ${action}`)
  return found.call
}

/** The append that ends the record: a complete end is the finish call the decider asks, and the end. */
export async function finishWrite(
  s: LoopScene,
  name = 'end',
  outcome: LoopOutcome = { kind: 'complete' },
  extra: Partial<LoopWrite> = {},
): Promise<Commit> {
  const record = await read(s)
  const ends: LoopRecordEntry = { kind: 'finished', standing: NO_STANDING, outcome }
  return commitOf(s, name, {
    append:
      outcome.kind === 'complete'
        ? [{ kind: 'issued', call: nextCall(record), target: { kind: 'finish', outcome } }, ends]
        : [ends],
    ...extra,
  })
}

export async function finishLoop(
  s: LoopScene,
  name = 'end',
  outcome: LoopOutcome = { kind: 'complete' },
) {
  return s.view.loopJournal.appendLoop(await finishWrite(s, name, outcome))
}

const SAID = { owner: 'test', name: 'message-handoff', revision: '1', digest: 'test:said' }

/** Prepares a message's hand-off alone, as a loop execution does, and answers the append that applies it with the next call it asks. */
export async function sayWrite(
  s: LoopScene,
  name: string,
  message: Message,
  record: DurableEvidence = evidence(`${name}/record`),
  admission: DurableEvidence = evidence(`${name}/admission`),
) {
  const before = await read(s)
  const step = ok(decodeStepId(`loop-step-${name}`))
  const request: PendingHandoff = {
    kind: 'execution',
    reference: { kind: 'execution', execution: s.execution, operation: operation(`${name}-h`) },
    predecessor: before.revision,
    position: { step, node: 'loop', slot: name },
    source: { kind: 'reminder', passage: ok(decodePassageId(`${name}/reminder`)) },
    candidate: message,
    originalAdvance: holder(before),
    predecessorHandoff: null,
  }
  ok(await append(s, `${name}-prepare`, { append: [], handoff: { kind: 'prepare', request } }))
  const target = {
    kind: 'tool' as const,
    tool: 'Files',
    action: ok(decodeActionId(`said-${name}`)),
  }
  const outcome = {
    request,
    origin: null,
    provider: SAID,
    qualification: evidence(`${name}/qualification`),
    record,
    decision: { kind: 'prepared' as const, message, admission },
  }
  return commitOf(s, name, {
    append: [{ kind: 'asked', call: nextCall(await read(s)), target, request: null }],
    handoff: { kind: 'resolve', outcome },
    events: [{ kind: 'message', message, source: admission }],
    caller: { kind: 'message', message, source: record, admission },
  })
}

export async function say(
  s: LoopScene,
  name: string,
  message: Message,
  record: DurableEvidence = evidence(`${name}/record`),
  admission: DurableEvidence = evidence(`${name}/admission`),
) {
  return s.view.loopJournal.appendLoop(await sayWrite(s, name, message, record, admission))
}

/** A tool call the record asks for and does not issue: an entry that obliges nothing at the end. */
export const askedOf = (call: number, name: string): LoopRecordEntry => ({
  kind: 'asked',
  call,
  target: { kind: 'tool', tool: 'tool', action: ok(decodeActionId(`asked-${name}`)) },
  request: null,
})

/** Answers an issued call with what it received: the record no longer waits on it. */
export async function feed(
  s: LoopScene,
  name: string,
  pending: PendingCall,
  extra: Partial<LoopWrite> = {},
) {
  const call = await callOf(s, pending.action)
  const answer = { kind: 'received' as const, consumption: pending.consumption }
  return append(s, name, { append: [{ kind: 'fed', call, answer }], ...extra })
}

/** Hands an issued call over to the background, as the engine does: the record no longer waits on it. */
export async function handOver(s: LoopScene, name: string, pending: PendingCall) {
  const call = await callOf(s, pending.action)
  return append(s, name, {
    append: [
      { kind: 'custody', call, action: null, why: 'background' },
      { kind: 'fed', call, answer: { kind: 'inline', value: 'backgrounded' } },
    ],
  })
}

/** One action of a batch the model proposed, judged allowed and sent: Tool now runs its call. */
export async function sentAction(s: LoopScene, tool: Readonly<{ pending: PendingCall }>) {
  const call = nextCall(await read(s)),
    action = tool.pending.action
  const asked: LoopRecordEntry[] = [
    { kind: 'asked', call, target: { kind: 'act', actions: [action] }, request: { ids: ['a'] } },
    { kind: 'agent-pass', call, point: 'before_action', action, chain: [] },
    { kind: 'agent-passed', call, point: 'before_action', action, outcome: 'go', effect: null },
    {
      kind: 'judged',
      call,
      action,
      verdict: {
        kind: 'allowed',
        concurrent: false,
        request: null,
        admission: {
          evidence: { owner: 'agent', record: 'admitted', revision: '1', digest: 'sha256:a' },
          notice: null,
        },
      },
    },
  ]
  ok(await append(s, 'judge', { append: asked }))
  const authority = ok(
    await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }),
  ).executionAttachment
  if (authority === null) throw new Error('an active attachment is expected')
  ok(
    await append(s, 'send', {
      append: [{ kind: 'sent', call, action }],
      effects: [{ action, pending: tool.pending, authority: holder(await read(s)) }],
      events: [{ kind: 'waiting', waits: [{ kind: 'producer', pending: tool.pending }] }],
    }),
  )
  return call
}
