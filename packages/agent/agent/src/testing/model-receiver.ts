import {
  decodeActionId,
  type AcceptedInput,
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeInputId,
  decodeStepId,
  type Access,
  type AgentExecutionId,
  type AgentInstanceId,
  type Authority,
  type PendingCall,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { judgeMessage } from '@omne-harness/message'
import {
  decodeProviderName,
  decodeRevision,
  resolveModelInvocationRef,
  type ModelCallId,
  type ModelCalls,
  type ModelDelivery,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { ModelReceiverDependencies } from '../receiving-types.ts'
import { createMemoryAgentJournal, type MemoryAgentJournal } from './journal.ts'
import {
  invocationParts,
  mainConsumption,
  mainInvocation,
  mainPositionOf,
  stepOf,
} from '../identities.ts'
import { testAdoption, testEvidence, testModelRequest } from './fixtures.ts'

function value<T>(result: Outcome<T, unknown>): T {
  if ('failure' in result) throw new Error('invalid receiver fixture value')
  return result.ok
}
const TEST_PROVIDER = value(decodeProviderName('test'))
export type ModelReceiverFixture = Readonly<{
  durability: 'none'
  access: Access<string>
  execution: AgentExecutionId
  delivery: ModelDelivery
  dependencies: ModelReceiverDependencies<string>
  journal: MemoryAgentJournal<string>
}>
function receiverCheckpoint<C>(pending: C) {
  return {
    schema: testAdoption('checkpoint'),
    definition: testAdoption('definition'),
    step: value(decodeStepId('receiver-step')),
    position: 'M1',
    calls: [pending],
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
    replyAdmissionRead: { kind: 'unverified' as const },
    voided: [],
  }
}

type ModelPending = Extract<PendingCall, { kind: 'model' }>

// Opens `execution` waiting at M1 on `pending`: the journal takes the call's receiving target from it.
async function openWithPending<P>(
  journal: MemoryAgentJournal<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  instance: AgentInstanceId,
  pending: ModelPending,
): Promise<Authority> {
  const message = judgeMessage({
    id: `msg_${'a'.repeat(24)}`,
    role: 'user',
    blocks: [
      {
        kind: 'text',
        id: 'blk_receiver-input',
        visibility: { toHuman: true, toModel: true },
        text: 'receiver fixture',
      },
    ],
  })
  if ('rejected' in message) throw new Error('invalid receiver fixture message')
  const open = value(decodeAgentOperationId('receiver-open'))
  const initial: AcceptedInput = {
    id: value(decodeInputId('receiver-input')),
    content: message.ok,
    source: null,
    priority: 'ordinary',
  }
  const invokeEntry = { kind: 'invoke' as const, operation: open, execution, initial }
  const checkpoint = receiverCheckpoint(pending)
  const handoff = { kind: 'input' as const, execution, entry: open, input: initial.id }
  const runtime = {
    instance,
    scope: testEvidence('scope'),
    definition: testAdoption('definition'),
    grant: null,
  }
  const opened = value(
    await journal.port.open({
      ...access,
      execution,
      operation: open,
      checkpoint,
      originals: [
        {
          entry: invokeEntry,
          handoff,
          outcome: {
            request: {
              kind: 'input',
              reference: handoff,
              entry: invokeEntry,
              source: { kind: 'external-input', input: initial.id },
            },
            origin: { kind: 'invoke', ...runtime },
            provider: testAdoption('message-handoff'),
            qualification: testEvidence('qualification'),
            record: testEvidence('handoff/receiver-open'),
            decision: {
              kind: 'prepared',
              message: initial.content,
              admission: testEvidence('admission/receiver-open'),
            },
          },
        },
      ],
      runtime,
    }),
  )
  return opened.authority
}

export type WaitingModelCall = Readonly<{
  pending: ModelPending
  authority: Authority
  call: ModelCallId
  admission: ModelOperationId
}>

/** An execution waiting at M1 on one Model call that `calls` admitted, with no loop: what a receiver saves a result for. */
export async function openWaitingModelCall<P>(
  journal: MemoryAgentJournal<P>,
  calls: Pick<ModelCalls<P>, 'admit'>,
  access: Access<P>,
  execution: AgentExecutionId,
  instance: AgentInstanceId,
): Promise<WaitingModelCall> {
  const step = stepOf(1)
  const pending: ModelPending = {
    kind: 'model',
    purpose: 'main',
    action: value(decodeActionId(`${step}/main`)),
    consumption: mainConsumption(execution, step),
    position: mainPositionOf(execution, step),
    fixed: testEvidence('fixed'),
    reference: mainInvocation(access.tenant, execution, step),
  }
  const authority = await openWithPending(journal, access, execution, instance, pending)
  const { call, admission } = invocationParts(pending.reference, access.tenant)
  value(
    await calls.admit({
      ...access,
      call,
      operation: admission,
      request: testModelRequest(),
      consumer: pending.position,
    }),
  )
  return { pending, authority, call, admission }
}

export async function assembleModelReceiverFixture(
  tenant: Access<string>['tenant'],
  entry: ReceivedEntry,
): Promise<ModelReceiverFixture> {
  const access = { tenant, principal: 'receiver-test' }
  const execution = value(decodeAgentExecutionId('receiver-fixture'))
  const instance = value(decodeAgentInstanceId('receiver-fixture'))
  if (
    entry.delivery.producer !== 'model' ||
    entry.delivery.key.kind !== 'account' ||
    !('account' in entry.delivery)
  )
    throw new Error('model account fixture required')
  const delivery: ModelDelivery = {
    kind: 'account',
    consumer: entry.consumer,
    key: entry.delivery.key,
    account: entry.delivery.account,
  }
  const reference = value(resolveModelInvocationRef(delivery.key.reference, tenant))
  const pending: ModelPending = {
    kind: 'model',
    purpose: 'main',
    action: value(decodeActionId('receiver-action')),
    consumption: entry.consumption,
    position: entry.consumer,
    fixed: testEvidence('fixed'),
    reference: delivery.key.reference,
  }
  const journal = createMemoryAgentJournal<string>({ coordination: 'standalone' })
  await openWithPending(journal, access, execution, instance, pending)
  const dependencies: ModelReceiverDependencies<string> = {
    provider: journal.provider,
    targets: journal.targets,
    access: {
      async check() {
        return { kind: 'allowed', evidence: testEvidence('access') }
      },
    },
    capacity: () => ({ records: 16, bytes: 1000000, attachments: 16, inFlight: 2 }),
    models: {
      async inspect() {
        return {
          ok: {
            kind: 'found',
            state: {
              phase: 'accepted',
              call: reference.call,
              revision: value(decodeRevision('1')),
              consumer: pending.position,
              control: { kind: 'none' },
              custody: { kind: 'producer' },
            },
          },
        }
      },
      async dispatches() {
        return {
          ok: [
            {
              dispatch: delivery.key.dispatch,
              supplier: {
                adoption: testAdoption('supplier'),
                provider: TEST_PROVIDER,
                model: 'test',
                credential: { layer: 'official' },
              },
              intent: reference.admission,
              send: 'started',
              firstContent: 'none-proven',
              terminal: null,
              account: delivery.account,
              materialization: null,
            },
          ],
        }
      },
    },
  }
  return {
    durability: 'none' as const,
    access,
    execution,
    delivery,
    dependencies,
    journal,
  }
}
