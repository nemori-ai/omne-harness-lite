import { createHash } from 'node:crypto'
import {
  decodeAgentOperationId,
  type Access,
  type AgentExecutionId,
  type AgentOperationId,
  type CommandReceipt,
  type ControlRecord,
  type ControlStage,
  type ExecutionControl,
  type Failure,
  type PendingCall,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeModelOperationId,
  resolveModelInvocationRef,
  type ModelInvocationRef,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import {
  resolveToolInvocationRef,
  type ControlProgress,
  type ToolControl,
  type ToolInvocationRef,
  type ToolOperationRef,
} from '@omne-harness/tool-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentDependencies } from './construction.ts'
import { json } from './receiving-values.ts'

type ModelControl = Extract<ControlRecord, { command: { kind: 'interrupt-model' } }>
type Ports<P> = Pick<AgentDependencies<P, ContentBlock>, 'journal' | 'models' | 'materials'>

const observationSchema = {
  owner: '@omne-harness/agent',
  name: 'model-control-observation',
  revision: '1',
  digest: 'agent:model-control-observation/1',
} as const

const toolObservationSchema = {
  owner: '@omne-harness/agent',
  name: 'tool-control-observation',
  revision: '1',
  digest: 'agent:tool-control-observation/1',
} as const

export function controlOperation(
  execution: AgentExecutionId,
  control: AgentOperationId | 'loop',
  stage: string,
): AgentOperationId {
  const key = createHash('sha256')
    .update(JSON.stringify([execution, control, stage]))
    .digest('hex')
  const decoded = decodeAgentOperationId(`control/${key}`)
  if ('failure' in decoded) throw new Error('invalid derived Agent control operation')
  return decoded.ok
}

export async function establishCancellation<P>(
  journal: Ports<P>['journal'],
  access: Access<P>,
  execution: AgentExecutionId,
  record: ControlRecord,
): Promise<Outcome<void, Failure>> {
  if (record.command.kind !== 'cancel') return succeed(undefined)
  for (const stage of ['intent-established', 'qualification-revoked'] as const) {
    if (record.stages[stage]?.state === 'reached') continue
    const saved = await journal.recordControl({
      ...access,
      execution,
      operation: controlOperation(execution, record.operation, stage),
      target: record.operation,
      stage,
      state: 'reached',
      source: record.stages.accepted.source,
    })
    if ('failure' in saved) return saved
  }
  return succeed(undefined)
}

type ObservedStage = Exclude<ControlStage, 'accepted' | 'qualification-revoked' | 'duty-released'>
type StagePorts<P> = Pick<AgentDependencies<P, ContentBlock>, 'journal' | 'materials'>

type StageRecording = Readonly<{
  identity: string
  purpose: 'model-control' | 'tool-control'
  schema: typeof observationSchema | typeof toolObservationSchema
  record: Pick<ControlRecord, 'operation' | 'command'>
  reference: ModelInvocationRef | ToolInvocationRef
  operation: ModelOperationId | ToolOperationRef | null
  toolOperation?: ToolOperationRef
}>

async function saveControlStage<P>(
  ports: StagePorts<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  recording: StageRecording,
  stage: ObservedStage,
  state: 'reached' | 'unresolved',
  observation: unknown,
): Promise<Outcome<void, Failure>> {
  const { identity, record, toolOperation } = recording
  const stored = await ports.materials.preserve({
    ...access,
    execution,
    identity,
    consumer: {
      owner: '@omne-harness/agent',
      work: execution,
      position: record.operation,
      purpose: recording.purpose,
    },
    value: {
      kind: 'facts' as const,
      schema: recording.schema,
      value: json({
        execution,
        control: record.operation,
        command: record.command,
        reference: recording.reference,
        operation: recording.operation,
        observation,
      }),
    },
  })
  if ('failure' in stored) return stored
  const operation = decodeAgentOperationId(identity)
  if ('failure' in operation) throw new Error('invalid derived control recording operation')
  const saved = await ports.journal.recordControl({
    ...access,
    execution,
    operation: operation.ok,
    target: record.operation,
    stage,
    state,
    source: stored.ok,
    ...(toolOperation === undefined ? {} : { toolOperation }),
  })
  return 'failure' in saved ? saved : succeed(undefined)
}

const UNKNOWN_MODEL_ANSWERS: ReadonlySet<string> = new Set(['unavailable', 'commit-unknown'])

type ModelControlScope<P> = Readonly<{
  ports: Ports<P>
  access: Access<P>
  execution: AgentExecutionId
  record: ModelControl
  prefix: string
  operation: ModelOperationId
  reference: ModelInvocationRef
}>

async function saveModelStage<P>(
  scope: ModelControlScope<P>,
  stage: ObservedStage,
  state: 'reached' | 'unresolved',
  observation: unknown,
  variant = '',
): Promise<Outcome<void, Failure>> {
  const { ports, access, execution, record, prefix } = scope
  return saveControlStage(
    ports,
    access,
    execution,
    {
      identity: `control/${prefix}/${stage}/${state}${variant}`,
      purpose: 'model-control',
      schema: observationSchema,
      record,
      reference: scope.reference,
      operation: scope.operation,
    },
    stage,
    state,
    observation,
  )
}

async function observedModelStop<P>(
  scope: ModelControlScope<P>,
): Promise<Outcome<void, Failure> | null> {
  const { ports, access, record } = scope
  const found = await ports.models.calls.inspect({ ...access, reference: scope.reference })
  if ('failure' in found || found.ok.kind !== 'found') return succeed(undefined)
  if (found.ok.state.phase === 'settled')
    return saveModelStage(scope, 'physically-stopped', 'reached', found.ok.state.settlement)
  if (record.stages['producer-confirmed']?.state === 'reached') return succeed(undefined)
  if (found.ok.state.control.kind === 'requested')
    return saveModelStage(scope, 'producer-confirmed', 'reached', found.ok.state.control)
  if (record.stages['producer-confirmed']?.state === 'unresolved') return succeed(undefined)
  return null
}

export async function advanceModelControl<P>(
  ports: Ports<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  record: ModelControl,
): Promise<Outcome<void, Failure>> {
  const prefix = createHash('sha256')
    .update(JSON.stringify([execution, record.operation]))
    .digest('hex')
  const operation = decodeModelOperationId(`mop_control_${prefix}`)
  if ('failure' in operation) throw new Error('invalid derived model control operation')
  const scope: ModelControlScope<P> = {
    ports,
    access,
    execution,
    record,
    prefix,
    operation: operation.ok,
    reference: record.modelInvocation,
  }
  if (record.stages['intent-established'] === undefined) {
    const saved = await saveModelStage(
      scope,
      'intent-established',
      'reached',
      record.stages.accepted,
    )
    if ('failure' in saved) return saved
  }
  if (record.stages['physically-stopped']?.state === 'reached') return succeed(undefined)
  const observed = await observedModelStop(scope)
  if (observed !== null) return observed
  const prepared = await saveModelStage(scope, 'producer-confirmed', 'unresolved', {
    kind: 'requesting',
  })
  if ('failure' in prepared) return prepared
  const requested = await ports.models.calls.cancel({
    ...access,
    call: record.command.call,
    operation: operation.ok,
  })
  if ('ok' in requested)
    return requested.ok.kind === 'requested'
      ? saveModelStage(scope, 'producer-confirmed', 'reached', requested.ok)
      : succeed(undefined)
  if (UNKNOWN_MODEL_ANSWERS.has(requested.failure.kind)) return succeed(undefined)
  return saveModelStage(
    scope,
    'producer-confirmed',
    'unresolved',
    { kind: 'refused', failure: requested.failure },
    '/refused',
  )
}

type ToolCommand = Extract<ExecutionControl, { kind: `${string}-tool` }>
type ToolControlRecord = Pick<ControlRecord, 'operation' | 'stages'> &
  Readonly<{
    command: ToolCommand
    toolInvocation: ToolInvocationRef
    toolOperation: ToolOperationRef | null
  }>
type ToolPorts<P> = Pick<AgentDependencies<P, ContentBlock>, 'journal' | 'tools' | 'materials'>

// The one Tool intent each Agent Tool control asks for.
const TOOL_INTENTS: Readonly<Record<ToolCommand['kind'], ToolControl>> = {
  'interrupt-tool': { kind: 'stop' },
  'background-tool': { kind: 'background', otherwise: 'reject', by: 'person' },
  'release-tool': { kind: 'background', otherwise: 'withdraw', by: 'new-input' },
  'withdraw-tool': { kind: 'withdraw', reach: 'foreground-and-unadmitted' },
}

export function toolControlOf(record: ControlRecord): ToolControlRecord | undefined {
  return Object.hasOwn(TOOL_INTENTS, record.command.kind)
    ? (record as ToolControlRecord)
    : undefined
}

export async function advanceToolControl<P>(
  ports: ToolPorts<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  record: ToolControlRecord,
): Promise<Outcome<void, Failure>> {
  const prefix = createHash('sha256')
    .update(JSON.stringify([execution, record.operation]))
    .digest('hex')

  async function save(
    stage: ObservedStage,
    state: 'reached' | 'unresolved',
    observation: unknown,
    toolOperation: ToolOperationRef | null,
    variant = '',
  ): Promise<Outcome<void, Failure>> {
    const attachment = toolOperation === null ? '' : '/reference'
    return saveControlStage(
      ports,
      access,
      execution,
      {
        identity: `control/${prefix}/${stage}/${state}${attachment}${variant}`,
        purpose: 'tool-control',
        schema: toolObservationSchema,
        record,
        reference: record.toolInvocation,
        operation: toolOperation,
        ...(toolOperation === null ? {} : { toolOperation }),
      },
      stage,
      state,
      observation,
    )
  }

  async function receipt(
    operation: ToolOperationRef,
    progress: ControlProgress,
    observation: unknown,
  ): Promise<Outcome<void, Failure>> {
    if (
      progress.kind === 'accepted' ||
      progress.kind === 'stopped' ||
      progress.kind === 'already-ended'
    ) {
      const confirmed = await save('producer-confirmed', 'reached', observation, operation)
      if ('failure' in confirmed) return confirmed
      if (progress.kind === 'accepted') return succeed(undefined)
      return save('physically-stopped', 'reached', observation, operation)
    }
    if (record.toolOperation !== null) return succeed(undefined)
    return save('producer-confirmed', 'unresolved', observation, operation)
  }

  async function reconcileAttempt(): Promise<Outcome<void, Failure>> {
    const known = record.toolOperation
    if (known === null) return succeed(undefined)
    const queried = await ports.tools.queries.queryOperation({ ...access, operation: known })
    if ('failure' in queried || queried.ok.kind !== 'committed') return succeed(undefined)
    return save('producer-confirmed', 'reached', queried.ok, known)
  }

  if (record.stages['intent-established'] === undefined) {
    const saved = await save('intent-established', 'reached', record.stages.accepted, null)
    if ('failure' in saved) return saved
  }
  if (record.stages['physically-stopped']?.state === 'reached') return succeed(undefined)
  if (record.stages['producer-confirmed']?.state === 'reached') return succeed(undefined)
  // A call Tool reports settled has stopped: what the control asks of it is done, whatever Tool answers the control.
  const contact = await ports.tools.queries
    .contact({ ...access, reference: record.toolInvocation })
    .catch(() => null)
  if (contact !== null && 'ok' in contact && contact.ok.kind === 'settled')
    return save('physically-stopped', 'reached', contact.ok, null, '/settled')
  if (record.stages['producer-confirmed']?.state === 'unresolved') return reconcileAttempt()
  const requesting = await save('producer-confirmed', 'unresolved', { kind: 'requesting' }, null)
  if ('failure' in requesting) return requesting
  const sent = await ports.tools.commands.control({
    ...access,
    reference: record.toolInvocation,
    intent:
      record.command.kind === 'withdraw-tool' && record.command.reach === 'all'
        ? { kind: 'withdraw', reach: 'all' }
        : TOOL_INTENTS[record.command.kind],
  })
  if (sent.kind === 'rejected')
    return save(
      'producer-confirmed',
      'unresolved',
      { kind: 'refused', failure: sent.failure },
      null,
      '/refused',
    )
  if (sent.kind === 'commit-unknown')
    return save('producer-confirmed', 'unresolved', { kind: 'commit-unknown' }, sent.operation)
  return receipt(sent.operation, sent.receipt.progress, sent.receipt)
}

export function releaseCommand<P>(
  access: Access<P>,
  pending: PendingCall,
  reason: CommandReceipt['evidence'],
): Outcome<ExecutionControl | null, Failure> {
  const unresolved = fail({
    kind: 'invalid' as const,
    field: 'effects',
    reason: 'a pending call reference does not resolve',
  })
  if (pending.kind === 'model') {
    const parts = resolveModelInvocationRef(pending.reference, access.tenant)
    return 'ok' in parts
      ? succeed({ kind: 'interrupt-model', call: parts.ok.call, reason })
      : unresolved
  }
  if (pending.association !== 'associated') return succeed(null)
  const parts = resolveToolInvocationRef(pending.reference, access.tenant)
  return 'ok' in parts ? succeed({ kind: 'release-tool', call: parts.ok.call, reason }) : unresolved
}
