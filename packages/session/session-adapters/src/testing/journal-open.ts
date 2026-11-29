import type {
  AcceptedInput,
  AgentJournal,
  AgentOperationId,
  Authority,
  DurableEvidence,
  Failure,
  InputBatch,
  InvokeRuntimeContext,
  LoopJournalOpen,
  OriginalInputAcceptance,
  StepId,
} from '@omne-harness/agent-contract'
import { blobOf, type Blob } from '../journal/decide.ts'
import { refOf, type FactBody } from '../journal/facts.ts'
import { copy, invalid, sameValue } from './journal-handoff-checks.ts'
import { emptyFinishing } from './journal-finishing.ts'
import { revisionOf } from './journal-values.ts'
import type { ExecutionProgress, HandoffRecord, MemoryExecution } from './journal.ts'

type Originals = readonly OriginalInputAcceptance[]

/** The writes that bring the grant an execution was opened or attached under. */
export const GRANTING: ReadonlySet<string> = new Set(['open', 'openLoop', 'attach'])

export function grantOf<P>(
  input: Parameters<AgentJournal<P>['open' | 'attach']>[0] | LoopJournalOpen<P>,
): DurableEvidence | null {
  return 'runtime' in input ? input.runtime.grant : input.grant
}

export const initialInputs = (originals: Originals): AcceptedInput[] =>
  originals.map(({ entry }) => (entry.kind === 'invoke' ? entry.initial : entry.value))

/** Why the originals are not the batch of one invoke under this runtime; undefined when they are. */
export function openRefusal(
  originals: Originals,
  runtime: Pick<InvokeRuntimeContext, 'scope' | 'definition'>,
): Failure | undefined {
  const ids = initialInputs(originals).map(value => value.id)
  if (new Set(ids).size !== ids.length) return invalid('originals', 'an input appears twice')
  for (const { entry, outcome } of originals) {
    if (entry.kind !== 'invoke') return invalid('originals.entry', 'not an invoke')
    const origin = outcome.origin
    if (
      origin?.kind === 'invoke' &&
      (!sameValue(origin.scope, runtime.scope) || !sameValue(origin.definition, runtime.definition))
    )
      return invalid('runtime', 'not the scope and definition of the invoke origin')
  }
  return undefined
}

export const openedFacts = (originals: Originals): FactBody[] =>
  originals.flatMap(({ entry, handoff, outcome }): FactBody[] => {
    const value = entry.kind === 'invoke' ? entry.initial : entry.value
    return [
      {
        kind: 'input.accepted',
        input: value.id,
        entry: handoff.entry,
        message: refOf(value.content),
        source: value.source,
        priority: value.priority,
        watermark: outcome.record,
      },
      {
        kind: 'handoff.resolved',
        handoff,
        resolution: 'recorded',
        outcome: refOf(outcome),
        history: outcome.record,
      },
    ]
  })

export const openedBlobs = (originals: Originals): Blob[] => [
  ...initialInputs(originals).map(value => blobOf(value.content)),
  ...originals.map(({ outcome }) => blobOf(outcome)),
]

export const stepBegun = (step: StepId, { id, watermark }: InputBatch): FactBody => ({
  kind: 'step.begun',
  step,
  batch: { id, watermark: copy(watermark) },
})

export function inputHandoff(
  acceptance: OriginalInputAcceptance,
  operation: AgentOperationId,
  revision: number,
): HandoffRecord {
  return {
    handoff: copy(acceptance.handoff),
    request: copy(acceptance.outcome.request),
    prepared: null,
    resolution: { kind: 'recorded', outcome: copy(acceptance.outcome) },
    history: { kind: 'committed', operation, revision: revisionOf(revision) },
    retirement: null,
  }
}

/** The execution an open writes: attached once, holding its initial inputs, nothing else yet. */
export function openedExecution<P>(
  input: Parameters<AgentJournal<P>['open']>[0] | LoopJournalOpen<P>,
  authority: Authority,
  revision: number,
  serial: number,
  progress: ExecutionProgress,
  admissionLedger: MemoryExecution['admissionLedger'],
): MemoryExecution {
  const initial = initialInputs(input.originals)
  return {
    id: input.execution,
    tenant: input.tenant,
    revision,
    state: { kind: 'advancing' },
    ...progress,
    attachments: [
      {
        authority,
        grant: input.runtime.grant,
        status: 'active',
        handoff: null,
        handoffRevision: 0,
      },
    ],
    inputs: initial.map(value => copy(value)),
    inputRevisions: new Map(initial.map(value => [value.id, revision])),
    events: [],
    retainedFrom: 1,
    acknowledged: 0,
    acknowledgedAt: 0,
    controls: [],
    results: [],
    resultRevisions: new Map(),
    effects: [],
    observations: [],
    stageReceipts: new Map(),
    observed: new Map(),
    admissions: [],
    admissionLedger,
    entries: [],
    deliveries: new Map(),
    handoffs: input.originals.map(acceptance =>
      inputHandoff(acceptance, input.operation, revision),
    ),
    custodyAttempts: new Map(),
    finishing: emptyFinishing(),
    serial,
  }
}
