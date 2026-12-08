import assert from 'node:assert/strict'
import { judgeMessage, type Message } from '@omne-harness/message'
import { decodeModelCallId } from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { Failure, ProducedResult, Reply } from './evaluation.ts'
import { NO_STANDING } from './testing-graphs.ts'
import type { AcceptedInput, AgentEvent, CommandReceipt } from './execution.ts'
import {
  decodeActionId,
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeInputId,
  decodeStepId,
  type Access,
  type ActionId,
  type AgentExecutionId,
  type AgentOperationId,
  type Authority,
  type ConsumptionId,
  type DurableEvidence,
} from './identity.ts'
import type { AgentJournal, OriginalInputAcceptance } from './journal.ts'
import type { AgentLoopJournal, LoopJournalCommit, LoopRecordRead } from './loop-journal.ts'
import type { LoopOutcome } from './loop-outcome.ts'
import { foldLoopRecord, type LoopRecordEntry } from './loop-record.ts'
import type { HandoffOutcome, HandoffReference, PendingHandoff } from './passages.ts'
import { uncoveredCase } from './testing-case.ts'

export type AgentJournalCoreJournal<P> = AgentJournal<P> & AgentLoopJournal<P>

/** An execution the fixture opened with `openLoop`: the suite advances it with `appendLoop` and reads it with `loadLoop`. */
export interface AgentJournalCoreOpened<P> {
  readonly journal: AgentJournalCoreJournal<P>
  readonly access: Access<P>
  readonly execution: AgentExecutionId
  readonly receipt: CommandReceipt
  readonly authority: Authority
  /** An input Session accepted for this Run; it holds the input until a new-input submit hands it over. */
  readonly acceptInput: (name: string) => Promise<AcceptedInput>
  readonly produceResult?: (name: string) => Promise<
    Readonly<{
      result: ProducedResult
      consumption: ConsumptionId
      transfer: Parameters<AgentJournal<P>['recordResult']>[0]['transfer']
    }>
  >
  readonly faultNext?: (
    method: 'recordControl' | 'submit' | 'appendLoop',
    outcome: 'applied' | 'dropped' | 'pending',
  ) => void
  readonly otherAccess?: Access<P>
  readonly takeover?: (name: string) => Promise<Authority>
}

export interface AgentJournalCoreFixture<P> {
  open(name: string): Promise<AgentJournalCoreOpened<P>>
}

type Opened<P> = AgentJournalCoreOpened<P>

export function identity<T>(decoded: Outcome<T, unknown>, what: string): T {
  if (!('ok' in decoded)) throw new TypeError(`the suite value ${what} is invalid`)
  return decoded.ok
}
export const operation = (name: string): AgentOperationId =>
  identity(decodeAgentOperationId(`core-${name}`), name)
const actionOf = (name: string): ActionId => identity(decodeActionId(`core-${name}/action`), name)
export const evidence = (record: string): DurableEvidence => ({
  owner: 'suite',
  record,
  revision: '1',
  digest: `suite:${record}`,
})
export const PROVIDER = {
  owner: 'suite',
  name: 'message-handoff',
  revision: '1',
  digest: 'suite:handoff',
}

function message(text: string, suffix: string, role: 'user' | 'assistant' = 'user'): Message {
  const judged = judgeMessage({
    id: `msg_${'c'.repeat(22 - suffix.length)}${suffix}`,
    role,
    blocks: [
      { kind: 'text', id: `blk_${suffix}`, visibility: { toHuman: true, toModel: true }, text },
    ],
  })
  if (!('ok' in judged)) throw new TypeError(`the suite message ${text} is invalid`)
  return judged.ok
}

export function input(id: string, text = id): AcceptedInput {
  return {
    id: identity(decodeInputId(`core-${id}`), id),
    content: message(text, id.padStart(2, '0').slice(-2)),
    source: null,
    priority: 'ordinary',
  }
}

export async function ok<T>(reply: Reply<T>, what: string): Promise<T> {
  const outcome = await reply
  assert.ok('ok' in outcome, `${what} should succeed, got ${JSON.stringify(outcome)}`)
  return outcome.ok
}

export async function refused<T>(
  reply: Reply<T>,
  kind: Failure['kind'],
  what: string,
): Promise<Failure> {
  const outcome = await reply
  assert.ok('failure' in outcome, `${what} should fail with ${kind}, got success`)
  assert.equal(outcome.failure.kind, kind, `${what} should fail with ${kind}`)
  return outcome.failure
}

export async function notSuccessful<T>(reply: Reply<T>, what: string): Promise<void> {
  const outcome = await reply
  assert.ok('failure' in outcome, `${what} should not succeed`)
}

export async function read<P>(opened: Opened<P>): Promise<LoopRecordRead> {
  return ok(opened.journal.loadLoop({ ...opened.access, execution: opened.execution }), 'loadLoop')
}

async function revision<P>(opened: Opened<P>): Promise<number> {
  return Number((await read(opened)).revision)
}

export async function events<P>(opened: Opened<P>): Promise<readonly AgentEvent[]> {
  const page = await ok(
    opened.journal.output.read({
      ...opened.access,
      execution: opened.execution,
      after: null,
      limit: 100,
    }),
    'read',
  )
  assert.equal(page.kind, 'page', 'the suite reads within the retained window')
  return page.kind === 'page' ? page.events : []
}

export function query<P>(opened: Opened<P>, id: AgentOperationId) {
  return ok(
    opened.journal.query({ ...opened.access, execution: opened.execution, operation: id }),
    `query ${id}`,
  )
}

export function nextCall(record: LoopRecordRead): number {
  const folded = foldLoopRecord(record.entries)
  assert.ok('ok' in folded, `the record of the execution folds, got ${JSON.stringify(folded)}`)
  return folded.ok.calls.length + 1
}

export function commitAt<P>(
  opened: Opened<P>,
  record: LoopRecordRead,
  name: string,
  authority: Authority = opened.authority,
  overrides: Partial<LoopJournalCommit<P>> = {},
): LoopJournalCommit<P> {
  return {
    ...opened.access,
    execution: opened.execution,
    operation: operation(name),
    authority,
    expected: record.revision,
    append: [],
    events: [],
    effects: [],
    caller: { kind: 'none' },
    ...overrides,
  }
}

/** A tool call the record asks for and does not issue: an entry that obliges nothing at the end. */
export function asked(call: number, name: string): LoopRecordEntry {
  return {
    kind: 'asked',
    call,
    target: { kind: 'tool', tool: 'suite', action: actionOf(name) },
    request: null,
  }
}

export async function takeWrite<P>(
  opened: Opened<P>,
  name = 'take',
): Promise<LoopJournalCommit<P>> {
  const record = await read(opened)
  const taken = await ok(
    opened.journal.inputs({
      ...opened.access,
      execution: opened.execution,
      watermark: record.inputWatermark,
    }),
    'inputs',
  )
  const call = nextCall(record)
  return commitAt(opened, record, name, opened.authority, {
    append: [
      { kind: 'taken', call, batch: taken.batch.id },
      { kind: 'fed', call, answer: { kind: 'inline', value: null } },
    ],
    events: [{ kind: 'input-taken', batch: taken.batch }],
  })
}

export async function take<P>(opened: Opened<P>, name = 'take'): Promise<CommandReceipt> {
  return ok(opened.journal.appendLoop(await takeWrite(opened, name)), `the take ${name}`)
}

export function finishWrite<P>(
  opened: Opened<P>,
  record: LoopRecordRead,
  name: string,
  authority: Authority = opened.authority,
): LoopJournalCommit<P> {
  const outcome: LoopOutcome = { kind: 'complete' }
  return commitAt(opened, record, name, authority, {
    append: [
      { kind: 'issued', call: nextCall(record), target: { kind: 'finish', outcome } },
      { kind: 'finished', outcome, standing: NO_STANDING },
    ],
  })
}

export async function end<P>(
  opened: Opened<P>,
  name = 'end',
  authority: Authority = opened.authority,
): Promise<CommandReceipt> {
  await take(opened, `take-${name}`)
  return ok(
    opened.journal.appendLoop(finishWrite(opened, await read(opened), name, authority)),
    'the complete end',
  )
}

export async function endCancelled<P>(
  opened: Opened<P>,
  control: AgentOperationId,
  name = 'end-cancelled',
): Promise<CommandReceipt> {
  const write = commitAt(opened, await read(opened), name, opened.authority, {
    append: [
      { kind: 'cancelled', control },
      { kind: 'finished', outcome: { kind: 'cancelled' }, standing: NO_STANDING },
    ],
  })
  return ok(opened.journal.appendLoop(write), 'the cancelled end')
}

export function submitAcceptance<P>(
  opened: Opened<P>,
  name: string,
  value: AcceptedInput,
  decision: HandoffOutcome['decision'] = {
    kind: 'prepared',
    message: value.content,
    admission: evidence(`admission/${name}`),
  },
): OriginalInputAcceptance {
  const handoff: Extract<HandoffReference, { kind: 'input' }> = {
    kind: 'input',
    execution: opened.execution,
    entry: operation(name),
    input: value.id,
  }
  return {
    entry: { kind: 'submit', operation: operation(name), execution: opened.execution, value },
    handoff,
    outcome: {
      request: {
        kind: 'input',
        reference: handoff,
        entry: { kind: 'submit', operation: operation(name), execution: opened.execution, value },
        source: { kind: 'external-input', input: value.id },
      },
      origin: {
        kind: 'submit',
        executionBinding: evidence(`binding/${opened.execution}`),
        delivery: { kind: 'durable-view' },
      },
      provider: PROVIDER,
      qualification: evidence(`qualification/${name}`),
      record: evidence(`record/${name}`),
      decision,
    },
  }
}

export function newSubmit<P>(opened: Opened<P>, name: string, value: AcceptedInput) {
  return {
    ...opened.access,
    execution: opened.execution,
    operation: operation(name),
    value,
    lineage: { kind: 'new-input' as const, original: submitAcceptance(opened, name, value) },
  }
}

export function recognizingSubmit<P>(
  opened: Opened<P>,
  name: string,
  value: AcceptedInput,
  original: OriginalInputAcceptance,
) {
  return {
    ...opened.access,
    execution: opened.execution,
    operation: operation(name),
    value,
    lineage: { kind: 'recognize-input' as const, original },
  }
}

const STEP = identity(decodeStepId('core-loop-step'), 'step')

/** A model reply the execution hands off for message admission, prepared on the record as it reads now. */
export function pendingHandoff<P>(
  opened: Opened<P>,
  record: LoopRecordRead,
  name: string,
  node = 'loop',
): PendingHandoff {
  const call = identity(decodeModelCallId(`mcall_${'0'.repeat(20)}${name.slice(-2)}`), 'call')
  return {
    kind: 'execution',
    reference: { kind: 'execution', execution: opened.execution, operation: operation(name) },
    predecessor: record.revision,
    position: { step: STEP, node, slot: 'reply' },
    source: {
      kind: 'model-reply',
      step: STEP,
      action: actionOf(name),
      call,
      result: {
        producer: { kind: 'model', call },
        version: 'v1',
        delivery: null,
        source: evidence(`result/${name}`),
      },
    },
    candidate: message(`reply ${name}`, name.padStart(2, '0').slice(-2), 'assistant'),
    originalAdvance: opened.authority,
    predecessorHandoff: null,
  }
}

export function outcomeOf(
  request: PendingHandoff,
  decision: HandoffOutcome['decision'],
): HandoffOutcome {
  const name = request.reference.operation
  return {
    request,
    origin: null,
    provider: PROVIDER,
    qualification: evidence(`qualification/${name}`),
    record: evidence(`record/${name}`),
    decision,
  }
}

export function prepared(request: PendingHandoff): HandoffOutcome {
  return outcomeOf(request, {
    kind: 'prepared',
    message: request.candidate,
    admission: evidence(`admission/${request.reference.operation}`),
  })
}

export function prepareWrite<P>(
  opened: Opened<P>,
  record: LoopRecordRead,
  name: string,
  request: PendingHandoff,
): LoopJournalCommit<P> {
  return commitAt(opened, record, name, opened.authority, {
    handoff: { kind: 'prepare', request },
  })
}

/** The append that applies the outcome of a prepared reply: the call it asks next, the message and the admission fact. */
export function resolveWrite<P>(
  opened: Opened<P>,
  record: LoopRecordRead,
  name: string,
  outcome: HandoffOutcome,
  overrides: Partial<LoopJournalCommit<P>> = {},
): LoopJournalCommit<P> {
  const { decision } = outcome
  const source = outcome.request.source
  const admitted = decision.kind === 'prepared'
  return commitAt(opened, record, name, opened.authority, {
    append: [asked(nextCall(record), name)],
    events: admitted
      ? [{ kind: 'message', message: decision.message, source: decision.admission }]
      : [],
    caller: admitted
      ? {
          kind: 'message',
          message: decision.message,
          source: outcome.record,
          admission: decision.admission,
        }
      : { kind: 'none' },
    handoff: { kind: 'resolve', outcome },
    ...(source.kind === 'model-reply'
      ? {
          replyAdmission: {
            step: source.step,
            action: source.action,
            call: source.call,
            resultVersion: source.result.version,
            decision: admitted ? 'admitted' : 'rejected',
            source: admitted ? decision.admission : decision.evidence,
          },
        }
      : {}),
    ...overrides,
  })
}

export function cancelControl<P>(opened: Opened<P>, name = 'cancel') {
  return {
    ...opened.access,
    execution: opened.execution,
    operation: operation(name),
    command: { kind: 'cancel' as const, reason: evidence(`reason/${name}`) },
  }
}

export function stage<P>(
  opened: Opened<P>,
  name: string,
  target: AgentOperationId,
  which:
    | 'intent-established'
    | 'qualification-revoked'
    | 'producer-confirmed'
    | 'physically-stopped'
    | 'duty-released',
  state: 'reached' | 'unresolved' = 'reached',
  source = evidence(`stage/${which}`),
) {
  return {
    ...opened.access,
    execution: opened.execution,
    operation: operation(name),
    target,
    stage: which,
    state,
    source,
  }
}

export function controlEvents(all: readonly AgentEvent[]) {
  return all.flatMap(event =>
    event.body.kind === 'control'
      ? [[event.body.operation, event.body.stage, event.body.state] as const]
      : [],
  )
}

export async function advances<P>(
  opened: Opened<P>,
  write: () => Promise<unknown>,
): Promise<readonly [number, number]> {
  const before = await revision(opened)
  const first = await write()
  const middle = await revision(opened)
  const second = await write()
  assert.deepEqual(second, first, 'the retry of the same operation answers the original result')
  return [middle - before, (await revision(opened)) - middle]
}

export const MISSING_EXECUTION: AgentExecutionId = identity(
  decodeAgentExecutionId('core-missing-execution'),
  'missing execution',
)

export async function requireOtherAccess<P>(opened: Opened<P>): Promise<Access<P> | undefined> {
  if (opened.otherAccess !== undefined) return opened.otherAccess
  await uncoveredCase('', 'otherAccess control').run()
  return undefined
}
