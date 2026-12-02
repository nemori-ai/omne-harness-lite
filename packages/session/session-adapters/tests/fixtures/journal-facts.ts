import {
  decodeActionId,
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeConsumptionId,
  decodeExecutionAttachmentId,
  decodeInputBatchId,
  decodeInputId,
  decodeStepId,
  type ActionId,
  type AgentExecutionId,
  type AgentOperationId,
  type Authority,
  type DurableEvidence,
  type PendingCall,
  type StepId,
} from '@omne-harness/agent-contract'
import type { ModelInvocationRef } from '@omne-harness/model-contract'
import type { ToolInvocationRef, ToolOperationId } from '@omne-harness/tool-contract'
import {
  batchBytes,
  emptySessionView,
  fold,
  holdText,
  refOf,
  type Batch,
  type FactBody,
  type HoldRef,
  type ParticipationKind,
  type PublishedBatch,
  type Ref,
} from '../../src/journal/index.ts'
import { materialHold } from '../../src/journal/facts.ts'
import { canonical } from '../../src/testing/canonical.ts'
import type { Random } from './property.ts'

function minted<T>(decoded: { ok: T } | { failure: unknown }, text: string): T {
  if ('failure' in decoded) throw new Error(`the fixture minted an invalid identity: ${text}`)
  return decoded.ok
}

export const evidence = (record: string, revision = 0): DurableEvidence => ({
  owner: 'laws',
  record,
  revision: String(revision),
  digest: `laws:${record}@${revision}`,
})

const blob = (value: unknown): Ref<never> => refOf(value) as Ref<never>

const adoption = (name: string) => ({ owner: 'laws', name, revision: '1', digest: `laws:${name}` })

export type Scene = Readonly<{
  log: readonly PublishedBatch[]
  executions: readonly AgentExecutionId[]
  rounds: ReadonlyMap<AgentExecutionId, readonly PublishedBatch[]>
  finishes: ReadonlyMap<
    AgentExecutionId,
    Readonly<{ candidate: PublishedBatch; obligations: PublishedBatch; ended: PublishedBatch }>
  >
}>

export type SceneOptions = Readonly<{
  executions?: 1 | 2
  rounds?: number
  finish?: boolean
  interleave?: boolean
}>

type Builder = {
  execution: AgentExecutionId
  ops: number
  gen: number
  attachment: number
  step: number
  action: number
  consumption: number
  admissions: number
  events: number
  authority: Authority
  batches: Batch[]
  intends: Batch[]
  finish: { candidate: Batch; obligations: Batch; ended: Batch } | null
  obligations: string[]
  held: HoldRef[]
}

// The holds an execution recorded before loop records wrote beside a cursor move: the action, the
// consumption and the request each waiting call was fixed on, until Tool accepted that request.
function heldBy(calls: readonly PendingCall[]): HoldRef[] {
  const unaccepted = calls.filter(
    call =>
      !(
        call.kind === 'tool' &&
        call.association === 'associated' &&
        call.acceptance === 'accepted'
      ),
  )
  const named = (kind: HoldRef[0], ids: readonly string[]): HoldRef[] =>
    [...new Set(ids)].map(id => [kind, id])
  return [
    ...named(
      'action',
      calls.map(call => call.action),
    ),
    ...named(
      'consumption',
      calls.map(call => call.consumption),
    ),
    ...named(
      'material',
      unaccepted.map(call => materialHold(canonical(call.fixed))),
    ),
  ]
}

function holdsOf(builder: Builder, step: StepId, calls: readonly PendingCall[]): FactBody[] {
  const next = heldBy(calls)
  const wanted = new Set(next.map(holdText))
  const had = new Set(builder.held.map(holdText))
  const held = next.filter(ref => !had.has(holdText(ref)))
  const released = builder.held.filter(ref => !wanted.has(holdText(ref)))
  builder.held = next
  return held.length + released.length === 0 ? [] : [{ kind: 'hold.changed', step, held, released }]
}

function authorityOf(builder: Builder): Authority {
  const text = `${builder.execution}/attachment/${builder.attachment}`
  return {
    execution: builder.execution,
    executionAttachment: minted(decodeExecutionAttachmentId(text), text),
    instance: minted(decodeAgentInstanceId(`instance-${builder.gen}`), 'instance'),
    generation: String(builder.gen),
    source: evidence(`${builder.execution}/grant/${builder.gen}`),
  }
}

function op(builder: Builder, what: string): AgentOperationId {
  builder.ops += 1
  const text = `${builder.execution}/op/${builder.ops}/${what}`
  return minted(decodeAgentOperationId(text), text)
}

function stepOf(builder: Builder): StepId {
  return minted(decodeStepId(`${builder.execution}/step/${builder.step}`), 'step')
}

function actionOf(builder: Builder, ordinal: number): ActionId {
  return minted(decodeActionId(`${builder.execution}/action/${ordinal}`), 'action')
}

function batch(
  builder: Builder,
  what: string,
  facts: readonly FactBody[],
  kinds: readonly ParticipationKind[] = [],
): Batch {
  const operation = op(builder, what)
  const value: Batch = {
    execution: builder.execution,
    envelope: {
      op: operation,
      digest: refOf({ what, facts }).digest,
      rev: 0,
      gen: String(builder.gen),
      kinds,
    },
    facts,
  }
  builder.batches.push(value)
  return value
}

function openBatches(builder: Builder, rng: Random): void {
  const input = minted(decodeInputId(`${builder.execution}/input/0`), 'input')
  const entry = op(builder, 'entry')
  const handoff = { kind: 'input' as const, execution: builder.execution, entry, input }
  batch(builder, 'open', [
    {
      kind: 'exec.opened',
      definition: adoption('definition'),
      schema: adoption('checkpoint'),
      instance: builder.authority.instance,
      scope: evidence(`${builder.execution}/scope`),
      coordination: rng.chance(1, 2) ? 'standalone' : 'coordinated',
    },
    {
      kind: 'exec.attached',
      authority: builder.authority,
      grant: evidence(`${builder.execution}/grant/1`),
      basis: { kind: 'open' },
    },
    {
      kind: 'input.accepted',
      input,
      entry,
      message: blob({ role: 'user', content: 'hello' }),
      source: evidence(`${builder.execution}/input/0/source`),
      priority: 'ordinary',
      watermark: evidence(`${builder.execution}/watermark/0`),
    },
    {
      kind: 'handoff.resolved',
      handoff,
      resolution: 'recorded',
      outcome: blob({ decision: 'prepared', message: { role: 'user', content: 'hello' } }),
      history: evidence(`${builder.execution}/history/0`),
    },
    {
      kind: 'cursor.moved',
      step: stepOf(builder),
      members: {
        position: 'I0',
        step: stepOf(builder),
        inputBatch: null,
        state: 'advancing',
        calls: blob([]),
        passages: blob([]),
      },
    },
  ])
}

function roundBatches(builder: Builder, rng: Random): void {
  builder.step += 1
  const step = stepOf(builder)
  builder.action += 1
  const modelAction = actionOf(builder, builder.action)
  builder.consumption += 1
  const modelConsumption = minted(
    decodeConsumptionId(`${builder.execution}/consumption/${builder.consumption}`),
    'consumption',
  )
  const reference = `model:${builder.execution}:${builder.step}` as ModelInvocationRef
  const pending: PendingCall = {
    kind: 'model',
    action: modelAction,
    consumption: modelConsumption,
    position: { owner: 'agent', work: builder.execution, position: step, purpose: 'main' },
    fixed: evidence(`${builder.execution}/fixed/${builder.step}`),
    reference,
    purpose: 'main',
  }
  // As the Journal writes it: the batch a step takes is the cursor's batch in the same commit.
  const taken = minted(decodeInputBatchId(`${builder.execution}/batch/1-1`), 'batch')
  const intend = batch(builder, 'intend', [
    {
      kind: 'step.begun',
      step,
      batch: {
        id: taken,
        watermark: evidence(`${builder.execution}/watermark/${builder.step}`),
      },
    },
    {
      kind: 'request.adopted',
      step,
      attempt: 0,
      reference,
      fixed: pending.fixed,
      schema: adoption('request-record'),
      record: blob({ large: 'x'.repeat(4000) }),
      coverage: evidence(`${builder.execution}/coverage/${builder.step}`),
    },
    {
      kind: 'call.intended',
      action: modelAction,
      step,
      pending,
      authority: builder.authority,
      request: null,
    },
    {
      kind: 'cursor.moved',
      step,
      members: { position: 'M0', step, inputBatch: taken, calls: blob([pending]) },
    },
    ...holdsOf(builder, step, [pending]),
  ])
  builder.intends.push(intend)
  if (rng.chance(1, 4))
    batch(builder, 'voided-retry', [
      {
        kind: 'intent.voided',
        intent: 'model',
        step,
        attempt: 0,
        action: modelAction,
        reference,
        consumption: modelConsumption,
        cause: 'not-accepted',
        basis: evidence(`${builder.execution}/not-accepted/${builder.step}`),
      },
      {
        kind: 'request.adopted',
        step,
        attempt: 1,
        reference: `${reference}:1` as ModelInvocationRef,
        fixed: pending.fixed,
        schema: adoption('request-record'),
        record: blob({ large: 'y'.repeat(4000) }),
        coverage: null,
      },
    ])
  if (rng.chance(1, 3))
    batch(builder, 'recognize', [
      {
        kind: 'op.recognized',
        target: intend.envelope.op,
        at: { pub: 0, digest: '', revision: 0 },
      },
    ])
  batch(builder, 'receive', [
    {
      kind: 'result.received',
      consumption: modelConsumption,
      delivery: `delivery/${builder.step}`,
      result: {
        producer: 'model',
        call: `call-${builder.step}`,
        version: '1',
        delivery: `delivery/${builder.step}`,
        source: evidence(`${builder.execution}/result/${builder.step}`),
      },
      consumer: pending.position,
      custody: blob({ role: 'assistant', content: 'z'.repeat(rng.int(20_000)) }),
      saved: evidence(`${builder.execution}/saved/${builder.step}`),
      material: null,
    },
    obligation(builder, `call/${builder.step}`, 'call'),
  ])
  builder.admissions += 1
  const judge: FactBody[] = [
    {
      kind: 'reply.judged',
      sequence: builder.admissions,
      fact: {
        step,
        action: modelAction,
        call: `call-${builder.step}` as never,
        resultVersion: '1',
        decision: rng.chance(5, 6) ? 'admitted' : 'rejected',
        source: evidence(`${builder.execution}/admission/${builder.step}`),
      },
      basis: evidence(`${builder.execution}/prefix/${builder.admissions}`),
      publication: evidence(`${builder.execution}/publication/${builder.admissions}`),
      message: blob({ role: 'assistant', content: 'reply' }),
      source: evidence(`${builder.execution}/message/${builder.step}`),
      history: evidence(`${builder.execution}/history/${builder.step}`),
    },
    {
      kind: 'result.handled',
      consumption: modelConsumption,
      result: {
        producer: 'model',
        call: `call-${builder.step}`,
        version: '1',
        delivery: `delivery/${builder.step}`,
        source: evidence(`${builder.execution}/result/${builder.step}`),
      },
      stage: 'processed',
      evidence: evidence(`${builder.execution}/processed/${builder.step}`),
      step: stepOf(builder),
    },
  ]
  const tool = rng.chance(2, 3)
  if (tool) builder.action += 1
  judge.push({ kind: 'cursor.moved', step, members: { position: tool ? 'A2' : 'Ja' } })
  batch(builder, 'judge', judge, ['message'])
  if (tool) {
    const toolAction = actionOf(builder, builder.action)
    builder.consumption += 1
    const toolConsumption = minted(
      decodeConsumptionId(`${builder.execution}/consumption/${builder.consumption}`),
      'consumption',
    )
    const toolPending: PendingCall = {
      kind: 'tool',
      purpose: 'action',
      association: 'intent',
      action: toolAction,
      consumption: toolConsumption,
      position: { owner: 'agent', work: builder.execution, position: step, purpose: 'action' },
      fixed: evidence(`${builder.execution}/tool-fixed/${builder.step}`),
    }
    batch(builder, 'tool-intend', [
      {
        kind: 'call.intended',
        action: toolAction,
        step,
        pending: toolPending,
        authority: builder.authority,
        request: blob({ tool: 'read', arguments: { path: 'x' } }),
      },
      { kind: 'cursor.moved', step, members: { position: 'X2', calls: blob([toolPending]) } },
      ...holdsOf(builder, step, [toolPending]),
    ])
    batch(builder, 'fence', [
      {
        kind: 'fence.started',
        operation: `tool-op-${builder.execution}-${builder.step}` as ToolOperationId,
        guard: {
          owner: 'agent',
          resource: `${builder.execution}/guard`,
          revision: String(builder.step),
          evidence: evidence(`${builder.execution}/guard/${builder.step}`),
        },
        fence: evidence(`${builder.execution}/fence/${builder.step}`),
      },
    ])
    if (rng.chance(1, 3)) batch(builder, 'commit-unchanged', [])
    if (rng.chance(1, 4)) {
      const control = op(builder, 'control')
      batch(builder, 'control', [
        {
          kind: 'control.stage',
          control,
          command: {
            kind: 'interrupt-tool',
            call: `tool-call-${builder.step}` as never,
            reason: evidence(`${builder.execution}/interrupt/${builder.step}`),
          },
          modelInvocation: null,
          toolInvocation: `tool:${builder.execution}:${builder.step}` as ToolInvocationRef,
          toolOperation: null,
          stage: 'accepted',
          state: 'reached',
          source: evidence(`${builder.execution}/control/${builder.step}`),
          step: null,
        },
      ])
      batch(builder, 'record-control', [
        {
          kind: 'control.stage',
          control,
          command: {
            kind: 'interrupt-tool',
            call: `tool-call-${builder.step}` as never,
            reason: evidence(`${builder.execution}/interrupt/${builder.step}`),
          },
          modelInvocation: null,
          toolInvocation: `tool:${builder.execution}:${builder.step}` as ToolInvocationRef,
          toolOperation: null,
          step: null,
          stage: 'producer-confirmed',
          state: rng.chance(1, 2) ? 'reached' : 'unresolved',
          source: evidence(`${builder.execution}/confirmed/${builder.step}`),
        },
      ])
    }
    if (rng.chance(1, 3))
      batch(builder, 'wait', [
        {
          kind: 'wait.entered',
          step,
          waits: blob([{ kind: 'producer', pending: { ...toolPending } }]),
        },
        { kind: 'cursor.moved', step, members: { state: 'waiting', position: 'W0' } },
      ])
    batch(builder, 'tool-receive', [
      {
        kind: 'result.received',
        consumption: toolConsumption,
        delivery: `tool-delivery/${builder.step}`,
        result: {
          producer: 'tool',
          call: `tool-call-${builder.step}`,
          version: '1',
          delivery: `tool-delivery/${builder.step}`,
          source: evidence(`${builder.execution}/tool-result/${builder.step}`),
        },
        consumer: toolPending.position,
        custody: blob({ role: 'tool', content: 'w'.repeat(rng.int(50_000)) }),
        saved: evidence(`${builder.execution}/tool-saved/${builder.step}`),
        material: null,
      },
      obligation(builder, `tool-call/${builder.step}`, 'call'),
    ])
    batch(
      builder,
      'tool-consumed',
      [
        {
          kind: 'result.handled',
          consumption: toolConsumption,
          result: {
            producer: 'tool',
            call: `tool-call-${builder.step}`,
            version: '1',
            delivery: `tool-delivery/${builder.step}`,
            source: evidence(`${builder.execution}/tool-result/${builder.step}`),
          },
          stage: 'processed',
          evidence: evidence(`${builder.execution}/tool-processed/${builder.step}`),
          step: stepOf(builder),
        },
        { kind: 'cursor.moved', step, members: { position: 'T5', state: 'advancing' } },
      ],
      ['processed'],
    )
  }
  if (rng.chance(1, 6)) {
    batch(builder, 'ack', [{ kind: 'ack.through', sequence: builder.step }])
  }
  if (rng.chance(1, 6)) {
    builder.gen += 1
    builder.attachment += 1
    builder.authority = authorityOf(builder)
    const stale = op(builder, 'stale')
    batch(builder, 'recover', [
      {
        kind: 'exec.attached',
        authority: builder.authority,
        grant: evidence(`${builder.execution}/grant/${builder.gen}`),
        basis: {
          kind: 'recovery',
          recovery: evidence(`${builder.execution}/recovery/${builder.gen}`),
          takeover: evidence(`${builder.execution}/takeover/${builder.gen}`),
        },
      },
      {
        kind: 'op.excluded',
        operation: stale,
        reason: 'fence',
        evidence: evidence(`${builder.execution}/fence-old/${builder.gen}`),
        predecessor: null,
      },
    ])
  }
}

function obligation(builder: Builder, id: string, category: string): FactBody {
  builder.obligations.push(id)
  return {
    kind: 'finish.obligation',
    id: `${builder.execution}/${id}`,
    category,
    item: blob({ obligation: id, detail: 'd'.repeat(6000) }),
    settled: false,
  }
}

function finishBatches(builder: Builder): void {
  const step = stepOf(builder)
  const candidate = op(builder, 'candidate')
  const candidateBatch = batch(builder, 'candidate', [
    {
      kind: 'finish.candidate',
      candidate,
      claim: {
        origin: evidence(`${builder.execution}/origin`),
        conclusion: { kind: 'complete' },
        failure: null,
        inputWatermark: evidence(`${builder.execution}/watermark/${builder.step}`),
        conditions: evidence(`${builder.execution}/conditions`),
      },
      cursor: blob({ position: 'F1', step }),
      route: evidence(`${builder.execution}/route/${candidate}`),
      path: blob({ kind: 'author', candidate }),
      supersedes: null,
    },
    { kind: 'cursor.moved', step, members: { state: 'settling', position: 'F1' } },
  ])
  const obligations = batch(builder, 'obligations', [
    {
      kind: 'finish.obligations',
      candidate,
      list: 1,
      count: builder.obligations.length,
      evidence: evidence(`${builder.execution}/obligations/${candidate}`),
      coverage: blob({ coverage: candidate }),
      listed: blob(builder.obligations),
    },
  ])
  const ended = batch(builder, 'ended', [
    {
      kind: 'finish.ended',
      candidate,
      conclusion: { kind: 'complete' },
      disposition: evidence(`${builder.execution}/disposition`),
    },
  ])
  builder.finish = { candidate: candidateBatch, obligations, ended }
}

export function scene(rng: Random, options: SceneOptions = {}): Scene {
  const count = options.executions ?? (rng.chance(1, 2) ? 1 : 2)
  const builders: Builder[] = []
  for (let index = 1; index <= count; index += 1) {
    const execution = minted(decodeAgentExecutionId(`exec-${index}`), 'execution')
    const builder: Builder = {
      execution,
      ops: 0,
      gen: 1,
      attachment: 1,
      step: 0,
      action: 0,
      consumption: 0,
      admissions: 0,
      events: 0,
      authority: null as never,
      batches: [],
      intends: [],
      finish: null,
      obligations: [],
      held: [],
    }
    builder.authority = authorityOf(builder)
    openBatches(builder, rng)
    const rounds = options.rounds ?? 1 + rng.int(6)
    for (let round = 0; round < rounds; round += 1) roundBatches(builder, rng)
    if (options.finish ?? rng.chance(1, 2)) finishBatches(builder)
    builders.push(builder)
  }
  const interleave = options.interleave ?? rng.chance(1, 2)
  const ordered: Batch[] = []
  if (interleave && builders.length > 1) {
    const cursors = builders.map(() => 0)
    while (cursors.some((at, index) => at < builders[index]!.batches.length)) {
      const open = cursors
        .map((at, index) => (at < builders[index]!.batches.length ? index : -1))
        .filter(index => index >= 0)
      const index = rng.pick(open)
      const at = cursors[index]!
      ordered.push(builders[index]!.batches[at]!)
      cursors[index] = at + 1
    }
  } else for (const builder of builders) ordered.push(...builder.batches)
  const log: PublishedBatch[] = []
  let view = emptySessionView()
  // A recognition names the batch it recognizes, known once that batch is published.
  const stamps = new Map<string, Readonly<{ pub: number; digest: string; revision: number }>>()
  for (const [index, value] of ordered.entries()) {
    const facts = value.facts.map(fact =>
      fact.kind === 'op.recognized' ? { ...fact, at: stamps.get(fact.target)! } : fact,
    )
    const draft = { ...value, facts, pub: index + 1 }
    view = fold(view, draft)
    const rev = view.executions.get(value.execution)!.revision
    stamps.set(value.envelope.op, { pub: draft.pub, digest: value.envelope.digest, revision: rev })
    log.push({ ...draft, envelope: { ...draft.envelope, rev } })
  }
  const byOp = new Map(log.map(item => [item.envelope.op, item]))
  const published = (value: Batch): PublishedBatch => byOp.get(value.envelope.op)!
  return {
    log,
    executions: builders.map(builder => builder.execution),
    rounds: new Map(builders.map(builder => [builder.execution, builder.intends.map(published)])),
    finishes: new Map(
      builders
        .filter(builder => builder.finish !== null)
        .map(builder => [
          builder.execution,
          {
            candidate: published(builder.finish!.candidate),
            obligations: published(builder.finish!.obligations),
            ended: published(builder.finish!.ended),
          },
        ]),
    ),
  }
}

export const bytesOfBatches = (batches: readonly Batch[]): number =>
  batches.reduce((sum, item) => sum + batchBytes(item), 0)
