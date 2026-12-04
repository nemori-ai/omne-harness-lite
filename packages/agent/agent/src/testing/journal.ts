// Every write runs synchronously between two awaits, so it is atomic and the process writes in one order.
// The execution record has one writer, Session: this double keeps the AgentJournal half; a test seeds executions.
import type {
  AcceptedInput,
  AgentConclusion,
  AgentEvent,
  AgentEventBody,
  AgentExecutionId,
  AgentJournal,
  AgentOperationId,
  Authority,
  CallerCommit,
  CommandReceipt,
  CompactionState,
  ControlRecord,
  ControlStage,
  EffectIntent,
  EventPage,
  DurableEvidence,
  ExecutionControl,
  ExecutionHandoff,
  HandoffReference,
  InvokeRuntimeContext,
  OriginalInputAcceptance,
  ExecutionMutation,
  ExecutionRevision,
  ExecutionState,
  Failure,
  InputId,
  JournalCapabilities,
  PendingCall,
  ResultResponsibility,
  Adoption,
  Access,
  AgentJournalEntry,
  AgentReceivedProvider,
} from '@omne-harness/agent-contract'
import {
  acceptanceIn,
  decodeAgentExecutionId,
  decodeAgentOperationId,
} from '@omne-harness/agent-contract'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import {
  resolveToolInvocationRef,
  resolveToolOperationRef,
  type ToolInvocationParts,
  type ToolInvocationRef,
  type ToolOperationParts,
  type ToolOperationRef,
} from '@omne-harness/tool-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { ModelReceptionTargets } from '../receiving-types.ts'
import { createJournalReceiving, type JournalReceivingControls } from './journal-receiving.ts'
import { createJournalOrigins, type JournalOriginControls } from './journal-origins.ts'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  attachmentIdOf,
  batchIdOf,
  conflict,
  copy,
  frozenSet,
  invalid,
  journalEvidence,
  revisionOf,
  sameEvidence,
  sameValue,
  semanticKey,
  sequenceOf,
  JOURNAL_OWNER,
} from './journal-values.ts'
import { canonical } from '../canonical.ts'

export type JointCommitKind = Exclude<CallerCommit['kind'], 'none'>

export type JournalWrite =
  | 'attach'
  | 'detach'
  | 'submit'
  | 'control'
  | 'acknowledge'
  | 'recordResult'
  | 'recordControl'
  | 'received'
  | 'record'

export type JournalRead = 'inputs' | 'query' | 'read'

export type WriteFault =
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'commit-unknown'; outcome: 'applied' | 'dropped' | 'pending' }>

export type ParticipantResponse =
  | 'participate'
  | 'fail'
  | 'fail-unknown'
  | 'conflict'
  | 'unsupported'

type CoordinatedOperation = 'attach' | 'submit'

type Qualification<P, X> = (input: Access<P> & X) => boolean

export type MemoryAgentJournalOptions<P> = Readonly<{
  coordination: JournalCapabilities['coordination']
  retainedToolInvocationFaults?: boolean
  participants?: Iterable<JointCommitKind>
  coordinator?: Readonly<{
    grant?: Qualification<P, Readonly<{ execution: AgentExecutionId; grant: DurableEvidence }>>
    source?: Qualification<P, Readonly<{ execution: AgentExecutionId; source: DurableEvidence }>>
  }>
  custodian?: Qualification<P, Readonly<{ execution: AgentExecutionId }>>
  readLimit?: number
  eventSchema?: Adoption
  reader?: Qualification<P, Readonly<{ execution: AgentExecutionId }>>
}>

/** An execution as Session opened it: its invoke inputs, its runtime, the calls it waits on. */
export type MemorySeed<P> = Access<P> &
  Readonly<{
    execution: AgentExecutionId
    originals: readonly [OriginalInputAcceptance, ...OriginalInputAcceptance[]]
    runtime: InvokeRuntimeContext
    calls?: readonly PendingCall[]
    compaction?: CompactionState | null
  }>

export type MemoryExecutionView = Readonly<{
  execution: AgentExecutionId
  revision: ExecutionRevision
  state: ExecutionState
  executionAttachment: Authority | null
  inputWatermark: DurableEvidence
  unresolved: readonly AgentOperationId[]
  controls: readonly ControlRecord[]
  results: readonly ResultResponsibility[]
  effects: readonly EffectIntent[]
  output: Readonly<{ emittedThrough: string | null; acknowledgedThrough: string | null }>
}>

export type MemoryAgentJournal<P> = Readonly<{
  port: AgentJournal<P>
  provider: AgentReceivedProvider<P, ContentBlock>
  targets: ModelReceptionTargets<P>
  receiving: JournalReceivingControls<P>
  durability: 'none'
  seed(input: MemorySeed<P>): Readonly<{ receipt: CommandReceipt; authority: Authority }>
  /** Later calls Session recorded as issued under the current attachment. */
  issue(execution: AgentExecutionId, calls: readonly PendingCall[], tenant?: TenantId): boolean
  end(
    execution: AgentExecutionId,
    conclusion: AgentConclusion,
    tenant?: TenantId,
  ): DurableEvidence | undefined
  view(execution: AgentExecutionId, tenant?: TenantId): MemoryExecutionView | undefined
  setRetainedToolInvocationFault(
    input: Readonly<{
      tenant: TenantId
      execution: AgentExecutionId
      control: AgentOperationId
      fault: Readonly<{ kind: 'malformed' }> | null
    }>,
  ):
    | Readonly<{ kind: 'applied' }>
    | Readonly<{ kind: 'cleared' }>
    | Readonly<{
        kind: 'rejected'
        reason: 'disabled' | 'invalid-input' | 'target-unavailable' | 'not-tool-control'
      }>
  failNext(method: JournalWrite, fault: WriteFault): void
  failNextRead(method: JournalRead): void
  origins: JournalOriginControls
  respond(kind: CoordinatedOperation, response: ParticipantResponse): void
  settle(
    execution: AgentExecutionId,
    operation: AgentOperationId,
    outcome: 'applied' | 'dropped',
    tenant?: TenantId,
  ): boolean
  applyRetention(execution: AgentExecutionId, tenant?: TenantId): number
}>

type Attachment = {
  authority: Authority
  status: 'active' | 'detached' | 'superseded'
  handoff: DurableEvidence | null
  handoffRevision: number
}

type HandoffRecord = Pick<ExecutionHandoff, 'handoff' | 'request' | 'resolution' | 'history'>

export type MemoryExecution = {
  id: AgentExecutionId
  tenant: TenantId
  revision: number
  state: ExecutionState
  definition: Adoption
  compaction: CompactionState | null
  attachments: Attachment[]
  inputs: AcceptedInput[]
  inputRevisions: Map<InputId, number>
  watermarks: Map<string, number>
  events: AgentEvent[]
  retainedFrom: number
  acknowledged: number
  acknowledgedAt: number
  controls: ControlRecord[]
  results: ResultResponsibility[]
  resultRevisions: Map<string, number>
  effects: EffectIntent[]
  stageReceipts: Map<string, CommandReceipt>
  entries: AgentJournalEntry[]
  handoffs: HandoffRecord[]
  serial: number
  waiters: Set<() => void>
}

type Execution = MemoryExecution

type Committed = Readonly<{
  kind: 'committed'
  key: string
  value: unknown
  receipt: CommandReceipt
}>
type Excluded = Readonly<{ kind: 'excluded'; key: string; evidence: DurableEvidence }>
type Rejected = Readonly<{
  kind: 'rejected'
  key: string
  failure: Extract<Failure, { kind: 'conflict' }>
  audit: DurableEvidence
  revision: ExecutionRevision
}>
type Pending = Readonly<{
  kind: 'pending'
  key: string
  tenant: TenantId
  execution: AgentExecutionId
  operation: AgentOperationId
  run: () => void
  drop?: () => void
}>
export type OperationRecord = Committed | Rejected | Excluded | Pending

export type Attempt<R> =
  | Readonly<{ kind: 'answer'; value: Outcome<R, Failure> }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'write'; value: R; receipt: CommandReceipt; apply: () => void }>
  | Readonly<{ kind: 'recognize'; value: R; receipt: CommandReceipt }>
  | Readonly<{
      kind: 'reject'
      failure: Extract<Failure, { kind: 'conflict' }>
      audit: DurableEvidence
      revision: number
      apply: () => void
    }>

const CALL_STAGES: ReadonlySet<ControlStage> = new Set([
  'intent-established',
  'producer-confirmed',
  'physically-stopped',
  'duty-released',
])
const STAGES: Readonly<Record<ExecutionControl['kind'], ReadonlySet<ControlStage>>> = {
  'interrupt-model': CALL_STAGES,
  'interrupt-tool': CALL_STAGES,
  'background-tool': CALL_STAGES,
  'release-tool': CALL_STAGES,
  'withdraw-tool': CALL_STAGES,
  cancel: new Set([
    'intent-established',
    'qualification-revoked',
    'producer-confirmed',
    'physically-stopped',
    'duty-released',
  ]),
  suspend: new Set(['intent-established', 'qualification-revoked', 'duty-released']),
}

const answer = <R>(value: Outcome<R, Failure>): Attempt<R> => ({ kind: 'answer', value })
const denied = (action: string): Failure => ({ kind: 'denied', action })

function sameResult(left: ResultResponsibility['result'], right: ResultResponsibility['result']) {
  return canonical(left.producer) === canonical(right.producer) && left.version === right.version
}

type ToolControlRecord = Extract<ControlRecord, { toolInvocation: ToolInvocationRef }>
type ModelControlRecord = Extract<ControlRecord, { command: { kind: 'interrupt-model' } }>
type ControlTarget =
  | Pick<ToolControlRecord, 'command' | 'toolInvocation' | 'toolOperation'>
  | Pick<ModelControlRecord, 'command' | 'modelInvocation'>
  | Pick<Exclude<ControlRecord, ToolControlRecord | ModelControlRecord>, 'command'>

function controlTarget(
  command: ExecutionControl,
  calls: readonly PendingCall[],
  tenant: TenantId,
): Outcome<ControlTarget, Failure> {
  if (command.kind === 'cancel' || command.kind === 'suspend') return succeed({ command })
  if (command.kind === 'interrupt-model') {
    const target = calls.find(pending => {
      if (pending.kind !== 'model') return false
      const parts = resolveModelInvocationRef(pending.reference, tenant)
      return 'ok' in parts && parts.ok.call === command.call
    })
    return target?.kind === 'model'
      ? succeed({ command, modelInvocation: target.reference })
      : fail(invalid('command.call', 'not a call of this execution'))
  }
  let matched: Extract<PendingCall, { association: 'associated' }> | undefined
  let admission: ToolOperationParts['admission'] | undefined
  let ambiguous = false
  for (const pending of calls) {
    if (pending.kind !== 'tool' || pending.association !== 'associated') continue
    const parts = resolveToolInvocationRef(pending.reference, tenant)
    if ('failure' in parts)
      return fail(invalid('command.call', 'invalid-tool-invocation-reference'))
    if (parts.ok.call !== command.call) continue
    if (matched !== undefined && admission !== parts.ok.admission) ambiguous = true
    matched = pending
    admission = parts.ok.admission
  }
  if (ambiguous) return fail(invalid('command.call', 'ambiguous-associated-tool-call'))
  if (matched === undefined) return fail(invalid('command.call', 'no-associated-tool-call'))
  return succeed({ command, toolInvocation: matched.reference, toolOperation: null })
}

function isToolControl(record: ControlRecord): record is ToolControlRecord {
  return record.command.kind.endsWith('-tool')
}

// Only for explicitly enabled storage-corruption fixtures, never for minting a valid brand.
const MALFORMED_RETAINED_TOOL_INVOCATION =
  'memory-journal:malformed-retained-tool-invocation' as ToolInvocationRef

function exactDataFields(value: unknown, fields: readonly string[]): boolean {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  const keys = Reflect.ownKeys(value)
  return (
    keys.length === fields.length &&
    fields.every(field => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return descriptor !== undefined && 'value' in descriptor
    })
  )
}

type RetainedFaultInput = Parameters<
  MemoryAgentJournal<unknown>['setRetainedToolInvocationFault']
>[0]

function operationText(tenant: string, execution: AgentExecutionId, operation: AgentOperationId) {
  return JSON.stringify([tenant, execution, operation])
}

function retainedFaultKey(input: RetainedFaultInput): string | undefined {
  if (!exactDataFields(input, ['tenant', 'execution', 'control', 'fault'])) return undefined
  const tenant = tenantCodec.encode(input.tenant)
  if (
    !tenant.ok ||
    'failure' in decodeAgentExecutionId(input.execution) ||
    'failure' in decodeAgentOperationId(input.control)
  )
    return undefined
  const key = operationText(tenant.value, input.execution, input.control)
  const fault = input.fault
  if (fault === null) return key
  return exactDataFields(fault, ['kind']) && fault.kind === 'malformed' ? key : undefined
}

type LocalAttachment = Readonly<{
  kind: 'local'
  reference: ToolOperationRef
  parts: ToolOperationParts
}>
type SuppliedAttachment =
  | LocalAttachment
  | Readonly<{ kind: 'malformed'; reference: ToolOperationRef }>

function suppliedAttachment(
  request: Readonly<{ tenant: TenantId; toolOperation?: ToolOperationRef }>,
): SuppliedAttachment | undefined {
  const reference = request.toolOperation
  if (reference === undefined) return undefined
  const resolved = resolveToolOperationRef(reference, request.tenant)
  return 'ok' in resolved
    ? { kind: 'local', reference, parts: resolved.ok }
    : { kind: 'malformed', reference }
}

type Attached =
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'attached'; record: ToolControlRecord }>

const damaged = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: 'agentJournal',
  diagnostic,
})

function retainedOperation(
  record: ToolControlRecord,
  invocation: ToolInvocationParts,
  tenant: TenantId,
): Outcome<ToolOperationParts | null, Failure> {
  if (record.toolOperation === null) return succeed(null)
  const diagnostic = 'invalid-retained-tool-operation'
  const retained = resolveToolOperationRef(record.toolOperation, tenant)
  if ('failure' in retained) return fail(damaged(diagnostic))
  return retained.ok.call === invocation.call && retained.ok.admission === invocation.admission
    ? succeed(retained.ok)
    : fail(damaged(diagnostic))
}

function attachToolOperation(
  record: ControlRecord,
  tenant: TenantId,
  recording: AgentOperationId,
  attachment: LocalAttachment | undefined,
): Outcome<Attached, Failure> {
  if (!isToolControl(record)) {
    return attachment === undefined
      ? succeed({ kind: 'unchanged' })
      : fail(invalid('toolOperation', 'not-applicable-to-control'))
  }
  const invocation = resolveToolInvocationRef(record.toolInvocation, tenant)
  if ('failure' in invocation) return fail(damaged('invalid-retained-tool-invocation'))
  const retained = retainedOperation(record, invocation.ok, tenant)
  if ('failure' in retained) return retained
  if (attachment === undefined) return succeed({ kind: 'unchanged' })
  const supplied = attachment.parts
  if (supplied.call !== invocation.ok.call || supplied.admission !== invocation.ok.admission) {
    return fail(conflict(recording))
  }
  if (retained.ok === null) {
    return succeed({
      kind: 'attached',
      record: { ...record, toolOperation: attachment.reference },
    })
  }
  return retained.ok.operation === supplied.operation
    ? succeed({ kind: 'unchanged' })
    : fail(conflict(recording))
}

function attachedRecord(
  record: ControlRecord,
  attached: Attached,
): Readonly<{ updated: ControlRecord; referenceAdded: boolean }> {
  switch (attached.kind) {
    case 'unchanged':
      return { updated: record, referenceAdded: false }
    case 'attached':
      return { updated: attached.record, referenceAdded: true }
  }
}

function handoffRecord(
  execution: Execution,
  reference: HandoffReference,
): HandoffRecord | undefined {
  return execution.handoffs.find(record => sameValue(record.handoff, reference))
}

function acceptanceFailure(
  input: ExecutionMutation<unknown>,
  original: OriginalInputAcceptance,
): Failure | undefined {
  const { entry, handoff, outcome } = original
  if (entry.kind !== 'submit') return invalid('original.entry', 'not the entry of a submit')
  if (entry.operation !== input.operation)
    return invalid('original.entry', 'not the entry of this operation')
  if (entry.execution !== input.execution)
    return invalid('original.entry', 'not an entry of this execution')
  if (
    handoff.execution !== input.execution ||
    handoff.entry !== entry.operation ||
    handoff.input !== entry.value.id
  )
    return invalid('original.handoff', 'not the handoff of this entry')
  if (outcome.request.kind !== 'input' || !sameValue(outcome.request.reference, handoff))
    return invalid('original.outcome', 'not the outcome of this handoff')
  if (!sameValue(outcome.request.entry, entry))
    return invalid('original.outcome', 'the outcome names another entry')
  if (outcome.decision.kind !== 'prepared')
    return invalid('original.outcome', 'the handoff is not prepared')
  if (outcome.origin !== null && outcome.origin.kind !== entry.kind)
    return invalid('original.outcome', 'the origin is not a submit')
  return undefined
}

function acceptedHandoff(
  acceptance: OriginalInputAcceptance,
  operation: AgentOperationId,
  revision: number,
): HandoffRecord {
  return {
    handoff: copy(acceptance.handoff),
    request: copy(acceptance.outcome.request),
    resolution: { kind: 'recorded', outcome: copy(acceptance.outcome) },
    history: { kind: 'committed', operation, revision: revisionOf(revision) },
  }
}

function receiptOf(
  execution: Execution,
  operation: AgentOperationId,
  revision: number,
  evidence: DurableEvidence,
  state: CommandReceipt['state'],
): CommandReceipt {
  return {
    operation,
    execution: execution.id,
    revision: revisionOf(revision),
    evidence,
    state,
  }
}

function latestAttachment(execution: Execution): Attachment | undefined {
  return execution.attachments.at(-1)
}

function activeAttachment(execution: Execution): Attachment | undefined {
  const latest = latestAttachment(execution)
  return latest?.status === 'active' ? latest : undefined
}

function holds(execution: Execution, authority: Authority): boolean {
  const active = activeAttachment(execution)
  return (
    active !== undefined &&
    active.authority.executionAttachment === authority.executionAttachment &&
    active.authority.generation === authority.generation &&
    active.authority.instance === authority.instance
  )
}

export function createMemoryAgentJournal<P>(
  options: MemoryAgentJournalOptions<P>,
): MemoryAgentJournal<P> {
  const coordination = options.coordination
  const retainedToolInvocationFaults = options.retainedToolInvocationFaults === true
  const retainedToolInvocationBaselines = new Map<string, ToolInvocationRef>()
  const participants = frozenSet(options.participants ?? [])
  const readLimit = options.readLimit ?? 100
  const eventSchema: Adoption = options.eventSchema ?? {
    owner: JOURNAL_OWNER,
    name: 'agent-event',
    revision: '1',
    digest: 'memory:agent-event',
  }
  const executions = new Map<string, Execution>()
  const executionKey = (tenant: TenantId, id: AgentExecutionId) => {
    const encoded = tenantCodec.encode(tenant)
    return JSON.stringify([encoded.ok ? encoded.value : null, id])
  }
  const operations = new Map<string, OperationRecord>()
  const writeFaults = new Map<JournalWrite, WriteFault[]>()
  const readFaults = new Map<JournalRead, number>()
  const { controls: origins, originOf, reachOf } = createJournalOrigins()
  const responses = new Map<CoordinatedOperation, ParticipantResponse[]>()
  const coordinator = options.coordinator ?? {}

  const operationKey = (
    tenant: TenantId,
    execution: AgentExecutionId,
    operation: AgentOperationId,
  ): string | undefined => {
    const text = tenantCodec.encode(tenant)
    return text.ok ? operationText(text.value, execution, operation) : undefined
  }

  function owned(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    action: string,
  ): Outcome<Execution, Failure> {
    const execution = executions.get(executionKey(input.tenant, input.execution))
    if (execution === undefined || !tenantEquals(execution.tenant, input.tenant)) {
      return fail(denied(action))
    }
    return succeed(execution)
  }

  function recognized<R>(
    input: ExecutionMutation<P>,
    key: string,
  ): Outcome<R, Failure> | undefined {
    const at = operationKey(input.tenant, input.execution, input.operation)
    const record = at === undefined ? undefined : operations.get(at)
    if (record?.kind === 'rejected') {
      return fail(record.key === key ? copy(record.failure) : conflict(input.operation))
    }
    if (record?.kind !== 'committed') return undefined
    return record.key === key ? succeed(copy(record.value) as R) : fail(conflict(input.operation))
  }

  function recognition(
    execution: Execution,
    operation: AgentOperationId,
    revision: number,
    state: CommandReceipt['state'],
  ): CommandReceipt {
    return receiptOf(
      execution,
      operation,
      revision,
      nextEvidence(execution, 'recognized', revision),
      state,
    )
  }

  function recognize<R>(value: R, receipt: CommandReceipt): Attempt<R> {
    return { kind: 'recognize', value, receipt }
  }

  function nextEvidence(execution: Execution, what: string, revision: number): DurableEvidence {
    execution.serial += 1
    return journalEvidence(`${execution.id}/${what}/${execution.serial}`, revision)
  }

  function appendEvents(
    execution: Execution,
    bodies: readonly AgentEventBody[],
    cause: DurableEvidence,
  ): void {
    const attachment = latestAttachment(execution)
    if (attachment === undefined) {
      throw new TypeError('the memory Journal has an execution without an attachment')
    }
    if (execution.events.at(-1)?.body.kind === 'ended') return
    for (const body of bodies) {
      execution.events.push({
        execution: execution.id,
        sequence: String(execution.events.length + 1),
        executionAttachment: attachment.authority.executionAttachment,
        schema: eventSchema,
        cause,
        body: copy(body),
      })
    }
    if (bodies.length > 0) {
      const waiters = [...execution.waiters]
      execution.waiters.clear()
      for (const wake of waiters) wake()
    }
  }

  async function write<R>(
    method: JournalWrite,
    input: ExecutionMutation<P>,
    key: string,
    prepare: () => Attempt<R>,
    beforeRecognition?: () => Failure | undefined,
    onDropped?: () => void,
  ): Promise<Outcome<R, Failure>> {
    const entered = enter(method, input)
    if ('failure' in entered) return entered
    return run(method, entered.ok.fault, input, key, prepare, beforeRecognition, onDropped)
  }

  function enter(
    method: JournalWrite,
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
  ): Outcome<Readonly<{ fault: WriteFault | undefined }>, Failure> {
    const fault = writeFaults.get(method)?.shift()
    const target = executions.get(executionKey(input.tenant, input.execution))
    const foreign = target === undefined || !tenantEquals(target.tenant, input.tenant)
    return foreign ? fail(denied(method)) : succeed({ fault })
  }

  function run<R>(
    method: JournalWrite,
    fault: WriteFault | undefined,
    input: ExecutionMutation<P>,
    key: string,
    prepare: () => Attempt<R>,
    beforeRecognition?: () => Failure | undefined,
    onDropped?: () => void,
  ): Outcome<R, Failure> {
    const at = operationKey(input.tenant, input.execution, input.operation)
    if (at === undefined) return fail(denied(method))
    const commitUnknown = fail<Failure>({ kind: 'commit-unknown', operation: input.operation })
    const scriptedUnavailable = fail<Failure>({
      kind: 'unavailable',
      owner: JOURNAL_OWNER,
      diagnostic: `${method} is scripted unavailable`,
    })
    const check = (): Failure | undefined => {
      if (beforeRecognition === undefined) return undefined
      const found = owned(input, method)
      if ('failure' in found) return found.failure
      return beforeRecognition()
    }
    const pending = operations.get(at)
    if (pending?.kind === 'pending') {
      if (fault !== undefined)
        return fault.kind === 'unavailable' ? scriptedUnavailable : commitUnknown
      const rejected = check()
      if (rejected !== undefined) return fail(rejected)
      return pending.key === key ? commitUnknown : fail(conflict(input.operation))
    }
    const exclude = (reason: string) => {
      const fixed = operations.get(at)?.kind
      if (fixed === 'committed' || fixed === 'rejected') return
      operations.set(at, {
        kind: 'excluded',
        key,
        evidence: journalEvidence(`${input.execution}/excluded/${input.operation}/${reason}`, 0),
      })
    }
    type Run =
      | Readonly<{ kind: 'wrote'; value: R }>
      | Readonly<{ kind: 'answered'; value: Outcome<R, Failure> }>
      | Readonly<{ kind: 'unknown' }>
    const attempt = (): Run => {
      const rejected = check()
      if (rejected !== undefined) return { kind: 'answered', value: fail(rejected) }
      const prepared = prepare()
      if (prepared.kind === 'answer') return { kind: 'answered', value: prepared.value }
      if (prepared.kind === 'unknown') return prepared
      if (prepared.kind === 'reject') {
        prepared.apply()
        operations.set(at, {
          kind: 'rejected',
          key,
          failure: prepared.failure,
          audit: prepared.audit,
          revision: revisionOf(prepared.revision),
        })
        return { kind: 'answered', value: fail(prepared.failure) }
      }
      if (prepared.kind === 'write') prepared.apply()
      operations.set(at, {
        kind: 'committed',
        key,
        value: copy(prepared.value),
        receipt: prepared.receipt,
      })
      return { kind: 'wrote', value: prepared.value }
    }
    const decide = (run: Run) => {
      if (run.kind === 'answered') exclude('no-write')
      if (run.kind === 'unknown') hold()
    }
    const hold = () => {
      const fixed = operations.get(at)?.kind
      if (fixed === 'committed' || fixed === 'rejected') return
      operations.set(at, {
        kind: 'pending',
        key,
        tenant: input.tenant,
        execution: input.execution,
        operation: input.operation,
        run: () => {
          operations.delete(at)
          decide(attempt())
        },
        ...(onDropped === undefined ? {} : { drop: onDropped }),
      })
    }
    if (fault === undefined) {
      const run = attempt()
      if (run.kind === 'wrote') return succeed(run.value)
      if (run.kind === 'answered') return run.value
      hold()
      return commitUnknown
    }
    if (fault.kind === 'unavailable') return scriptedUnavailable
    switch (fault.outcome) {
      case 'applied':
        decide(attempt())
        return commitUnknown
      case 'dropped':
        onDropped?.()
        exclude('dropped')
        return commitUnknown
      case 'pending':
        hold()
        return commitUnknown
      default: {
        const _exhaustive: never = fault.outcome
        return _exhaustive
      }
    }
  }

  function readFault(method: JournalRead): Outcome<never, Failure> | undefined {
    const count = readFaults.get(method) ?? 0
    if (count === 0) return undefined
    readFaults.set(method, count - 1)
    return fail({
      kind: 'unavailable',
      owner: JOURNAL_OWNER,
      diagnostic: `${method} is scripted unavailable`,
    })
  }

  function pendingOf(record: OperationRecord, execution: Execution): record is Pending {
    return (
      record.kind === 'pending' &&
      record.execution === execution.id &&
      tenantEquals(record.tenant, execution.tenant)
    )
  }

  function fence(execution: Execution): void {
    for (const [key, record] of operations) {
      if (!pendingOf(record, execution) || record.key.startsWith('received:')) continue
      operations.set(key, {
        kind: 'excluded',
        key: record.key,
        evidence: journalEvidence(`${execution.id}/excluded/${record.operation}/fenced`, 0),
      })
    }
  }

  function standaloneRefusal(...given: readonly (DurableEvidence | null)[]): Failure | undefined {
    return coordination === 'standalone' && given.some(value => value !== null)
      ? { kind: 'unsupported' }
      : undefined
  }

  function grantHolds(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; grant: DurableEvidence | null }>,
  ): boolean {
    if (coordination === 'standalone') return input.grant === null
    if (input.grant === null || coordinator.grant === undefined) return false
    return coordinator.grant({
      principal: input.principal,
      tenant: input.tenant,
      execution: input.execution,
      grant: input.grant,
    })
  }

  function sourceHolds(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; source: DurableEvidence | null }>,
  ): boolean {
    if (coordination === 'standalone') return input.source === null
    if (input.source === null || coordinator.source === undefined) return false
    return coordinator.source({
      principal: input.principal,
      tenant: input.tenant,
      execution: input.execution,
      source: input.source,
    })
  }

  function coordinated<R>(kind: CoordinatedOperation, refused: () => Attempt<R>) {
    if (coordination !== 'coordinated') return undefined
    const response = responses.get(kind)?.shift() ?? 'participate'
    switch (response) {
      case 'participate':
        return undefined
      case 'fail':
        return answer<R>(
          fail({
            kind: 'unavailable',
            owner: JOURNAL_OWNER,
            diagnostic: `${kind} participant failed`,
          }),
        )
      case 'fail-unknown':
        return { kind: 'unknown' } as const
      case 'conflict':
        return refused()
      case 'unsupported':
        return answer<R>(fail({ kind: 'unsupported' }))
      default: {
        const _exhaustive: never = response
        return _exhaustive
      }
    }
  }

  function watermarkOf(execution: Execution): DurableEvidence {
    const to = execution.inputs.length
    const evidence = journalEvidence(`${execution.id}/inputs/0-${to}`, to)
    execution.watermarks.set(evidence.record, to)
    return evidence
  }

  function unreadable(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    action: string,
  ): Failure | undefined {
    return options.reader === undefined || options.reader(input) ? undefined : denied(action)
  }

  function viewOf(execution: Execution): MemoryExecutionView {
    const unresolved: AgentOperationId[] = []
    for (const record of operations.values()) {
      if (pendingOf(record, execution)) unresolved.push(record.operation)
    }
    const emitted = execution.events.length
    return copy({
      execution: execution.id,
      revision: revisionOf(execution.revision),
      state: execution.state,
      executionAttachment: activeAttachment(execution)?.authority ?? null,
      inputWatermark: watermarkOf(execution),
      unresolved,
      controls: execution.controls,
      results: execution.results,
      effects: execution.effects,
      output: {
        emittedThrough: emitted === 0 ? null : String(emitted),
        acknowledgedThrough: execution.acknowledged === 0 ? null : String(execution.acknowledged),
      },
    })
  }

  function readPage(
    execution: Execution,
    after: string | null,
    limit: number,
  ): Outcome<EventPage, Failure> {
    const position = sequenceOf(after)
    if (position === undefined || position > execution.events.length) {
      return fail(invalid('after', 'not a sequence of this execution'))
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > readLimit) {
      return fail(invalid('limit', `not a positive integer up to ${readLimit}`))
    }
    if (position + 1 < execution.retainedFrom) {
      return succeed({
        kind: 'gap',
        retainedFrom: String(execution.retainedFrom),
        recovery: journalEvidence(`${execution.id}/recovery`, execution.revision),
      })
    }
    const events = execution.events.slice(position, position + limit)
    const next = position + events.length
    return succeed({
      kind: 'page',
      events: copy(events),
      next: String(next),
      caughtUp: next === execution.events.length,
    })
  }

  const port: AgentJournal<P> = {
    capabilities: Object.freeze({ coordination, participants }),

    attach(input) {
      const key = semanticKey('attach', input)
      const prepare = (): Attempt<{ receipt: CommandReceipt; authority: Authority }> => {
        const found = owned(input, 'attach')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<{ receipt: CommandReceipt; authority: Authority }>(input, key)
        if (original !== undefined) return answer(original)
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        if (!grantHolds(input)) return answer(fail(denied('attach')))
        const refused = coordinated<{ receipt: CommandReceipt; authority: Authority }>(
          'attach',
          () => answer(fail(denied('attach'))),
        )
        if (refused !== undefined) return refused
        const old = activeAttachment(execution)
        if (old !== undefined && input.takeover === null) {
          return answer(fail({ kind: 'changed' }))
        }
        if (old === undefined && execution.state.kind !== 'suspended') {
          return answer(fail({ kind: 'changed' }))
        }
        const revision = execution.revision + 1
        const ordinal = execution.attachments.length + 1
        const evidence = nextEvidence(execution, 'attach', revision)
        const authority: Authority = {
          execution: execution.id,
          executionAttachment: attachmentIdOf(execution.id, ordinal),
          instance: input.instance,
          generation: String(ordinal),
          source: evidence,
        }
        const receipt = receiptOf(execution, input.operation, revision, evidence, 'applied')
        return {
          kind: 'write',
          value: { receipt, authority },
          receipt,
          apply: () => {
            fence(execution)
            if (old !== undefined) old.status = 'superseded'
            execution.attachments.push({
              authority,
              status: 'active',
              handoff: null,
              handoffRevision: 0,
            })
            execution.state = { kind: 'reconciling' }
            execution.revision = revision
          },
        }
      }
      return write('attach', input, key, prepare, () => standaloneRefusal(input.grant))
    },

    detach(input) {
      const key = semanticKey('detach', input)
      return write('detach', input, key, () => {
        const found = owned(input, 'detach')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<DurableEvidence>(input, key)
        if (original !== undefined) return answer(original)
        const target = execution.attachments.find(
          attachment =>
            attachment.authority.executionAttachment === input.authority.executionAttachment,
        )
        if (target === undefined) return answer(fail(denied('detach')))
        if (target.status === 'superseded') return answer(fail({ kind: 'stale-advance' }))
        if (target.handoff !== null) {
          return recognize(
            copy(target.handoff),
            recognition(execution, input.operation, target.handoffRevision, 'applied'),
          )
        }
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        if (!holds(execution, input.authority)) return answer(fail({ kind: 'stale-advance' }))
        const revision = execution.revision + 1
        const handoff = nextEvidence(execution, 'handoff', revision)
        const receipt = receiptOf(execution, input.operation, revision, handoff, 'applied')
        return {
          kind: 'write',
          value: handoff,
          receipt,
          apply: () => {
            target.status = 'detached'
            target.handoff = handoff
            target.handoffRevision = revision
            execution.state = { kind: 'suspended', handoff }
            execution.revision = revision
          },
        }
      })
    },

    submit(input) {
      const key = semanticKey('submit', input)
      const prepare = (): Attempt<CommandReceipt> => {
        const found = owned(input, 'submit')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        const lineage = input.lineage
        if (lineage.kind === 'new-input') {
          const malformed = acceptanceFailure(input, lineage.original)
          if (malformed !== undefined) return answer(fail(malformed))
          const entry = lineage.original.entry
          if (entry.kind !== 'submit' || !sameValue(entry.value, input.value))
            return answer(fail(invalid('lineage', 'the entry does not carry this value')))
        } else if (lineage.original.entry.operation === input.operation) {
          return answer(fail(invalid('lineage', 'a recognizing operation is not the original one')))
        }
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        const known = execution.inputs.find(accepted => accepted.id === input.value.id)
        if (lineage.kind === 'recognize-input') {
          const entry = lineage.original.entry
          const acceptedBy = operationKey(input.tenant, input.execution, entry.operation)
          const record = acceptedBy === undefined ? undefined : operations.get(acceptedBy)
          const acceptedValue = entry.kind === 'invoke' ? entry.initial : entry.value
          if (record?.kind !== 'committed' || known === undefined || known.id !== acceptedValue.id)
            return answer(
              fail({
                kind: 'unavailable',
                owner: JOURNAL_OWNER,
                diagnostic: 'the original acceptance of the recognized input is not on record',
              }),
            )
          if (semanticKey('input', known) !== semanticKey('input', input.value))
            return answer(fail(conflict(input.operation)))
          const stored = handoffRecord(execution, lineage.original.handoff)
          if (
            stored === undefined ||
            !sameValue(stored.request, lineage.original.outcome.request) ||
            stored.resolution?.kind !== 'recorded' ||
            !sameValue(stored.resolution.outcome.origin, lineage.original.outcome.origin)
          )
            return answer(fail(invalid('lineage', 'the original lineage is not the one on record')))
          const at = execution.inputRevisions.get(known.id)
          if (at === undefined)
            throw new Error('memory Journal defect: an accepted input has no revision')
          const receipt = recognition(execution, input.operation, at, 'accepted')
          return recognize(receipt, receipt)
        }
        if (known !== undefined) return answer(fail(conflict(input.operation)))
        if (!sourceHolds({ ...input, source: input.value.source }))
          return answer(fail(denied('submit')))
        const refused = coordinated<CommandReceipt>('submit', () => answer(fail(denied('submit'))))
        if (refused !== undefined) return refused
        const revision = execution.revision + 1
        const evidence = nextEvidence(execution, 'submit', revision)
        const receipt = receiptOf(execution, input.operation, revision, evidence, 'accepted')
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            execution.inputs.push(copy(input.value))
            execution.inputRevisions.set(input.value.id, revision)
            execution.handoffs.push(acceptedHandoff(lineage.original, input.operation, revision))
            execution.revision = revision
          },
        }
      }
      return write('submit', input, key, prepare, () => standaloneRefusal(input.value.source))
    },

    control(request) {
      const input = {
        principal: request.principal,
        tenant: request.tenant,
        execution: request.execution,
        operation: request.operation,
        command: copy(request.command),
      }
      const key = semanticKey('control', input)
      return write('control', input, key, () => {
        const found = owned(input, 'control')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        if (execution.state.kind === 'ended') return answer(fail({ kind: 'terminal' }))
        const calls = execution.effects.map(effect => effect.pending)
        const target = controlTarget(input.command, calls, execution.tenant)
        if ('failure' in target) return answer(target)
        const revision = execution.revision + 1
        const evidence = nextEvidence(execution, 'control', revision)
        const receipt = receiptOf(execution, input.operation, revision, evidence, 'accepted')
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            execution.controls.push({
              operation: input.operation,
              ...copy(target.ok),
              stages: { accepted: { state: 'reached', source: evidence } },
            })
            execution.revision = revision
            appendEvents(
              execution,
              [
                {
                  kind: 'control',
                  operation: input.operation,
                  stage: 'accepted',
                  state: 'reached',
                  source: evidence,
                },
              ],
              evidence,
            )
          },
        }
      })
    },

    acknowledge(input) {
      const key = semanticKey('acknowledge', input)
      return write('acknowledge', input, key, () => {
        const found = owned(input, 'acknowledge')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        const through = sequenceOf(input.through)
        if (through === undefined || through < 1 || through > execution.events.length) {
          return answer(fail(invalid('through', 'beyond the emitted events')))
        }
        if (through <= execution.acknowledged) {
          const receipt = recognition(
            execution,
            input.operation,
            execution.acknowledgedAt,
            'applied',
          )
          return recognize(receipt, receipt)
        }
        const revision = execution.revision + 1
        const evidence = nextEvidence(execution, 'acknowledge', revision)
        const receipt = receiptOf(execution, input.operation, revision, evidence, 'applied')
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            execution.acknowledged = through
            execution.acknowledgedAt = revision
            execution.revision = revision
          },
        }
      })
    },

    recordResult(input) {
      const key = semanticKey('recordResult', input)
      const prepare = (): Attempt<CommandReceipt> => {
        const found = owned(input, 'recordResult')
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        const rejected = answer<CommandReceipt>(fail(conflict(input.operation)))
        const transfer = input.transfer
        if (
          transfer.kind !== 'none' &&
          (!sameResult(transfer.result, input.result) || transfer.consumption !== input.consumption)
        ) {
          return rejected
        }
        const known = execution.results.find(
          item => sameResult(item.result, input.result) && item.consumption === input.consumption,
        )
        if (
          known !== undefined &&
          semanticKey('result', known.result) !== semanticKey('result', input.result)
        ) {
          return rejected
        }
        let custody = known?.custody ?? null
        let completion = known?.completion ?? null
        if (transfer.kind === 'custody') {
          if (custody !== null && !sameEvidence(custody, transfer.retained)) return rejected
          custody = transfer.retained
        }
        if (transfer.kind === 'processed') {
          if (completion !== null && !sameEvidence(completion, transfer.completion)) return rejected
          completion = transfer.completion
        }
        const previous = known?.release ?? { kind: 'pending' as const }
        if (previous.kind === 'confirmed') {
          if (
            input.release.kind !== 'confirmed' ||
            !sameEvidence(previous.receipt, input.release.receipt)
          ) {
            return rejected
          }
        }
        if (input.release.kind === 'confirmed' && custody === null && completion === null) {
          return rejected
        }
        const responsibility: ResultResponsibility = {
          result: copy(input.result),
          consumption: input.consumption,
          custody,
          completion,
          release: copy(input.release),
        }
        const resultKey = semanticKey('responsibility', [
          input.result.producer,
          input.result.version,
          input.consumption,
        ])
        if (
          known !== undefined &&
          semanticKey('responsibility', known) === semanticKey('responsibility', responsibility)
        ) {
          const at = execution.resultRevisions.get(resultKey)
          if (at === undefined)
            throw new Error('memory Journal defect: a known responsibility has no revision')
          const receipt = recognition(execution, input.operation, at, 'applied')
          return recognize(receipt, receipt)
        }
        const revision = execution.revision + 1
        const evidence = nextEvidence(execution, 'result', revision)
        const receipt = receiptOf(execution, input.operation, revision, evidence, 'applied')
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            const index = execution.results.indexOf(known ?? responsibility)
            if (index === -1) execution.results.push(responsibility)
            else execution.results[index] = responsibility
            execution.resultRevisions.set(resultKey, revision)
            execution.revision = revision
          },
        }
      }
      const beforeRecognition = (): Failure | undefined =>
        options.custodian !== undefined &&
        !options.custodian({
          principal: input.principal,
          tenant: input.tenant,
          execution: input.execution,
        })
          ? denied('recordResult')
          : undefined
      return write('recordResult', input, key, prepare, beforeRecognition)
    },

    async recordControl(request) {
      const method = 'recordControl'
      const entered = enter(method, request)
      if ('failure' in entered) return entered
      const attachment = suppliedAttachment(request)
      const input = {
        principal: request.principal,
        tenant: request.tenant,
        execution: request.execution,
        operation: request.operation,
        target: request.target,
        stage: request.stage,
        state: request.state,
        source: copy(request.source),
      }
      const key = semanticKey(
        method,
        attachment === undefined
          ? input
          : {
              ...input,
              toolOperation: attachment.kind === 'local' ? attachment.parts : attachment.reference,
            },
      )
      return run(method, entered.ok.fault, input, key, () => {
        const found = owned(input, method)
        if ('failure' in found) return answer(found)
        const execution = found.ok
        const original = recognized<CommandReceipt>(input, key)
        if (original !== undefined) return answer(original)
        if (attachment?.kind === 'malformed') {
          return answer(fail(invalid('toolOperation', 'malformed-tool-operation-reference')))
        }
        const index = execution.controls.findIndex(record => record.operation === input.target)
        const record = execution.controls[index]
        if (record === undefined)
          return answer(fail(invalid('target', 'not a control of this execution')))
        const attached = attachToolOperation(record, input.tenant, input.operation, attachment)
        if ('failure' in attached) return answer(attached)
        const { updated, referenceAdded } = attachedRecord(record, attached.ok)
        if (!STAGES[record.command.kind].has(input.stage)) {
          return answer(fail(invalid('stage', `not a stage of ${record.command.kind}`)))
        }
        const fact = record.stages[input.stage]
        const stageKey = JSON.stringify([input.target, input.stage])
        const sameFact =
          fact !== undefined &&
          fact.state === input.state &&
          sameEvidence(fact.source, input.source)
        if (sameFact && !referenceAdded) {
          const first = execution.stageReceipts.get(stageKey)
          if (first !== undefined) {
            const receipt = recognition(
              execution,
              input.operation,
              Number(first.revision),
              'applied',
            )
            return recognize(receipt, receipt)
          }
        }
        const ended = execution.state.kind === 'ended'
        if (
          ended &&
          !sameFact &&
          fact?.state !== 'reached' &&
          (input.stage === 'intent-established' || input.stage === 'qualification-revoked')
        ) {
          return answer(fail({ kind: 'terminal' }))
        }
        if (!sameFact && fact !== undefined && fact.state === 'reached') {
          const revision = execution.revision + 1
          const audit = nextEvidence(execution, 'rejected-control', revision)
          return {
            kind: 'reject',
            failure: conflict(input.operation),
            audit,
            revision,
            apply: () => {
              execution.revision = revision
            },
          }
        }
        const revision = execution.revision + 1
        const evidence = nextEvidence(execution, 'record-control', revision)
        const receipt = receiptOf(execution, input.operation, revision, evidence, 'applied')
        return {
          kind: 'write',
          value: receipt,
          receipt,
          apply: () => {
            execution.controls[index] = {
              ...updated,
              stages: {
                ...record.stages,
                [input.stage]: { state: input.state, source: copy(input.source) },
              },
            }
            if (!sameFact) execution.stageReceipts.set(stageKey, receipt)
            execution.revision = revision
            if (ended || sameFact) return
            appendEvents(
              execution,
              [
                {
                  kind: 'control',
                  operation: input.target,
                  stage: input.stage,
                  state: input.state,
                  source: input.source,
                },
              ],
              evidence,
            )
          },
        }
      })
    },

    async inputAcceptance(input) {
      const found = owned(input, 'inputAcceptance')
      if ('failure' in found) return found
      const refused = unreadable(input, 'inputAcceptance')
      if (refused !== undefined) return fail(refused)
      return succeed(copy(acceptanceIn(found.ok.handoffs, input.input)))
    },

    async inputs(input) {
      const fault = readFault('inputs')
      if (fault !== undefined) return fault
      const found = owned(input, 'inputs')
      if ('failure' in found) return found
      const execution = found.ok
      const to = execution.watermarks.get(input.watermark.record)
      if (to === undefined) return fail(invalid('watermark', 'not a watermark of this execution'))
      const taken = execution.inputs.slice(0, Math.min(to, input.most ?? to))
      return succeed({
        batch: {
          id: batchIdOf(execution.id, 0, taken.length),
          watermark: copy(input.watermark),
          ordered: taken.map(accepted => accepted.id),
        },
        messages: copy(taken.map(accepted => accepted.content)),
        provenance: taken.map(accepted => originOf(accepted.id)),
      })
    },

    reach: async input => reachOf(owned(input, 'reach')),
    async query(input) {
      const rejected = receiving.queryQualification(input) ?? unreadable(input, 'query')
      if (rejected) return fail(rejected)
      const fault = readFault('query')
      if (fault !== undefined) return fault
      const execution = executions.get(executionKey(input.tenant, input.execution))
      if (execution !== undefined && !tenantEquals(execution.tenant, input.tenant)) {
        return fail(denied('query'))
      }
      const at = operationKey(input.tenant, input.execution, input.operation)
      const record = at === undefined ? undefined : operations.get(at)
      if (execution === undefined && record === undefined) return fail(denied('query'))
      if (record === undefined || record.kind === 'pending') return succeed({ kind: 'unknown' })
      if (record.kind === 'excluded') {
        return succeed({ kind: 'excluded', evidence: copy(record.evidence) })
      }
      if (record.kind === 'rejected') {
        return succeed({
          kind: 'rejected',
          failure: copy(record.failure),
          audit: copy(record.audit),
          revision: record.revision,
        })
      }
      return succeed({ kind: 'committed', receipt: copy(record.receipt) })
    },

    output: {
      async read(input) {
        const fault = readFault('read')
        if (fault !== undefined) return fault
        const found = owned(input, 'read')
        if ('failure' in found) return found
        return readPage(found.ok, input.after, input.limit)
      },

      async *events(input) {
        let after = input.after
        while (!input.signal.aborted) {
          const fault = readFault('read')
          if (fault !== undefined) {
            yield fault
            return
          }
          const found = owned(input, 'events')
          if ('failure' in found) {
            yield found
            return
          }
          const execution = found.ok
          const page = readPage(execution, after, readLimit)
          if ('failure' in page || page.ok.kind === 'gap') {
            yield page
            return
          }
          if (page.ok.events.length > 0) {
            yield page
            after = page.ok.next
            if (page.ok.events.some(event => event.body.kind === 'ended')) return
            continue
          }
          if (execution.state.kind === 'ended') return
          await new Promise<void>(resolve => {
            const wake = () => {
              input.signal.removeEventListener('abort', wake)
              execution.waiters.delete(wake)
              resolve()
            }
            execution.waiters.add(wake)
            input.signal.addEventListener('abort', wake, { once: true })
          })
        }
      },
    },
  }

  const receiving = createJournalReceiving<P>({
    owned,
    operations,
    operationKey,
    write,
    holds,
    receiptOf,
    nextEvidence,
    writeEntry: (execution, entry, cause) => {
      execution.entries.push(entry)
      appendEvents(execution, [{ kind: 'entry', entry }], cause)
    },
    ...(options.custodian === undefined ? {} : { custodian: options.custodian }),
  })

  function only(id: AgentExecutionId, tenant: TenantId | undefined): Execution | undefined {
    const matches = [...executions.values()].filter(
      value => value.id === id && (tenant === undefined || tenantEquals(tenant, value.tenant)),
    )
    return matches.length === 1 ? matches[0] : undefined
  }

  return {
    port,
    provider: { journal: port, ...receiving.ports },
    targets: receiving.targets,
    receiving: receiving.controls,
    durability: 'none',
    seed(input) {
      const at = operationKey(input.tenant, input.execution, input.originals[0].entry.operation)
      if (at === undefined || executions.has(executionKey(input.tenant, input.execution)))
        throw new TypeError('the memory Journal cannot seed this execution')
      const initial = input.originals.map(({ entry }) =>
        entry.kind === 'invoke' ? entry.initial : entry.value,
      )
      const execution: Execution = {
        id: input.execution,
        tenant: input.tenant,
        revision: 1,
        state: { kind: 'advancing' },
        definition: copy(input.runtime.definition),
        compaction: copy(input.compaction ?? null),
        attachments: [],
        inputs: copy(initial),
        inputRevisions: new Map(initial.map(value => [value.id, 1])),
        watermarks: new Map(),
        events: [],
        retainedFrom: 1,
        acknowledged: 0,
        acknowledgedAt: 0,
        controls: [],
        results: [],
        resultRevisions: new Map(),
        effects: [],
        stageReceipts: new Map(),
        entries: [],
        handoffs: [],
        serial: 0,
        waiters: new Set(),
      }
      const operation = input.originals[0].entry.operation
      const evidence = nextEvidence(execution, 'seed', 1)
      const authority: Authority = {
        execution: input.execution,
        executionAttachment: attachmentIdOf(input.execution, 1),
        instance: input.runtime.instance,
        generation: '1',
        source: evidence,
      }
      execution.attachments.push({ authority, status: 'active', handoff: null, handoffRevision: 0 })
      for (const original of input.originals)
        execution.handoffs.push(acceptedHandoff(original, operation, 1))
      for (const pending of input.calls ?? [])
        execution.effects.push({ action: pending.action, pending: copy(pending), authority })
      const receipt = receiptOf(execution, operation, 1, evidence, 'applied')
      const value = { receipt, authority }
      operations.set(at, { kind: 'committed', key: 'seed', value: copy(value), receipt })
      executions.set(executionKey(input.tenant, input.execution), execution)
      receiving.remember(execution, input.runtime.instance)
      return copy(value)
    },
    issue(id, calls, tenant) {
      const execution = only(id, tenant)
      const authority = execution === undefined ? undefined : activeAttachment(execution)?.authority
      if (execution === undefined || authority === undefined) return false
      for (const pending of calls)
        execution.effects.push({ action: pending.action, pending: copy(pending), authority })
      execution.revision += 1
      receiving.remember(execution, authority.instance)
      return true
    },
    end(id, conclusion, tenant) {
      const execution = only(id, tenant)
      if (execution === undefined || execution.state.kind === 'ended') return undefined
      const revision = execution.revision + 1
      const disposition = nextEvidence(execution, 'ended', revision)
      execution.state = { kind: 'ended', conclusion: copy(conclusion), disposition }
      execution.revision = revision
      appendEvents(execution, [{ kind: 'ended', conclusion, disposition }], disposition)
      return copy(disposition)
    },
    view(id, tenant) {
      const execution = only(id, tenant)
      return execution === undefined ? undefined : viewOf(execution)
    },
    setRetainedToolInvocationFault(input) {
      if (!retainedToolInvocationFaults) return { kind: 'rejected', reason: 'disabled' }
      const key = retainedFaultKey(input)
      if (key === undefined) return { kind: 'rejected', reason: 'invalid-input' }
      const execution = executions.get(executionKey(input.tenant, input.execution))
      if (execution === undefined || !tenantEquals(execution.tenant, input.tenant)) {
        return { kind: 'rejected', reason: 'target-unavailable' }
      }
      const index = execution.controls.findIndex(record => record.operation === input.control)
      const record = execution.controls[index]
      if (record === undefined) return { kind: 'rejected', reason: 'target-unavailable' }
      if (!isToolControl(record)) return { kind: 'rejected', reason: 'not-tool-control' }
      const original = retainedToolInvocationBaselines.get(key)
      if (input.fault === null) {
        if (original !== undefined) {
          execution.controls[index] = { ...record, toolInvocation: original }
          retainedToolInvocationBaselines.delete(key)
        }
        return { kind: 'cleared' }
      }
      if (original === undefined) retainedToolInvocationBaselines.set(key, record.toolInvocation)
      execution.controls[index] = { ...record, toolInvocation: MALFORMED_RETAINED_TOOL_INVOCATION }
      return { kind: 'applied' }
    },
    failNext(method, fault) {
      const queue = writeFaults.get(method) ?? []
      queue.push(fault)
      writeFaults.set(method, queue)
    },
    origins,
    failNextRead(method) {
      readFaults.set(method, (readFaults.get(method) ?? 0) + 1)
    },
    respond(kind, response) {
      const queue = responses.get(kind) ?? []
      queue.push(response)
      responses.set(kind, queue)
    },
    settle(execution, operation, outcome, tenant) {
      const matches = [...executions.values()].filter(value => value.id === execution)
      const owner = tenant ?? (matches.length === 1 ? matches[0]?.tenant : undefined)
      if (owner === undefined && matches.length > 1) return false
      for (const [key, record] of operations) {
        if (
          record.kind !== 'pending' ||
          record.execution !== execution ||
          record.operation !== operation ||
          (owner !== undefined && !tenantEquals(record.tenant, owner))
        ) {
          continue
        }
        if (outcome === 'applied') record.run()
        else {
          record.drop?.()
          operations.set(key, {
            kind: 'excluded',
            key: record.key,
            evidence: journalEvidence(`${execution}/excluded/${operation}/dropped`, 0),
          })
        }
        return true
      }
      return false
    },
    applyRetention(id, tenant) {
      const execution = only(id, tenant)
      if (execution === undefined) return 0
      const before = execution.retainedFrom
      execution.retainedFrom = Math.max(execution.retainedFrom, execution.acknowledged + 1)
      return execution.retainedFrom - before
    },
  }
}
