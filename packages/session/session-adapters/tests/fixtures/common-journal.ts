import {
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeInputId,
  decodeStepId,
  type AcceptedInput,
  type Access,
  type AgentCheckpoint,
  type AgentExecutionId,
  type AgentInstanceId,
  type AgentJournal,
  type AgentOperationId,
  type DurableEvidence,
  type OriginalInputAcceptance,
} from '@omne-harness/agent-contract'
import { tenantEquals } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  type SessionAccessDecision,
  type SessionAccessRequest,
  type SessionCommand,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  createMemoryInitializationSource,
  createPolicySessionAccessCheck,
  initializationFixtureGuard,
  initializationFixtureFacts,
  creation,
  memoryAccess,
  memoryOtherAccess,
  operationId,
  ordinaryInput,
  guard,
  evidence,
} from '@omne-harness/session-contract/testing'
import {
  createTestCancellationPolicy,
  testCancellationPolicyInstallation,
  type TestHostRecord,
} from '@omne-harness/agent-contract/testing'
import { createMemorySessionJournal } from '../../src/testing.ts'

export function ok<T, F>(outcome: Outcome<T, F>): T {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure))
  return outcome.ok
}
export const operation = (text: string) => ok(decodeAgentOperationId(text))
export const instance = (text = 'instance-1') => ok(decodeAgentInstanceId(text))
export function checkpoint(): AgentCheckpoint {
  const adoption = { owner: 'test', name: 'checkpoint', revision: '1', digest: 'test:checkpoint' }
  return {
    schema: adoption,
    definition: adoption,
    step: ok(decodeStepId('step-1')),
    position: 'E3',
    calls: [],
    passages: [],
    batch: null,
    inputBatch: null,
    requestPreparation: null,
    compaction: null,
    adoptedContext: null,
    guard: null,
    chain: null,
    priorConditions: null,
    currentHandoff: null,
    replyAdmissionRead: { kind: 'unverified' },
    voided: [],
  }
}
export type SceneQualification = {
  agent: boolean | ((action: string) => boolean)
  session: boolean | 'unavailable'
  hold?: (request: SessionAccessRequest<string>) => Promise<void> | undefined
}
export type SceneFinishing = Readonly<{
  cancellationPolicy?: 'installed' | 'absent'
  hostRecords?: ReadonlyMap<string, TestHostRecord>
}>
export async function scene(
  session = 'journal-session',
  budget?: { entries: number; bytes: number; capacityBytes: number },
  qualification: SceneQualification = { agent: true, session: true },
  finishing: SceneFinishing = {},
  tenant: 'own' | 'other' = 'own',
  record: 'checkpoint' | 'loop' = 'checkpoint',
) {
  const access =
    tenant === 'other' ? memoryOtherAccess('intruder', session) : memoryAccess('tester', session)
  const initialization = createMemoryInitializationSource()
  let decisions = 0
  const decided: { request: SessionAccessRequest<string>; answer: SessionAccessDecision }[] = []
  const policy = createPolicySessionAccessCheck<string>(request => {
    if (
      request.target.kind === 'session' &&
      'tenant' in request.access &&
      !tenantEquals(request.access.tenant, access.tenant)
    )
      return { kind: 'denied' }
    const session = qualification.session
    if (session === 'unavailable')
      return { kind: 'unavailable', diagnostic: 'scene qualification unavailable' }
    return session
      ? { kind: 'allowed', evidence: evidence(`access/${request.operation}/${++decisions}`) }
      : { kind: 'denied' }
  })
  const accessCheck = {
    durability: policy.durability,
    async check(request: SessionAccessRequest<string>) {
      const answer = await policy.check(request)
      decided.push({ request, answer })
      await qualification.hold?.(request)
      return answer
    },
    controls: { asked: policy.controls.asked, decided: () => [...decided] },
  }
  const backend = createMemorySessionJournal({
    initialization,
    accessCheck,
    authorize: (_input, action) => {
      const agent = qualification.agent
      return (typeof agent === 'function' ? agent(action) : agent) ? 'allowed' : 'denied'
    },
    ...(budget ? { budget } : {}),
    ...(finishing.cancellationPolicy === 'absent'
      ? {}
      : {
          cancellation: {
            installation: testCancellationPolicyInstallation,
            policy: createTestCancellationPolicy(),
          },
        }),
    ...(finishing.hostRecords === undefined ? {} : { hostRecords: finishing.hostRecords }),
  })
  const value = creation({ initial: ordinaryInput('input-1') })
  const command: Extract<SessionCommand, { kind: 'create' }> = {
    kind: 'create',
    input: {
      tenant: access.tenant,
      session: access.session,
      operation: operationId('create'),
      creation: value,
    },
  }
  const adopted = adoptedInitializationFixture(command)
  initialization.controls.register(
    command,
    initializationFixtureGuard(initializationFixtureFacts(command, null, adopted)),
  )
  const guards = ok(await initialization.prepare(command))
  ok(await backend.transactions.commit({ access, command, guards }))
  const started = ok(
    await backend.transactions.commit({
      access,
      command: {
        kind: 'startRun',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: operationId('start'),
          entry: 'interactive',
          candidate: value.definition.candidate,
          instance: { owner: 'agent', id: 'instance-1' },
        },
      },
      guards: [guard('evidence-bridge', 'login-entry', { session, operation: 'start' })],
    }),
  )
  const snapshot = ok(await backend.transactions.readWork(access))
  if (snapshot.run.kind !== 'active') throw new Error('not active')
  const execution = ok(decodeAgentExecutionId(snapshot.run.execution.execution))
  const view = backend.forSession(access)
  const admitted = ok(
    await backend.transactions.readInput({ ...access, input: snapshot.run.initial[0] }),
  )
  const opening = checkpoint()
  const initial: AcceptedInput = {
    id: ok(decodeInputId(admitted.input)),
    content: admitted.message,
    source: admitted.origin,
    priority: 'ordinary',
  }
  const input = openInput({
    access,
    execution,
    operation: operation('open'),
    instance: instance(),
    grant: started.receipt.source,
    initial,
    checkpoint: opening,
  })
  const { checkpoint: _opening, ...looped } = input
  const opened =
    record === 'loop'
      ? ok(await view.loopJournal.openLoop({ ...looped, adoption: LOOP_ADOPTION }))
      : ok(await view.journal.open(input))
  return {
    access,
    accessCheck,
    backend,
    view,
    execution,
    opened,
    input,
    initial,
    checkpoint: opening,
  }
}

const HANDOFF_PROVIDER = {
  owner: 'test',
  name: 'message-handoff',
  revision: '1',
  digest: 'test:message-handoff',
}
const DEFINITION = { owner: 'test', name: 'definition', revision: '1', digest: 'test:definition' }
export const LOOP_ADOPTION = {
  name: 'careful',
  version: 'sha256:careful-v1',
  startedAt: 1_700_000_000_000,
  seed: 7,
}

export function openInput(
  fields: Readonly<{
    access: Access<string>
    execution: AgentExecutionId
    operation: AgentOperationId
    instance: AgentInstanceId
    grant: DurableEvidence | null
    initial: AcceptedInput | readonly AcceptedInput[]
    checkpoint: AgentCheckpoint
  }>,
): Parameters<AgentJournal<string>['open']>[0] {
  const { access, execution, operation: entry, checkpoint: initialCheckpoint } = fields
  const runtime = {
    instance: fields.instance,
    scope: evidence(`scope/${execution}`),
    definition: DEFINITION,
    grant: fields.grant,
  }
  const acceptanceOf = (initial: AcceptedInput, at: number) => {
    const invoke = { kind: 'invoke' as const, operation: entry, execution, initial }
    const handoff = { kind: 'input' as const, execution, entry, input: initial.id }
    const named = at === 0 ? entry : `${entry}/${initial.id}`
    return {
      entry: invoke,
      handoff,
      outcome: {
        request: {
          kind: 'input' as const,
          reference: handoff,
          entry: invoke,
          source: { kind: 'external-input' as const, input: initial.id },
        },
        origin: { kind: 'invoke' as const, ...runtime },
        provider: HANDOFF_PROVIDER,
        qualification: evidence(`qualification/${named}`),
        record: evidence(`record/${named}`),
        decision: {
          kind: 'prepared' as const,
          message: initial.content,
          admission: evidence(`admission/${named}`),
        },
      },
    }
  }
  const given: readonly AcceptedInput[] = Array.isArray(fields.initial)
    ? fields.initial
    : [fields.initial as AcceptedInput]
  const [first, ...rest] = given.map(acceptanceOf)
  if (first === undefined) throw new Error('an open needs an initial input')
  return {
    ...access,
    execution,
    operation: entry,
    originals: [first, ...rest],
    runtime,
    checkpoint: initialCheckpoint,
  }
}

export function submitAcceptance(
  execution: AgentExecutionId,
  entry: AgentOperationId,
  value: AcceptedInput,
): OriginalInputAcceptance {
  const submit = { kind: 'submit' as const, operation: entry, execution, value }
  const handoff = { kind: 'input' as const, execution, entry, input: value.id }
  return {
    entry: submit,
    handoff,
    outcome: {
      request: {
        kind: 'input',
        reference: handoff,
        entry: submit,
        source: { kind: 'external-input', input: value.id },
      },
      origin: {
        kind: 'submit',
        executionBinding: evidence(`binding/${execution}`),
        delivery: { kind: 'durable-view' },
      },
      provider: HANDOFF_PROVIDER,
      qualification: evidence(`qualification/${entry}`),
      record: evidence(`record/${entry}`),
      decision: {
        kind: 'prepared',
        message: value.content,
        admission: evidence(`admission/${entry}`),
      },
    },
  }
}

export function submitInput(
  access: Access<string>,
  execution: AgentExecutionId,
  entry: AgentOperationId,
  value: AcceptedInput,
): Parameters<AgentJournal<string>['submit']>[0] {
  return {
    ...access,
    execution,
    operation: entry,
    value,
    lineage: { kind: 'new-input', original: submitAcceptance(execution, entry, value) },
  }
}
export { evidence, operationId }
