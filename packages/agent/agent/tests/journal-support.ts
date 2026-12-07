import {
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeConsumptionId,
  decodeInputId,
  decodePassageId,
  decodeExecutionAttachmentId,
  type AcceptedInput,
  type Adoption,
  type AgentExecutionId,
  type AgentInstanceId,
  type AgentJournal,
  type AgentJournalEntries,
  type AgentJournalEntry,
  type AgentOperationId,
  type Authority,
  type CommandReceipt,
  type DurableEvidence,
  type HandoffOutcome,
  type InvokeRuntimeContext,
  type JournalSubmitLineage,
  type OriginalInputAcceptance,
  type PendingCall,
  type ProducedResult,
} from '@omne-harness/agent-contract'
import type {
  MemoryAgentJournal,
  MemoryExecutionView,
  MemorySeed,
} from '@omne-harness/agent/testing'
import { judgeMessage, type Message } from '@omne-harness/message'
import { decodeModelCallId } from '@omne-harness/model-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { testingTenant } from '@omne-harness/tool-contract/testing'

import type { AgentDefinition } from '@omne-harness/agent-contract'
import type { TableAdoptions } from '../src/testing/fixtures.ts'

export type Principal = string
export type Journal = AgentJournal<Principal>

export const tenantA = testingTenant(`org_${'0'.repeat(26)}`, `acc_${'1'.repeat(26)}`)
export const tenantB = testingTenant(`org_${'2'.repeat(26)}`, `acc_${'3'.repeat(26)}`)
export const access = { principal: 'alice', tenant: tenantA } as const
export const otherTenant = { principal: 'mallory', tenant: tenantB } as const

export function ok<T, F>(outcome: Outcome<T, F>): T {
  if ('failure' in outcome)
    throw new Error(`expected success, got ${JSON.stringify(outcome.failure)}`)
  return outcome.ok
}

export function failure<T, F>(outcome: Outcome<T, F>): F {
  if (!('failure' in outcome))
    throw new Error(`expected failure, got ${JSON.stringify(outcome.ok)}`)
  return outcome.failure
}

function decoded<T>(outcome: Outcome<T, unknown>): T {
  return ok(outcome)
}

export const execution = (text = 'exec-1'): AgentExecutionId =>
  decoded(decodeAgentExecutionId(text))
export const operation = (text: string) => decoded(decodeAgentOperationId(text))
export const instance = (text = 'instance-1') => decoded(decodeAgentInstanceId(text))
export const inputId = (text: string) => decoded(decodeInputId(text))
export const consumption = (text: string) => decoded(decodeConsumptionId(text))
export const passageId = (text: string) => decoded(decodePassageId(text))
export const attachment = (text = 'attachment-1') => decoded(decodeExecutionAttachmentId(text))
export const modelCall = (text: string) => decoded(decodeModelCallId(`mcall_${text}`))

export function evidence(record: string): DurableEvidence {
  return { owner: 'journal-test', record, revision: '1', digest: `test:${record}` }
}

export function adoption(name: string): Adoption {
  return { owner: 'journal-test', name, revision: '1', digest: `test:${name}` }
}

export function message(text: string, suffix = '01'): Message {
  const judged = judgeMessage({
    id: `msg_${'a'.repeat(22)}${suffix}`,
    role: 'user',
    blocks: [
      { kind: 'text', id: `blk_${suffix}`, visibility: { toHuman: true, toModel: true }, text },
    ],
  })
  if (!('ok' in judged)) throw new Error(`test message rejected: ${JSON.stringify(judged)}`)
  return judged.ok
}

export function acceptedInput(id: string, text = id): AcceptedInput {
  return { id: inputId(id), content: message(text), source: null, priority: 'ordinary' }
}

function preparedOutcome(
  request: Extract<HandoffOutcome['request'], { kind: 'input' }>,
  origin: HandoffOutcome['origin'],
): HandoffOutcome {
  const entry = request.entry
  const value = entry.kind === 'invoke' ? entry.initial : entry.value
  return {
    request,
    origin,
    provider: adoption('message-handoff'),
    qualification: evidence(`qualification/${entry.operation}`),
    record: evidence(`handoff/${entry.operation}`),
    decision: {
      kind: 'prepared',
      message: value.content,
      admission: evidence(`admission/${entry.operation}`),
    },
  }
}

export function runtimeContext(
  instanceId: AgentInstanceId = instance(),
  grant: DurableEvidence | null = null,
): InvokeRuntimeContext {
  return {
    instance: instanceId,
    scope: evidence('scope'),
    definition: adoption('definition'),
    grant,
  }
}

export function invokeAcceptance(
  id: AgentExecutionId,
  op: AgentOperationId,
  initial: AcceptedInput,
  runtime: InvokeRuntimeContext = runtimeContext(),
): OriginalInputAcceptance {
  const entry = { kind: 'invoke' as const, operation: op, execution: id, initial }
  const handoff = { kind: 'input' as const, execution: id, entry: op, input: initial.id }
  return {
    entry,
    handoff,
    outcome: preparedOutcome(
      {
        kind: 'input',
        reference: handoff,
        entry,
        source: { kind: 'external-input', input: initial.id },
      },
      { kind: 'invoke', ...runtime },
    ),
  }
}

export function newInput(
  id: AgentExecutionId,
  op: AgentOperationId,
  value: AcceptedInput,
): JournalSubmitLineage {
  const entry = { kind: 'submit' as const, operation: op, execution: id, value }
  const handoff = { kind: 'input' as const, execution: id, entry: op, input: value.id }
  return {
    kind: 'new-input',
    original: {
      entry,
      handoff,
      outcome: preparedOutcome(
        {
          kind: 'input',
          reference: handoff,
          entry,
          source: { kind: 'external-input', input: value.id },
        },
        {
          kind: 'submit',
          executionBinding: evidence(`binding/${id}`),
          delivery: { kind: 'durable-view' },
        },
      ),
    },
  }
}

type SubmitInput = Parameters<Journal['submit']>[0]
type PlainSubmit = Omit<SubmitInput, 'lineage'> & Readonly<{ lineage?: JournalSubmitLineage }>

export function withLineage(input: PlainSubmit): SubmitInput {
  const { lineage, ...rest } = input
  return { ...rest, lineage: lineage ?? newInput(rest.execution, rest.operation, rest.value) }
}

type PlainSeed = Omit<MemorySeed<Principal>, 'originals' | 'runtime'> &
  Readonly<{
    operation: AgentOperationId
    instance?: AgentInstanceId
    grant?: DurableEvidence | null
    initial?: readonly AcceptedInput[]
  }>

/** What Session opened: the invoke of `operation` with its initial inputs, waiting on `calls`. */
export function seedInput(input: PlainSeed): MemorySeed<Principal> {
  const { instance: instanceId, grant, initial, operation: op, ...rest } = input
  const runtime = runtimeContext(instanceId ?? instance(), grant ?? null)
  const [first, ...others] = (initial ?? [acceptedInput('input-1')]).map(one =>
    invokeAcceptance(rest.execution, op, one, runtime),
  )
  if (first === undefined) throw new Error('a seeded execution needs an initial input')
  return { ...rest, originals: [first, ...others], runtime }
}

export function producedResult(call: string, version = 'v1'): ProducedResult {
  return {
    producer: { kind: 'model', call: modelCall(call) },
    version,
    delivery: null,
    source: evidence(`result/${call}/${version}`),
  }
}

export type Opened = Readonly<{
  execution: AgentExecutionId
  receipt: CommandReceipt
  authority: Authority
}>

export function seed(
  journal: MemoryAgentJournal<Principal>,
  id = 'exec-1',
  initial = 'input-1',
  calls: readonly PendingCall[] = [],
): Opened {
  const seeded = journal.seed(
    seedInput({
      ...access,
      execution: execution(id),
      operation: operation(`open-${id}`),
      initial: [acceptedInput(initial)],
      calls,
    }),
  )
  return { execution: execution(id), ...seeded }
}

export async function entriesOf<P>(
  entries: AgentJournalEntries<P>,
  input: Readonly<{
    principal: P
    tenant: Parameters<AgentJournalEntries<P>['read']>[0]['tenant']
  }> &
    Readonly<{ execution: AgentExecutionId }>,
): Promise<readonly AgentJournalEntry[]> {
  const found: AgentJournalEntry[] = []
  let after: string | null = null
  for (;;) {
    const page = await entries.read({ ...input, after, limit: 50 })
    if ('failure' in page) throw new Error(`entries read failed: ${JSON.stringify(page.failure)}`)
    found.push(...page.ok.items.map(item => item.entry))
    if (page.ok.caughtUp) return found
    after = page.ok.next
  }
}

export type ViewWithEntries = MemoryExecutionView &
  Readonly<{ entries: readonly AgentJournalEntry[] }>

/** The test view of a seeded execution, with every entry the access reads of it. */
export async function viewWithEntries(
  journal: MemoryAgentJournal<Principal>,
  input: Readonly<{ principal: Principal; tenant: typeof tenantA; execution: AgentExecutionId }>,
): Promise<ViewWithEntries> {
  const found = journal.view(input.execution, input.tenant)
  if (found === undefined) throw new Error(`the execution ${input.execution} is not seeded`)
  return { ...found, entries: await entriesOf(journal.provider.entries, input) }
}

/** Every adoption resolves to a definition that references nothing and writes nothing about loops. */
export function adoptsBare(controls: Readonly<{ adoptions: TableAdoptions<Principal> }>): void {
  const definition: AgentDefinition = {
    category: 'AgentDefinition',
    name: 'bare',
    type: 'non-master',
    summary: 'A definition for the opening of an execution.',
    references: [],
    attributes: [],
  }
  controls.adoptions.resolve.always(async () => succeed({ definition, extensions: [] }))
}
