import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import {
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeInputId,
} from '@omne-harness/agent-contract'
import type {
  AcceptedInput,
  AgentExecutionId,
  AgentJournal,
  AgentLoopJournal,
  AgentOperationId,
  Authority,
  DurableEvidence,
  LoopJournalOpen,
  LoopRecordEntry,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { agentJournalKey, agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  SessionAccess,
  SessionCommand,
  SessionTransactionPort,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  guard,
  initializationFixtureFacts,
  initializationFixtureGuard,
  memoryAccess,
  operationId,
  ordinaryInput,
} from '@omne-harness/session-contract/testing'
import { sessionTransactionsKey } from '@omne-harness/session-cordis-contract/cordis'
import { tenantEquals } from '@omne-harness/legal-identity'
import { openLoopWhenLocated } from '../../support/open-loop.ts'
import { storageRow } from '../../../src/rows/storage/index.ts'
import { sessionStorageRow } from '../../../src/rows/session-storage/index.ts'
import {
  agentJournalCombination,
  createAgentJournalRow,
} from '../../../src/rows/agent-journal/index.ts'
import { accessPolicyRow, providerConfig } from '../storage/fixtures/tree.ts'
import { declared, loadTree, makeBase, type LoadedTree } from '../session-fixtures/tree.ts'

export function ok<T, F>(outcome: Outcome<T, F>): T {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure))
  return outcome.ok
}
const must = <T>(outcome: Outcome<T, unknown>): T => ok(outcome as Outcome<T, never>)

export const operation = (text: string): AgentOperationId => must(decodeAgentOperationId(text))

const PROVIDER = {
  owner: 'test',
  name: 'message-handoff',
  revision: '1',
  digest: 'test:message-handoff',
}
const DEFINITION = { owner: 'test', name: 'definition', revision: '1', digest: 'test:definition' }
const ADOPTION = {
  name: 'careful',
  version: 'sha256:careful-v1',
  attendance: 'attended',
  closing: 'custody',
} as const

function openInputOf(
  access: SessionAccess<string>,
  execution: AgentExecutionId,
  grant: DurableEvidence,
  initial: AcceptedInput,
): LoopJournalOpen<string> {
  const entry = operation(`open-${access.session}`)
  const runtime = {
    instance: must(decodeAgentInstanceId('instance-1')),
    scope: evidence(`scope/${execution}`),
    definition: DEFINITION,
    grant,
  }
  const invoke = {
    kind: 'invoke' as const,
    operation: entry,
    execution,
    initial,
  }
  const handoff = { kind: 'input' as const, execution, entry, input: initial.id }
  return {
    ...access,
    execution,
    operation: entry,
    originals: [
      {
        entry: invoke,
        handoff,
        outcome: {
          request: {
            kind: 'input',
            reference: handoff,
            entry: invoke,
            source: { kind: 'external-input', input: initial.id },
          },
          origin: { kind: 'invoke', ...runtime },
          provider: PROVIDER,
          qualification: evidence(`qualification/${entry}`),
          record: evidence(`record/${entry}`),
          decision: {
            kind: 'prepared',
            message: initial.content,
            admission: evidence(`admission/${entry}`),
          },
        },
      },
    ],
    runtime,
    adoption: ADOPTION,
  }
}

export type Run = Readonly<{
  access: SessionAccess<string>
  execution: AgentExecutionId
  authority: Authority
}>

export type CancelTree = Readonly<{
  tree: LoadedTree
  journal: AgentJournal<string>
  loops: AgentLoopJournal<string>
  openRun(access: SessionAccess<string>): Promise<Run>
  release(): void
}>

export async function cancelTree(): Promise<CancelTree> {
  const base = makeBase()
  const combination = agentJournalCombination()
  const policy = accessPolicyRow(request => ({
    kind: 'allowed',
    evidence: evidence(`access/${request.operation}`),
  }))
  const tree = await loadTree({
    base,
    rows: [
      declared(
        storageRow,
        providerConfig(base.storageRoot, {
          maxCommandsPerCommit: 256,
          maxJsonDepth: 256,
        }),
      ),
      declared(policy.plugin),
      declared(sessionStorageRow, {
        combinationVersion: combination.combinationVersion,
        directoryFile: base.directoryFile,
        domainRule: 'organization-account/1',
      }),
      declared(createAgentJournalRow(), {
        combinationVersion: combination.combinationVersion,
      }),
    ],
  })
  const journal = tree.service<AgentJournal<string>>(agentJournalKey)
  const loops = tree.service<AgentLoopJournal<string>>(agentLoopJournalKey)
  const port = tree.service<SessionTransactionPort<string>>(sessionTransactionsKey)
  if (journal === undefined || loops === undefined || port === undefined)
    throw new Error('the tree provides no Journal')
  async function openRun(access: SessionAccess<string>): Promise<Run> {
    const value = creation({ initial: ordinaryInput('input-1') })
    const create: SessionCommand = {
      kind: 'create',
      input: {
        tenant: access.tenant,
        session: access.session,
        operation: operationId(`create-${access.session}`),
        creation: value,
      },
    }
    ok(
      await port!.commit({
        access,
        command: create,
        guards: [
          initializationFixtureGuard(
            initializationFixtureFacts(create, null, adoptedInitializationFixture(create)),
          ),
        ],
      }),
    )
    const started = ok(
      await port!.commit({
        access,
        command: {
          kind: 'startRun',
          input: {
            tenant: access.tenant,
            session: access.session,
            operation: operationId(`start-${access.session}`),
            entry: 'interactive',
            candidate: value.definition.candidate,
            instance: { owner: 'agent', id: 'instance-1' },
          },
        },
        guards: [
          guard('evidence-bridge', 'login-entry', { session: access.session, operation: 'start' }),
        ],
      }),
    )
    const snapshot = ok(await port!.readWork(access))
    if (snapshot.run.kind !== 'active') throw new Error('not active')
    const execution = must(decodeAgentExecutionId(snapshot.run.execution.execution))
    const admitted = ok(await port!.readInput({ ...access, input: snapshot.run.initial[0] }))
    const initial: AcceptedInput = {
      id: must(decodeInputId(admitted.input)),
      content: admitted.message,
      source: started.receipt.source,
      priority: 'ordinary',
    }
    const opened = ok(
      await openLoopWhenLocated(
        loops!,
        openInputOf(access, execution, started.receipt.source, initial),
      ),
    )
    ok(
      await port!.commit({
        access,
        command: {
          kind: 'receive',
          input: {
            tenant: access.tenant,
            session: access.session,
            operation: operationId(`handed-${access.session}`),
            fact: {
              kind: 'input-handover',
              input: String(initial.id) as never,
              execution,
              result: { kind: 'accepted', receipt: opened.receipt.evidence as DurableEvidence },
            },
          },
        },
        guards: [],
      }),
    )
    return { access, execution, authority: opened.authority }
  }
  return { tree, journal, loops, openRun, release: () => base.release() }
}

export const sameTenant = (a: SessionAccess<string>, b: SessionAccess<string>) =>
  tenantEquals(a.tenant, b.tenant)

export { memoryAccess }

const cancelId = operation('cancel-control')

export async function requestCancel(
  journal: AgentJournal<string>,
  run: Run,
  control: AgentOperationId = cancelId,
) {
  const saved = await journal.control({
    ...run.access,
    execution: run.execution,
    operation: control,
    command: { kind: 'cancel', reason: evidence('cancel') },
  })
  if ('failure' in saved) return saved
  return journal.recordControl({
    ...run.access,
    execution: run.execution,
    operation: operation(`${control}-intent`),
    target: control,
    stage: 'intent-established',
    state: 'reached',
    source: evidence('intent'),
  })
}

export const read = async (loops: AgentLoopJournal<string>, run: Run): Promise<LoopRecordRead> =>
  ok(await loops.loadLoop({ ...run.access, execution: run.execution }))

/** The loop ends cancelled under the control: one append, as the engine writes it once the cancel stands. */
export async function endCancelled(
  loops: AgentLoopJournal<string>,
  run: Run,
  as: SessionAccess<string> = run.access,
  control: AgentOperationId = cancelId,
  left: readonly LoopRecordEntry[] = [],
) {
  const current = await read(loops, run)
  return loops.appendLoop({
    ...as,
    execution: run.execution,
    operation: operation('cancel-end'),
    authority: run.authority,
    expected: current.revision,
    append: [
      { kind: 'cancelled', control },
      ...left,
      { kind: 'finished', standing: NO_STANDING, outcome: { kind: 'cancelled' } },
    ],
    events: [],
    effects: [],
    caller: { kind: 'none' },
  })
}
