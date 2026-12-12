import { contextEpochOf } from '../../src/cordis/history-epoch.ts'
import {
  compactionGeneration,
  decodeActionId,
  decodeCompactionTaskId,
  decodeConsumptionId,
  decodeStepId,
  NEEDS_COMPACTION,
  type AgentReceivedCommits,
  type DurableEvidence,
  type LoopRecordEntry,
  type NeededCompaction,
  type PendingHandoff,
  type PreparedCompactionCommit,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { Message } from '@omne-harness/message'
import type { SessionAccess, SessionHistory } from '@omne-harness/session-contract'
import { evidence, ok, operation } from './common-journal.ts'
import { append, commitOf, nextCall, read, type LoopScene } from './loop-writes.ts'

export const compactionFixtureTask = {
  authority: 'test',
  task: ok(decodeCompactionTaskId('task-1')),
  requestDigest: 'request:1',
}
export const compactionFixtureGeneration = compactionGeneration(compactionFixtureTask)

type CompactionScene = LoopScene & {
  access: SessionAccess<string>
  view: LoopScene['view'] & Readonly<{ received: AgentReceivedCommits<string, ContentBlock> }>
  history: SessionHistory<string>
}
const SCHEMA = { owner: 'test', name: 'compaction-input', revision: '1', digest: 'test:input' }
const PROVIDER = { owner: 'test', name: 'message-handoff', revision: '1', digest: 'test:handoff' }

/**
 * Runs a loop execution that took its inputs to the commit that adopts a compaction: the model call
 * that needed it, the compact call with its task, the result received and kept in custody, and the
 * transition's hand-off prepared. `write` is the append that adopts it, for the caller to make.
 */
export async function retainedCompaction(
  s: CompactionScene,
  message: Message,
  admission: DurableEvidence = evidence('admitted-summary'),
) {
  if (message.role !== 'compaction') throw new Error('expected compaction')
  const preparation = ok(decodeActionId('compact'))
  const task = compactionFixtureTask
  const consumption = ok(decodeConsumptionId('compaction-consumption'))
  const result = { version: '1', evidence: evidence('provider-result'), digest: 'result:1' }
  const consumer = { owner: 'agent', work: s.execution, position: 'prepare', purpose: 'main' }
  const produced = {
    producer: { kind: 'compaction' as const, task },
    version: result.version,
    delivery: null,
    source: result.evidence,
  }
  const input = { source: evidence('frozen-input'), schema: SCHEMA, digest: 'input:1' }
  const needed: NeededCompaction = {
    id: preparation,
    purpose: 'main',
    position: consumer,
    source: evidence('original'),
    state: { kind: 'null' },
    schema: SCHEMA,
    kind: 'needs-compaction',
    calledFor: 'budget',
    input,
    original: { input: evidence('original'), alterations: [], beforeModelCall: null },
  } as NeededCompaction
  const model = nextCall(await read(s))
  const compact = model + 1
  const modelTarget = { kind: 'model' as const, action: ok(decodeActionId('compaction-model')) }
  const target = { kind: 'compact' as const, action: ok(decodeActionId('compaction-action')) }
  const reason = 'the request needs compaction'
  const prepared: LoopRecordEntry[] = [
    { kind: 'asked', call: model, target: modelTarget, request: null },
    { kind: 'blocked', call: model, target: modelTarget, by: NEEDS_COMPACTION, reason },
    { kind: 'compaction-needed', call: model, preparation: needed },
    { kind: 'fed', call: model, answer: { kind: 'inline', value: { ok: false } } },
    { kind: 'asked', call: compact, target, request: null },
    { kind: 'issued', call: compact, target },
    { kind: 'compacting', call: compact, task: { task, consumption, consumer } },
  ]
  ok(await append(s, 'prepare-compaction', { append: prepared }))
  const retained = ok(
    await s.view.received.commit({
      ...s.access,
      execution: s.execution,
      operation: operation('receive-compaction'),
      entry: {
        kind: 'received',
        consumer,
        consumption,
        delivery: { producer: 'compaction', key: { kind: 'result', task, result } },
      },
      material: { kind: 'compaction', result: produced, outcome: { kind: 'completed', message } },
    }),
  )
  if (retained.kind !== 'committed') throw new Error('result retention expected')
  const received = retained.value.entry.material
  const receipt = ok(
    await s.view.journal.recordResult({
      ...s.access,
      execution: s.execution,
      operation: operation('retain-compaction'),
      result: produced,
      consumption,
      transfer: { kind: 'custody', result: produced, consumption, retained: received },
      release: { kind: 'confirmed', receipt: evidence('provider-release') },
    }),
  )
  const view = ok(
    await s.history.readModelView({ ...s.access, basis: null, after: null, pageBytes: 1 }),
  )
  if (view.kind !== 'page') throw new Error('current model view expected')
  const epoch = contextEpochOf(view.basis.epoch)
  if (epoch === undefined) throw new Error('fixture epoch')
  const value: PreparedCompactionCommit = {
    preparation,
    task,
    consumption,
    result,
    received,
    message,
    history: input.source,
    epoch,
    admission: evidence('budget'),
  }
  const before = await read(s)
  const request: PendingHandoff = {
    kind: 'execution',
    reference: { kind: 'execution', execution: s.execution, operation: operation('compaction-h') },
    predecessor: before.revision,
    position: { step: ok(decodeStepId('loop-step-compact')), node: 'loop', slot: 'compaction' },
    source: { kind: 'context-transition', transition: value },
    candidate: message,
    originalAdvance: before.executionAttachment ?? (null as never),
    predecessorHandoff: null,
  }
  ok(await append(s, 'compaction-prepare', { append: [], handoff: { kind: 'prepare', request } }))
  const transition = evidence('compaction-record')
  const outcome = {
    request,
    origin: null,
    provider: PROVIDER,
    qualification: evidence('compaction-qualification'),
    record: transition,
    decision: { kind: 'prepared' as const, message, admission },
  }
  const write = await commitOf(s, 'compact', {
    append: [
      { kind: 'compacted', call: compact, transition },
      { kind: 'fed', call: compact, answer: { kind: 'inline', value: { ok: true } } },
    ],
    handoff: { kind: 'resolve', outcome },
    events: [{ kind: 'message', message, source: admission }],
    caller: { kind: 'context-transition', value, admission },
  })
  return { receipt, value, write }
}
