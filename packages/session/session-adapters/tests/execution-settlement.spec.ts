import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  decodeActionId,
  decodeAgentExecutionId,
  type AgentJournal,
  type AgentOperationId,
  type AgentReceivedCommits,
  type LoopFailure,
  type Material,
  type ModelReceptionTargets,
  type PendingCall,
  type ProducedResult,
  type ReceivedEntry,
  type ToolReceptionTargets,
} from '@omne-harness/agent-contract'
import { sampleReceivedModelResult, NO_STANDING } from '@omne-harness/agent-contract/testing'
import {
  agentModelReceptionTargetsKey,
  agentReceivedCommitsKey,
  agentToolReceptionTargetsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  Consumption,
  ConsumptionId,
  SessionLogCommitObservation,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import type { SessionExecutionLog } from '@omne-harness/session-cordis-contract'
import { sessionExecutionLogKey } from '@omne-harness/session-cordis-contract/cordis'
import { evidence, operationId } from '@omne-harness/session-contract/testing'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import { resolveToolInvocationRef } from '@omne-harness/tool-contract'
import { createSessionJournalInterpretationPlugin } from '../src/cordis/journal-interpretation.ts'
import { createSessionModelLogConsumptionPlugin } from '../src/cordis/model-log-consumption.ts'
import { receivedAll } from '../src/cordis/received-all.ts'
import { createSessionToolLogConsumptionPlugin } from '../src/cordis/tool-log-consumption.ts'
import { LOOP_ADOPTION, ok, operation } from './fixtures/common-journal.ts'
import {
  append,
  callOf,
  handOver,
  issue,
  takeLoop,
  type LoopScene,
} from './fixtures/loop-writes.ts'
import { failRun } from './fixtures/progression.ts'
import {
  cannotFit,
  endOpened,
  endWithFailure,
  nodeFailed,
  nodeFailedDisclosed,
  noReplyThrottled,
  noReplyWithFault,
  refusedByModel,
} from './fixtures/finish.ts'
import {
  cordisScene,
  handed,
  nextRun,
  sqlScene,
  type CordisSceneOptions,
  type SqlScene,
} from './fixtures/sql-scene.ts'
import { refsIn } from '../src/cordis/content-refs.ts'
import { heldBook } from '../src/cordis/journal-books.ts'
import { blobRowDigest } from '../src/cordis/journal-batch.ts'
import { materialOf as modelMaterialOf } from './fixtures/model-delivery.ts'
import { toolCall } from './fixtures/tool-call.ts'
import {
  materialOf as toolMaterialOf,
  outcomeMaterial,
  placeholderEntry,
  placeholderMaterial,
  reader,
  resultEntry,
} from './fixtures/tool-delivery.ts'

const scenes: SqlScene[] = []
const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  for (const s of scenes.splice(0)) await s.close()
})

type Head = Readonly<{ settled: string | null; acknowledged: string; emitted: string }>

function headOf(s: SqlScene): Head | null {
  const row = s.controls?.select(
    `SELECT settled, acknowledged, emitted_through FROM er_execution WHERE execution = '${s.execution}'`,
  ).rows[0]
  if (row === undefined) return null
  return {
    settled: row[0] === null ? null : String(row[0]),
    acknowledged: String(row[1]),
    emitted: String(row[2]),
  }
}

const rowsOf = (s: SqlScene, table: string, column = 'execution'): number =>
  Number(
    s.controls?.select(`SELECT COUNT(*) FROM ${table} WHERE ${column} = '${s.execution}'`)
      .rows[0]?.[0] ?? -1,
  )

const history = (s: SqlScene): unknown[] =>
  (s.controls?.select('SELECT * FROM sl_entry ORDER BY position').rows ?? []).map(row =>
    row.map(cell =>
      cell instanceof Uint8Array ? Buffer.from(cell).toString('hex') : String(cell),
    ),
  )

function terminalEnd(s: SqlScene): unknown {
  const cell = s.controls?.select(
    "SELECT entry FROM sl_entry WHERE kind = 'run.terminal' ORDER BY position DESC LIMIT 1",
  ).rows[0]?.[0]
  const text = cell instanceof Uint8Array ? unpackText(cell) : String(cell)
  return (JSON.parse(text) as { body: { end: unknown } }).body.end
}

// The end Session keeps: the failure as the record ended with it, and the standing the loop ended on.
function endOfLoop(failure: LoopFailure): unknown {
  return { ...(endFailureOf(failure) as object), standing: NO_STANDING }
}

function endFailureOf(failure: LoopFailure): unknown {
  const conclusion = 'fail'
  if (failure.kind === 'no-reply')
    return {
      conclusion,
      failure: {
        kind: failure.kind,
        cause: failure.fault?.cause ?? null,
        upstreamStatus: failure.fault?.upstreamStatus ?? null,
        diagnostic: failure.fault?.diagnostic ?? null,
        ...(failure.fault?.throttled === true ? { throttled: true } : {}),
      },
    }
  if (failure.kind === 'model-refused')
    return { conclusion, failure: { kind: failure.kind, failure: failure.failure } }
  if (failure.kind === 'node-failed')
    return {
      conclusion,
      failure: {
        kind: failure.kind,
        node: `loop:${LOOP_ADOPTION.name}`,
        category: failure.category,
        failureKind: failure.failureKind,
        ...(failure.diagnostic === '' ? {} : { diagnostic: failure.diagnostic }),
      },
    }
  if (failure.kind === 'cannot-fit')
    return { conclusion, failure: { kind: failure.kind, reason: failure.reason } }
  throw new Error(`the test reads no ${failure.kind}`)
}

async function interpreting(s: SqlScene, options: CordisSceneOptions = {}) {
  const c = await cordisScene(s, options)
  disposers.push(() => c.dispose())
  const interpretation = createSessionJournalInterpretationPlugin<string>({
    coordinator: async () => succeed(s.access.principal),
  })
  await c.mount(interpretation.plugin)
  const target = { tenant: s.access.tenant, session: s.access.session, execution: s.execution }
  return { c, interpret: async () => ok(await interpretation.interpret(target)) }
}

async function scene(name: string): Promise<SqlScene> {
  const s = await sqlScene(name)
  scenes.push(s)
  return s
}

// An acknowledgement that a test lets through only once it says so.
function gate() {
  const state = { open: false, operations: [] as AgentOperationId[] }
  const acknowledge =
    (inner: AgentJournal<unknown>['acknowledge']): AgentJournal<unknown>['acknowledge'] =>
    input => {
      state.operations.push(input.operation)
      return state.open
        ? inner(input)
        : Promise.resolve(fail({ kind: 'unavailable', owner: 'test', diagnostic: 'held' }))
    }
  return { state, acknowledge }
}

const kindsOf = (s: SqlScene): string[] =>
  (s.controls?.select('SELECT kind FROM sl_entry ORDER BY position').rows ?? []).map(row =>
    String(row[0]),
  )

type Scene = Awaited<ReturnType<typeof cordisScene>>

// Opens the execution and hands it over; the writes of the Agent records that follow.
async function opening(s: SqlScene, c: Scene) {
  const ports = c.ports()
  const received = c.ctx.get(agentReceivedCommitsKey) as AgentReceivedCommits<string, ContentBlock>
  const opened = ok(await ports.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  const { authority } = opened
  const scene: LoopScene = { access: s.access, execution: s.execution, view: ports }
  const wait = (step: string, pending: PendingCall, named = true) =>
    issue(scene, step, [pending], {
      events: named ? [{ kind: 'waiting', waits: [{ kind: 'producer', pending }] }] : [],
    })
  const fed = async (step: string, pending: PendingCall, result?: ProducedResult) => {
    const call = await callOf(scene, pending.action)
    const answer = { kind: 'received' as const, consumption: pending.consumption }
    const events =
      result === undefined
        ? []
        : [{ kind: 'producer' as const, result, consumption: pending.consumption }]
    ok(await append(scene, step, { append: [{ kind: 'fed', call, answer }], events }))
  }
  const backgrounded = async (step: string, pending: PendingCall) =>
    ok(await handOver(scene, step, pending))
  const end = () => endOpened(s, ports, refusedByModel())
  const receive = async (step: string, entry: ReceivedEntry, material: Material<ContentBlock>) => {
    const { material: _material, ...draft } = entry
    const answer = ok(
      await received.commit({
        ...s.access,
        execution: s.execution,
        operation: operation(step),
        entry: draft,
        material,
      }),
    )
    if (answer.kind !== 'committed') throw new Error(`received ${answer.kind}`)
  }
  return { ports, opened, authority, loop: scene, wait, fed, backgrounded, end, receive }
}

// A Tool call goes to the background and the execution ends; the outcome comes after the end.
// The Agent may process the placeholder before the end or end without it (a cancelled Run).
async function backgroundedThenEnded(s: SqlScene, c: Scene, processed: boolean) {
  const { wait, fed, end, receive } = await opening(s, c)
  const tool = toolCall(s.access.tenant, 'background')
  if (tool.entry.delivery.producer !== 'tool') throw new Error('fixture: a Tool entry')
  // The call waits in this execution: its consumer is this execution's work.
  const consumer = { ...tool.entry.consumer, work: s.execution }
  const account = { ...tool.entry, consumer }
  const pending = { ...tool.pending, position: consumer }
  await wait('wait', pending)
  const placeholder = placeholderEntry(account)
  await receive('placeholder', placeholder, placeholderMaterial(s.access.tenant, placeholder))
  if (processed)
    await fed('placeholder-processed', pending, {
      producer: {
        kind: 'tool',
        call: ok(resolveToolInvocationRef(tool.entry.delivery.key.reference, s.access.tenant)).call,
      },
      version: 'placeholder',
      delivery: 'tdel_0',
      source: evidence('placeholder'),
    })
  else await fed('placeholder-taken', pending)
  await end()
  const outcome = resultEntry(account)
  await receive('outcome', outcome, outcomeMaterial(s.access.tenant, outcome))
}

// A Model call waits and its result is kept; the Agent processes it or ends without it. The end is
// the last write of the Agent records.
async function modelResultThenEnded(s: SqlScene, c: Scene, processed: boolean) {
  const { wait, fed, end, receive } = await opening(s, c)
  const sample = sampleReceivedModelResult(s.access.tenant, 'late')
  const result = { ...sample, consumer: { ...sample.consumer, work: s.execution } }
  const { key } = result.delivery
  if (key.kind !== 'result') throw new Error('fixture: a Model result')
  const pending: Extract<PendingCall, { kind: 'model' }> = {
    kind: 'model',
    purpose: 'main',
    action: ok(decodeActionId('action')),
    reference: result.delivery.key.reference,
    consumption: result.consumption,
    position: result.consumer,
    fixed: evidence('request'),
  }
  await wait('wait', pending)
  const { material: _material, ...draft } = result
  await receive('model-result', result, modelMaterialOf(s.access.tenant, draft))
  await fed(
    'model-processed',
    pending,
    processed
      ? {
          producer: {
            kind: 'model',
            call: ok(resolveModelInvocationRef(pending.reference, s.access.tenant)).call,
          },
          version: String(key.result),
          delivery: null,
          source: evidence('model-result'),
        }
      : undefined,
  )
  await end()
}

const targetOf = (s: SqlScene) => ({
  tenant: s.access.tenant,
  session: s.access.session,
  execution: s.execution,
})

type Producer = 'tool' | 'model'

function keptResult(s: SqlScene, producer: Producer) {
  if (producer === 'tool') {
    const tool = toolCall(s.access.tenant, 'early')
    const consumer = { ...tool.entry.consumer, work: s.execution }
    const entry = resultEntry({ ...tool.entry, consumer })
    return {
      pending: { ...tool.pending, position: consumer },
      entry,
      material: outcomeMaterial(s.access.tenant, entry),
      result: {
        producer: { kind: 'tool' as const, call: tool.call },
        version: 'tres_1',
        delivery: null,
        source: evidence('tool-result'),
      },
    }
  }
  const sample = sampleReceivedModelResult(s.access.tenant, 'early')
  const entry = { ...sample, consumer: { ...sample.consumer, work: s.execution } }
  const { key } = entry.delivery
  if (key.kind !== 'result') throw new Error('fixture: a Model result')
  const pending: Extract<PendingCall, { kind: 'model' }> = {
    kind: 'model',
    purpose: 'main',
    action: ok(decodeActionId('action')),
    reference: key.reference,
    consumption: entry.consumption,
    position: entry.consumer,
    fixed: evidence('request'),
  }
  const { material: _material, ...draft } = entry
  return {
    pending,
    entry,
    material: modelMaterialOf(s.access.tenant, draft),
    result: {
      producer: {
        kind: 'model' as const,
        call: ok(resolveModelInvocationRef(key.reference, s.access.tenant)).call,
      },
      version: String(key.result),
      delivery: null,
      source: evidence('model-result'),
    },
  }
}

async function processedWhereRegistered(s: SqlScene, c: Scene, producer: Producer) {
  const { wait, fed, end, receive } = await opening(s, c)
  const kept = keptResult(s, producer)
  await wait('issue', kept.pending, false)
  await receive('result', kept.entry, kept.material)
  await fed('processed', kept.pending, kept.result)
  await end()
}

async function consuming(s: SqlScene, c: Scene, producer: Producer) {
  const coordinator = async () => succeed(s.access.principal)
  if (producer === 'tool') {
    const tool = createSessionToolLogConsumptionPlugin({ toolDeliveries: reader, coordinator })
    await c.mount(tool.plugin, {})
    return () => tool.consume({ ...targetOf(s), principal: s.access.principal })
  }
  const model = createSessionModelLogConsumptionPlugin<string>({ coordinator })
  await c.mount(model.plugin)
  return () => model.consume(targetOf(s))
}

type LogEntry = Readonly<{ kind: string; body: Record<string, unknown> }>

const entriesOf = (s: SqlScene): LogEntry[] =>
  (s.controls?.select('SELECT kind, entry FROM sl_entry ORDER BY position').rows ?? []).map(
    ([kind, cell]) => ({
      kind: String(kind),
      body: (
        JSON.parse(cell instanceof Uint8Array ? unpackText(cell) : String(cell)) as {
          body: Record<string, unknown>
        }
      ).body,
    }),
  )

function callOrder(s: SqlScene) {
  const entries = entriesOf(s)
  const fact = (field: string) =>
    entries.findIndex(entry => entry.kind === 'call.execution-fact' && field in entry.body)
  return {
    entries,
    bound: entries.findIndex(entry => entry.kind === 'call.bound'),
    delivered: fact('delivered'),
    processed: fact('result'),
  }
}

async function settled(s: SqlScene): Promise<Head> {
  let head: Head | null = null
  await vi.waitFor(
    () => {
      head = headOf(s)
      expect(head?.settled ?? null).not.toBeNull()
    },
    { timeout: 5000 },
  )
  return head!
}

describe('the Session acknowledges an execution once it has received all of it', () => {
  it('while the Run goes on there is no acknowledgement: the revision does not move and nothing is acknowledged', async () => {
    const s = await scene('settle-running')
    const f = await interpreting(s)
    const journal = f.c.ports()
    const opened = ok(await journal.loopJournal.openLoop(s.openInput))
    ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
    await takeLoop({ access: s.access, execution: s.execution, view: journal })
    const before = ok(await journal.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
    expect((await f.interpret()).readThrough).toBe('1')
    const after = ok(await journal.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
    expect(after.revision).toBe(before.revision)
    expect(headOf(s)).toMatchObject({ emitted: '1', acknowledged: '0', settled: null })
  })

  it('an ended execution the Session received in full is acknowledged and settles: the contents leave in that commit, the tombstone and the operation records stay, the history reads the same', async () => {
    const s = await scene('settle-ended')
    const held = gate()
    const f = await interpreting(s, { acknowledge: held.acknowledge })
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    expect(headOf(s)).toMatchObject({ acknowledged: '0', settled: null })
    const operations = rowsOf(s, 'er_operation')
    expect(rowsOf(s, 'er_fact')).toBeGreaterThan(0)
    expect(rowsOf(s, 'er_item')).toBeGreaterThan(0)
    const before = history(s)
    const work = ok(await s.port.readWork(s.sessionAccess))

    held.state.open = true
    await f.interpret()
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
    expect(new Set(held.state.operations).size).toBe(1)
    expect(rowsOf(s, 'er_fact')).toBe(0)
    expect(rowsOf(s, 'er_item')).toBe(0)
    expect(rowsOf(s, 'er_item_content')).toBe(0)
    expect(rowsOf(s, 'er_preadmission')).toBe(0)
    expect(rowsOf(s, 'er_operation')).toBe(operations + 1)
    expect(history(s)).toEqual(before)
    expect(ok(await s.port.readWork(s.sessionAccess)).executions).toEqual(work.executions)

    const ports = f.c.ports()
    const journal = ports.journal
    expect(await ports.loopJournal.loadLoop({ ...s.access, execution: s.execution })).toEqual(
      fail({ kind: 'terminal' }),
    )
    expect(
      await journal.acknowledge({
        ...s.access,
        execution: s.execution,
        operation: operation('after-settled'),
        through: head.emitted,
        receipt: null,
      }),
    ).toEqual(fail({ kind: 'terminal' }))
  })

  it('a call the Session still holds on the ended execution keeps it unacknowledged; once the Session holds none, the next consumption acknowledges and settles', async () => {
    const s = await scene('settle-background')
    const open = { held: true }
    const call: Consumption = {
      id: 'cons-background' as ConsumptionId,
      binding: {
        producer: { kind: 'tool', call: 'tcall_background' },
        action: 'action-background',
        consumer: {
          owner: '@omne-harness/agent',
          work: s.execution,
          position: 'action-background',
          purpose: 'action',
        },
        request: evidence('background-request'),
        initiatingAttempt: null,
      },
      results: [],
    }
    const f = await interpreting(s, {
      work: (snapshot: WorkSnapshot) =>
        open.held ? { ...snapshot, consumptions: [...snapshot.consumptions, call] } : snapshot,
    })
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(headOf(s)).toMatchObject({ acknowledged: '0', settled: null })
    expect(rowsOf(s, 'er_fact')).toBeGreaterThan(0)

    open.held = false
    await f.interpret()
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
    expect(rowsOf(s, 'er_fact')).toBe(0)
  })

  it.each([
    ['a call without reply', noReplyWithFault],
    ['a refused call', refusedByModel],
    ['a failed node', nodeFailed],
    ['a call the upstream throttled', noReplyThrottled],
    ['a failed node whose failure disclosed a line', nodeFailedDisclosed],
    ['a request that cannot fit', cannotFit],
  ])(
    'the failure of %s goes into the terminal entry field for field as the record ended with it, and stays there after the records leave',
    async (_label, failure) => {
      const s = await scene(`settle-failure-${failure.name}`)
      const held = gate()
      const f = await interpreting(s, { acknowledge: held.acknowledge })
      const journal = f.c.ports()
      const written = failure()
      await endWithFailure(s, journal, written)
      const read = () => journal.loopJournal.loadLoop({ ...s.access, execution: s.execution })
      expect(ok(await read()).entries.at(-1)).toEqual({
        kind: 'finished',
        standing: NO_STANDING,
        outcome: { kind: 'fail', failure: written },
      })
      await f.interpret()
      held.state.open = true
      await f.interpret()
      await settled(s)
      expect(rowsOf(s, 'er_fact')).toBe(0)
      expect(rowsOf(s, 'er_item')).toBe(0)
      expect(await read()).toEqual(fail({ kind: 'terminal' }))
      expect(terminalEnd(s)).toEqual(endOfLoop(written))
    },
  )

  it('the Agent side settles only once the acknowledgement reaches the last emitted event', async () => {
    const s = await scene('settle-agent-side')
    const f = await interpreting(s, { acknowledge: gate().acknowledge })
    await endWithFailure(s, f.c.ports(), refusedByModel())
    const emitted = headOf(s)!.emitted
    const acknowledge = (through: string) =>
      s.view.journal.acknowledge({
        ...s.access,
        execution: s.execution,
        operation: operation(`acknowledge-${through}`),
        through,
        receipt: null,
      })
    ok(await acknowledge(String(Number(emitted) - 1)))
    expect(headOf(s)).toMatchObject({ settled: null })
    ok(await acknowledge(emitted))
    expect(headOf(s)?.settled).not.toBeNull()
  })

  it('the judgment reads the Session alone: a running Run, an execution without its end, and a call bound to it each answer not yet', async () => {
    const s = await scene('settle-judgment')
    const f = await interpreting(s, { acknowledge: gate().acknowledge })
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    const work = ok(await s.port.readWork(s.sessionAccess))
    const held = receivedAll(work, s.execution)
    expect(held?.execution.execution).toBe(s.execution)
    const executions = work.executions ?? []
    expect(
      receivedAll(
        { ...work, executions: executions.map(item => ({ ...item, terminal: null })) },
        s.execution,
      ),
    ).toBeNull()
    expect(receivedAll({ ...work, executions: [] }, s.execution)).toBeNull()
    const bound = {
      id: 'cons-x' as ConsumptionId,
      binding: {
        producer: { kind: 'tool' as const, call: 'tcall_x' },
        action: 'action-x',
        consumer: { owner: 'agent', work: s.execution, position: 'p', purpose: 'action' },
        request: evidence('x'),
        initiatingAttempt: null,
      },
      results: [],
    }
    expect(receivedAll({ ...work, consumptions: [bound] }, s.execution)).toBeNull()
    const elsewhere = {
      ...bound,
      binding: { ...bound.binding, consumer: { ...bound.binding.consumer, work: 'other' } },
    }
    expect(receivedAll({ ...work, consumptions: [elsewhere] }, s.execution)).not.toBeNull()
  })

  it('an acknowledgement the store cannot take now is asked again until it lands, with no later event', async () => {
    const s = await scene('settle-asked-again')
    const held = gate()
    const { c } = await interpreting(s, { acknowledge: held.acknowledge })
    await endWithFailure(s, c.ports(), refusedByModel())
    await vi.waitFor(() => expect(held.state.operations.length).toBeGreaterThan(1), {
      timeout: 5000,
    })
    expect(headOf(s)).toMatchObject({ acknowledged: '0', settled: null })
    expect(new Set(held.state.operations).size).toBe(1)
    held.state.open = true
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
  })

  it('an acknowledgement cut off after the interpretation committed is made up when the next writer generation opens the tenant', async () => {
    const s = await scene('settle-restart')
    const first = await interpreting(s, { acknowledge: gate().acknowledge })
    await endWithFailure(s, first.c.ports(), refusedByModel())
    await first.interpret()
    expect(headOf(s)).toMatchObject({ acknowledged: '0', settled: null })
    await first.c.dispose()

    const next = await interpreting(s)
    ok(await next.c.ports().loopJournal.loadLoop({ ...s.access, execution: s.execution }))
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
  })

  it('the first message, which two executions of one session both name, is stored once: every block the open items of the second name is its own or shared', async () => {
    const s = await scene('blocks-per-execution')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    await failRun({ access: s.sessionAccess, port: s.port })
    const sibling = await nextRun(s, 2)
    ok(await s.view.loopJournal.openLoop(sibling.openInput))
    const select = (sql: string) => s.controls?.select(sql).rows ?? []
    const own = (execution: string) =>
      new Set(
        select(`SELECT digest FROM er_block WHERE execution = '${execution}'`).map(row =>
          String(row[0]),
        ),
      )
    const first = own(s.execution)
    const second = own(sibling.execution)
    const shared = new Set(select('SELECT digest FROM sl_blob').map(row => String(row[0])))
    const message = String(
      select('SELECT digest, payload FROM sl_blob').find(([, payload]) =>
        unpackText(payload as Uint8Array).includes('input input-1'),
      )?.[0],
    )
    expect(shared.has(message)).toBe(true)
    expect(first.has(message) || second.has(message)).toBe(false)
    const named = new Set<string>()
    for (const [body] of select(
      `SELECT body FROM er_item WHERE execution = '${sibling.execution}' AND open = 1`,
    ))
      refsIn(JSON.parse(unpackText(body as Uint8Array)) as unknown, named)
    expect([...named].map(blobRowDigest)).toContain(message)
    for (const digest of named)
      expect(second.has(blobRowDigest(digest)) || shared.has(blobRowDigest(digest)), digest).toBe(
        true,
      )
  })

  it('opening the tenant alone, with no read or write of an execution, makes up an acknowledgement cut off in the last writer generation', async () => {
    const s = await scene('open-tenant-wakes')
    const first = await interpreting(s, { acknowledge: gate().acknowledge })
    await endWithFailure(s, first.c.ports(), refusedByModel())
    await first.interpret()
    expect(headOf(s)).toMatchObject({ acknowledged: '0', settled: null })
    await first.c.dispose()

    const next = await interpreting(s)
    const reads: string[] = []
    s.rewriteReads.current = (request, answer) => {
      reads.push(request.handler)
      return answer
    }
    const log = next.c.ctx.get(sessionExecutionLogKey) as SessionExecutionLog | undefined
    expect(await log?.openTenant(s.access.tenant)).toEqual({ kind: 'opened' })
    expect(reads).toEqual(['execution-record.retired'])
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
  })

  it('opening the tenant alone, with no read or write of an execution, removes the tombstones and operation records the last writer generation settled', async () => {
    const s = await scene('open-tenant-sweeps')
    const f = await interpreting(s)
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await settled(s)
    expect(rowsOf(s, 'er_operation')).toBeGreaterThan(0)
    await f.c.dispose()

    const next = await interpreting(s)
    const reads: string[] = []
    s.rewriteReads.current = (request, answer) => {
      reads.push(request.handler)
      return answer
    }
    const log = next.c.ctx.get(sessionExecutionLogKey) as SessionExecutionLog | undefined
    expect(await log?.openTenant(s.access.tenant)).toEqual({ kind: 'opened' })
    expect(reads).toEqual(['execution-record.retired'])
    expect(headOf(s)).toBeNull()
    expect(rowsOf(s, 'er_operation')).toBe(0)
  })

  it('opening a tenant without a transaction domain answers unavailable', async () => {
    const s = await scene('open-tenant-unregistered')
    const f = await interpreting(s)
    const log = f.c.ctx.get(sessionExecutionLogKey) as SessionExecutionLog | undefined
    const other = tenantCodec.parse(
      JSON.stringify({
        organization: 'org_zzzzzzzzzzzzzzzzzzzzzzzzzz',
        account: 'acc_zzzzzzzzzzzzzzzzzzzzzzzzzz',
      }),
    )
    if (!other.ok) throw new Error('fixture: another tenant')
    expect(await log?.openTenant(other.value)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the tenant has no transaction domain',
    })
  })

  it('a session whose executions are all settled keeps no working copy once another session is served', async () => {
    const s = await scene('settle-rests')
    const f = await interpreting(s)
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await settled(s)
    const journals = s.freshJournals()
    const { loopJournal } = journals.forSession(s.access)
    const other = { ...s.access, session: `${s.access.session}-other` as typeof s.access.session }
    const at = { ...s.access, execution: s.execution }
    const held = () => heldBook(s.storage, s.tenantText(s.access.tenant), s.access.session)
    const answer = await loopJournal.loadLoop(at)
    expect(held()).not.toBeNull()
    await journals.forSession(other).loopJournal.loadLoop({ ...at, ...other })
    expect(held()).toBeNull()
    expect(await loopJournal.loadLoop(at)).toEqual(answer)
  })

  it('lists the executions of a session that are not settled, drops one once it settles, and answers unavailable after the plugin stops', async () => {
    const s = await scene('unsettled-listing')
    const { tenant, session } = s.sessionAccess
    const first = await interpreting(s, { acknowledge: gate().acknowledge })
    await endWithFailure(s, first.c.ports(), refusedByModel())
    await first.interpret()
    expect(headOf(s)).toMatchObject({ settled: null })
    const log = first.c.ctx.get(sessionExecutionLogKey) as SessionExecutionLog
    expect(await log.unsettled(tenant, session)).toEqual({
      kind: 'read',
      executions: [s.execution],
    })
    expect(await log.unsettled(tenant, `${session}-other`)).toEqual({
      kind: 'read',
      executions: [],
    })
    s.rewriteReads.current = (request, answer) =>
      request.handler === 'execution-record.open-executions'
        ? {
            kind: 'unavailable',
            requestKey: request.requestKey,
            reason: 'queue_full',
            diagnostic: null,
          }
        : answer
    expect(await log.unsettled(tenant, session)).toMatchObject({ kind: 'unavailable' })
    s.rewriteReads.current = null
    await first.c.dispose()
    expect(await log.unsettled(tenant, session)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the agentJournal plugin has stopped',
    })

    const next = await interpreting(s)
    const after = next.c.ctx.get(sessionExecutionLogKey) as SessionExecutionLog
    expect(await after.openTenant(tenant)).toEqual({ kind: 'opened' })
    await settled(s)
    expect(await after.unsettled(tenant, session)).toEqual({ kind: 'read', executions: [] })
  })

  it('answers unavailable to a listing for a tenant without a transaction domain', async () => {
    const s = await scene('unsettled-unregistered')
    const f = await interpreting(s)
    const log = f.c.ctx.get(sessionExecutionLogKey) as SessionExecutionLog
    const other = tenantCodec.parse(
      JSON.stringify({
        organization: 'org_zzzzzzzzzzzzzzzzzzzzzzzzzz',
        account: 'acc_zzzzzzzzzzzzzzzzzzzzzzzzzz',
      }),
    )
    if (!other.ok) throw new Error('fixture: another tenant')
    expect(await log.unsettled(other.value, s.sessionAccess.session)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the tenant has no transaction domain',
    })
  })

  it('the next writer generation removes the tombstone and the operation records, and a write then gets the refusal of an execution no Run started', async () => {
    const s = await scene('settle-sweep')
    const f = await interpreting(s)
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await settled(s)
    expect(rowsOf(s, 'er_operation')).toBeGreaterThan(0)
    await f.c.dispose()

    const next = await interpreting(s)
    const journal = next.c.ports().journal
    const write = (execution: string) =>
      journal.acknowledge({
        ...s.access,
        execution: execution as typeof s.execution,
        operation: operation(`after-sweep-${execution}`),
        through: '1',
        receipt: null,
      })
    const answer = await write(s.execution)
    expect(headOf(s)).toBeNull()
    expect(rowsOf(s, 'er_operation')).toBe(0)
    expect(answer).toEqual(await write(`${s.execution}-never`))
  })

  it('a settling commit whose answer is lost is recognized from er_operation, and its query answers the tombstone', async () => {
    const s = await scene('settle-unknown')
    const lost: AgentOperationId[] = []
    const f = await interpreting(s, {
      acknowledge: inner => input => {
        lost.push(input.operation)
        s.controls?.loseNextReply()
        return inner(input)
      },
    })
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    const head = await settled(s)
    const journal = f.c.ports().journal
    const asked = await journal.query({ ...s.access, execution: s.execution, operation: lost[0]! })
    const revision = String(
      s.controls?.select(`SELECT revision FROM er_execution WHERE execution = '${s.execution}'`)
        .rows[0]?.[0],
    )
    expect(asked).toMatchObject({
      ok: { kind: 'committed', receipt: { operation: lost[0], revision, state: 'applied' } },
    })
    expect(head.acknowledged).toBe(head.emitted)
    expect(await f.c.ports().loopJournal.loadLoop({ ...s.access, execution: s.execution })).toEqual(
      fail({ kind: 'terminal' }),
    )
  })

  it.each([
    ['keeps up', 'processed', true, true],
    ['keeps up', 'did not process', true, false],
    ['lags', 'processed', false, true],
    ['lags', 'did not process', false, false],
  ] as const)(
    'a backgrounded call whose outcome comes after the end: the interpretation %s, the Agent %s the placeholder; the outcome reaches the session log and the execution settles',
    async (_pace, _processing, early, processed) => {
      const s = await scene(`settle-outcome-${early ? 'early' : 'late'}-${String(processed)}`)
      const c = await cordisScene(s)
      disposers.push(() => c.dispose())
      const coordinator = async () => succeed(s.access.principal)
      await c.mount(
        createSessionToolLogConsumptionPlugin({ toolDeliveries: reader, coordinator }).plugin,
        {},
      )
      const interpretation = createSessionJournalInterpretationPlugin<string>({ coordinator })
      if (early) await c.mount(interpretation.plugin)
      await backgroundedThenEnded(s, c, processed)
      if (!early) {
        // The consumption answered every write before the interpretation starts: it found no binding.
        await new Promise(resolve => setTimeout(resolve, 200))
        expect(kindsOf(s)).not.toContain('call.bound')
        await c.mount(interpretation.plugin)
        ok(
          await interpretation.interpret({
            tenant: s.access.tenant,
            session: s.access.session,
            execution: s.execution,
          }),
        )
      }
      const head = await settled(s)
      expect(head.acknowledged).toBe(head.emitted)
      expect(kindsOf(s)).toContain('call.background-settled')
      expect(rowsOf(s, 'er_fact')).toBe(0)
    },
  )

  it('a Model result kept before the interpretation bound its call, and the Agent ended without processing it: the interpretation commit wakes the model log consumption, the call is no longer open once its result is in the session log, and the execution settles with the account kept', async () => {
    const s = await scene('settle-model-late')
    const c = await cordisScene(s)
    disposers.push(() => c.dispose())
    const coordinator = async () => succeed(s.access.principal)
    await c.mount(createSessionModelLogConsumptionPlugin<string>({ coordinator }).plugin)
    await modelResultThenEnded(s, c, false)
    // The consumption answered every write before the interpretation starts: it found no binding.
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(kindsOf(s)).not.toContain('call.bound')
    const interpretation = createSessionJournalInterpretationPlugin<string>({ coordinator })
    await c.mount(interpretation.plugin)
    ok(await interpretation.interpret(targetOf(s)))
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
    const kinds = kindsOf(s)
    expect(kinds).toContain('account.linked')
    expect(kinds.indexOf('call.bound')).toBeLessThan(kinds.indexOf('call.execution-fact'))
    expect(rowsOf(s, 'er_fact')).toBe(0)
  })

  it('the Agent processed the Model result and the interpretation lags: the interpretation waits for the model log consumption, so the acknowledgement does not overtake it and the account stays in the session log', async () => {
    const s = await scene('settle-model-processed')
    const c = await cordisScene(s)
    disposers.push(() => c.dispose())
    const coordinator = async () => succeed(s.access.principal)
    await modelResultThenEnded(s, c, true)
    const interpretation = createSessionJournalInterpretationPlugin<string>({ coordinator })
    await c.mount(interpretation.plugin)
    ok(await interpretation.interpret(targetOf(s)))
    // The model log consumption is not there yet: the processing of its delivery waits for it.
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(headOf(s)).toMatchObject({ acknowledged: '0', settled: null })
    expect(kindsOf(s)).not.toContain('run.terminal')
    const consumption = createSessionModelLogConsumptionPlugin<string>({ coordinator })
    await c.mount(consumption.plugin)
    ok(await consumption.consume(targetOf(s)))
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
    const kinds = kindsOf(s)
    expect(kinds).toContain('account.linked')
    expect(kinds.indexOf('account.linked')).toBeLessThan(kinds.indexOf('run.terminal'))
    expect(rowsOf(s, 'er_fact')).toBe(0)
  })

  it('a sweep the first opening could not finish runs again in the same generation and keeps what this generation settled: the settling operation is still recognized', async () => {
    const s = await scene('sweep-again')
    const unreadable = { retired: true }
    s.rewriteReads.current = (request, answer) =>
      unreadable.retired && request.handler === 'execution-record.retired'
        ? {
            kind: 'unavailable',
            requestKey: request.requestKey,
            reason: 'queue_full',
            diagnostic: null,
          }
        : answer
    const lost: AgentOperationId[] = []
    const f = await interpreting(s, {
      acknowledge: inner => input => {
        lost.push(input.operation)
        s.controls?.loseNextReply()
        return inner(input)
      },
    })
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await settled(s)

    unreadable.retired = false
    const ports = f.c.ports()
    const journal = ports.journal
    expect(await ports.loopJournal.loadLoop({ ...s.access, execution: s.execution })).toEqual(
      fail({ kind: 'terminal' }),
    )
    expect(headOf(s)?.settled ?? null).not.toBeNull()
    expect(rowsOf(s, 'er_operation')).toBeGreaterThan(0)
    expect(
      await journal.query({ ...s.access, execution: s.execution, operation: lost[0]! }),
    ).toMatchObject({
      ok: { kind: 'committed', receipt: { operation: lost[0], state: 'applied' } },
    })
  })
})

describe('a delivery pushed to the consumption position of a settled execution', () => {
  it('resolves to the settlement, whose evidence is the receipt on the tombstone, for a Model and a Tool call alike; an execution no Run started is still refused', async () => {
    const s = await scene('settled-targets')
    const f = await interpreting(s)
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await settled(s)
    const receipt = JSON.parse(
      String(
        s.controls?.select(`SELECT receipt FROM er_execution WHERE execution = '${s.execution}'`)
          .rows[0]?.[0],
      ),
    ) as unknown
    const models = f.c.ctx.get(agentModelReceptionTargetsKey) as ModelReceptionTargets<string>
    const tools = f.c.ctx.get(agentToolReceptionTargetsKey) as ToolReceptionTargets<string>
    const model = sampleReceivedModelResult(s.access.tenant, 'settled')
    if (model.delivery.producer !== 'model') throw new Error('fixture: a Model result')
    const tool = toolCall(s.access.tenant, 'settled')
    const asked = {
      access: s.access,
      consumer: { ...model.consumer, work: s.execution },
      execution: s.execution,
    }
    const answer = { ok: { kind: 'settled', evidence: receipt } }
    expect(await models.resolve({ ...asked, reference: model.delivery.key.reference })).toEqual(
      answer,
    )
    expect(await tools.resolve({ ...asked, reference: tool.pending.reference })).toEqual(answer)
    // The records it received went with it: a receipt given before is proven by the settlement alone.
    const received = f.c.ctx.get(agentReceivedCommitsKey) as AgentReceivedCommits<
      string,
      ContentBlock
    >
    expect(
      await received.query({
        ...s.access,
        execution: s.execution,
        operation: operationId('received-before-the-settlement') as string as AgentOperationId,
      }),
    ).toEqual({ failure: { kind: 'terminal' } })
    const never = ok(decodeAgentExecutionId('never-started'))
    expect(
      await models.resolve({ ...asked, execution: never, reference: model.delivery.key.reference }),
    ).toMatchObject({ failure: { kind: 'denied' } })
    expect(
      await tools.resolve({ ...asked, execution: never, reference: tool.pending.reference }),
    ).toMatchObject({ failure: { kind: 'denied' } })
  })

  it('after the next writer generation swept the tombstone, a late delivery still resolves to the settlement and the maintenance still finds the execution terminal: the evidence is the entry that ended its Run (SE-40)', async () => {
    const s = await scene('swept-targets')
    const f = await interpreting(s)
    await endWithFailure(s, f.c.ports(), refusedByModel())
    await f.interpret()
    await settled(s)
    await f.c.dispose()

    const next = await interpreting(s)
    const models = next.c.ctx.get(agentModelReceptionTargetsKey) as ModelReceptionTargets<string>
    const tools = next.c.ctx.get(agentToolReceptionTargetsKey) as ToolReceptionTargets<string>
    const model = sampleReceivedModelResult(s.access.tenant, 'swept')
    if (model.delivery.producer !== 'model') throw new Error('fixture: a Model result')
    const tool = toolCall(s.access.tenant, 'swept')
    const asked = {
      access: s.access,
      consumer: { ...model.consumer, work: s.execution },
      execution: s.execution,
    }
    const late = await tools.resolve({ ...asked, reference: tool.pending.reference })
    expect(headOf(s)).toBeNull()
    const ended = s.controls?.select(
      "SELECT position, revision FROM sl_entry WHERE kind = 'run.terminal' ORDER BY position",
    ).rows
    expect(ended).toHaveLength(1)
    const evidence = {
      owner: '@omne-harness/session-storage-sql',
      record: expect.stringMatching(new RegExp(`/entry/${String(ended?.[0]?.[0])}$`, 'u')),
      revision: String(ended?.[0]?.[1]),
      digest: expect.stringMatching(/^sha256:/u),
    }
    expect(late).toEqual({ ok: { kind: 'settled', evidence } })
    expect(await models.resolve({ ...asked, reference: model.delivery.key.reference })).toEqual(
      late,
    )
    const scope = { access: s.access, execution: s.execution }
    expect(await models.forExecution(scope)).toEqual({ failure: { kind: 'terminal' } })
    expect(await tools.forExecution(scope)).toEqual({ failure: { kind: 'terminal' } })
    await next.c.dispose()
  })

  it('a record that still stands is not read as swept: an ended execution not yet settled refuses a delivery it does not hold though its Run ended in the log, and resolves to the settlement once it settles', async () => {
    const s = await scene('ended-unsettled-targets')
    const { f, settle } = await heldUnsettled(s)
    const models = f.c.ctx.get(agentModelReceptionTargetsKey) as ModelReceptionTargets<string>
    const model = sampleReceivedModelResult(s.access.tenant, 'unsettled')
    if (model.delivery.producer !== 'model') throw new Error('fixture: a Model result')
    const asked = {
      access: s.access,
      consumer: { ...model.consumer, work: s.execution },
      execution: s.execution,
      reference: model.delivery.key.reference,
    }
    const ended = "SELECT position FROM sl_entry WHERE kind = 'run.terminal'"
    expect(s.controls?.select(ended).rows).toHaveLength(1)
    expect(await models.resolve(asked)).toMatchObject({ failure: {} })
    await settle()
    expect(await models.resolve(asked)).toMatchObject({ ok: { kind: 'settled' } })
  })
})

function settlingOnItsFirstBlock(s: SqlScene, settle: () => Promise<unknown>): void {
  let armed = true
  s.rewriteReads.current = async (request, answer) => {
    const execution = (request.input as { execution?: unknown }).execution
    if (!armed || request.handler !== 'execution-record.blob' || execution !== s.execution)
      return answer
    armed = false
    await settle()
    return s.storage.read(request)
  }
}

async function heldUnsettled(s: SqlScene, beforeEnd: () => Promise<unknown> = async () => null) {
  const held = gate()
  const f = await interpreting(s, { acknowledge: held.acknowledge })
  const journal = f.c.ports()
  const opened = ok(await journal.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  await beforeEnd()
  await endOpened(s, journal, refusedByModel())
  await f.interpret()
  expect(headOf(s)).toMatchObject({ settled: null })
  const settle = async () => {
    held.state.open = true
    await f.interpret()
    await settled(s)
  }
  return { f, settle }
}

describe('a reader whose book holds the open view of an execution that settles before it reads the blocks of that view', () => {
  it('a read of another execution forgets the settled one and answers', async () => {
    const s = await scene('settles-beside-read')
    const reader = s.fresh().loopJournal
    const { f, settle } = await heldUnsettled(s, async () =>
      ok(await reader.loadLoop({ ...s.access, execution: s.execution })),
    )
    const sibling = await nextRun(s, 2)
    ok(await f.c.ports().loopJournal.openLoop(sibling.openInput))
    settlingOnItsFirstBlock(s, settle)
    const access = { ...s.access, execution: sibling.execution }
    const loaded = await reader.loadLoop(access)
    expect(headOf(s)?.settled ?? null).not.toBeNull()
    expect(loaded).toEqual(await f.c.ports().loopJournal.loadLoop(access))
  })

  it('a read of the settled execution answers terminal, and the next read of it asks for no block', async () => {
    const s = await scene('settles-while-read')
    const { settle } = await heldUnsettled(s)
    settlingOnItsFirstBlock(s, settle)
    const reader = s.fresh().loopJournal
    const access = { ...s.access, execution: s.execution }
    expect(await reader.loadLoop(access)).toEqual(fail({ kind: 'terminal' }))
    expect(headOf(s)?.settled ?? null).not.toBeNull()
    const reads: string[] = []
    s.rewriteReads.current = (request, answer) => {
      reads.push(request.handler)
      return answer
    }
    expect(await reader.loadLoop(access)).toEqual(fail({ kind: 'terminal' }))
    expect(reads).not.toContain('execution-record.blob')
  })
})

describe('an Agent event that registers a call and processes its result kept before that event', () => {
  it.each(['tool', 'model'] as const)(
    'a %s call: the interpretation commits the binding first without moving its position, the entries consumption writes the delivery, then the rest of the event commits; the execution settles',
    async producer => {
      const s = await scene(`registered-where-processed-${producer}`)
      const c = await cordisScene(s)
      disposers.push(() => c.dispose())
      await consuming(s, c, producer)
      const interpretation = createSessionJournalInterpretationPlugin<string>({
        coordinator: async () => succeed(s.access.principal),
      })
      await c.mount(interpretation.plugin)
      await processedWhereRegistered(s, c, producer)
      const head = await settled(s)
      expect(head.acknowledged).toBe(head.emitted)
      const order = callOrder(s)
      expect(order.bound).toBeGreaterThanOrEqual(0)
      expect(order.bound).toBeLessThan(order.delivered)
      expect(order.delivered).toBeLessThan(order.processed)
      expect(order.entries.filter(entry => entry.kind === 'call.bound')).toHaveLength(1)
      expect(order.entries.map(entry => entry.kind)).toContain('run.terminal')
    },
  )

  it('a Tool intent the Session registered, whose association comes in the event that processes its result: the association commits first, then the delivery, then the rest of the event', async () => {
    const s = await scene('associated-where-processed')
    const c = await cordisScene(s)
    disposers.push(() => c.dispose())
    await consuming(s, c, 'tool')
    await c.mount(
      createSessionJournalInterpretationPlugin<string>({
        coordinator: async () => succeed(s.access.principal),
      }).plugin,
    )
    const { authority, loop, wait, fed, end, receive } = await opening(s, c)
    const kept = keptResult(s, 'tool')
    if (kept.pending.kind !== 'tool') throw new Error('fixture: a Tool call')
    const { reference: _reference, acceptance: _acceptance, ...fields } = kept.pending
    const intent: PendingCall = { ...fields, association: 'intent' }
    await wait('intent', intent)
    await vi.waitFor(() => expect(kindsOf(s)).toContain('call.bound'), { timeout: 5000 })
    const effects = [{ action: intent.action, pending: kept.pending, authority }]
    ok(await append(loop, 'associated', { append: [], effects }))
    await receive('result', kept.entry, kept.material)
    await fed('processed', kept.pending, kept.result)
    await end()
    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
    const order = callOrder(s)
    const associated = order.entries.findIndex(
      entry => entry.kind === 'call.bound' && entry.body['association'] !== null,
    )
    expect(associated).toBeGreaterThan(order.bound)
    expect(associated).toBeLessThan(order.delivered)
    expect(order.delivered).toBeLessThan(order.processed)
    expect(
      order.entries
        .filter(entry => entry.kind === 'call.bound')
        .map(entry => entry.body['association'] !== null),
    ).toEqual([false, true])
  })

  it('the binding part whose reply is lost is sent again under its own operation and recalled; a restarted interpretation finds the binding in the session and does not send it again', async () => {
    const s = await scene('registered-where-processed-recalled')
    const sent: SessionLogCommitObservation[] = []
    const recalled: boolean[] = []
    const lose = { next: true }
    const c = await cordisScene(s, {
      commitLog: inner => async input => {
        sent.push(input.observation)
        const answer = await inner(input)
        if (input.observation.sequence !== null) return answer
        if (lose.next) {
          lose.next = false
          return fail({ kind: 'commit-unknown', operation: input.observation.operation })
        }
        if ('ok' in answer) recalled.push(answer.ok.recovered)
        return answer
      },
    })
    disposers.push(() => c.dispose())
    const coordinator = async () => succeed(s.access.principal)
    await processedWhereRegistered(s, c, 'tool')
    const first = createSessionJournalInterpretationPlugin<string>({ coordinator })
    const fiber = await c.mount(first.plugin)
    ok(await first.interpret(targetOf(s)))
    const bindings = sent.filter(observation => observation.sequence === null)
    expect(bindings.map(observation => observation.operation)).toEqual([
      bindings[0]!.operation,
      bindings[0]!.operation,
    ])
    expect(bindings[0]!.consequences.map(item => item.kind)).toEqual(['call-registration'])
    expect(recalled).toEqual([true])
    await fiber.dispose()

    const again = createSessionJournalInterpretationPlugin<string>({ coordinator })
    await c.mount(again.plugin)
    ok(await again.interpret(targetOf(s)))
    expect(sent.filter(observation => observation.sequence === null)).toHaveLength(2)
    const consume = await consuming(s, c, 'tool')
    ok(await consume())
    await settled(s)
    const order = callOrder(s)
    expect(order.bound).toBeLessThan(order.delivered)
    expect(order.delivered).toBeLessThan(order.processed)
    expect(order.entries.filter(entry => entry.kind === 'call.bound')).toHaveLength(1)
    const whole = sent.find(observation =>
      observation.consequences.some(item => item.kind === 'producer'),
    )
    expect(whole?.sequence).not.toBeNull()
    expect(whole?.consequences.map(item => item.kind)).toEqual(['producer'])
    expect(whole?.operation).not.toBe(bindings[0]!.operation)
  })
})

// verification/binding-order: the interpretation and the entries consumption each keep their own
// order; a processing that waited for a later delivery of its call would wait for ever here.
describe('an Agent event that processes a delivery', () => {
  it('waits for the delivery it processes, not for a later one of its call behind an entry of a call the Session has no binding of', async () => {
    const s = await scene('awaits-processed')
    const c = await cordisScene(s)
    disposers.push(() => c.dispose())
    const coordinator = async () => succeed(s.access.principal)
    const { wait, fed, receive } = await opening(s, c)
    const tool = toolCall(s.access.tenant, 'background')
    if (tool.entry.delivery.producer !== 'tool') throw new Error('fixture: a Tool entry')
    const consumer = { ...tool.entry.consumer, work: s.execution }
    const account = { ...tool.entry, consumer }
    const pending = { ...tool.pending, position: consumer }
    await wait('wait', pending)
    const placeholder = placeholderEntry(account)
    await receive('placeholder', placeholder, placeholderMaterial(s.access.tenant, placeholder))
    // Issued with no event that names it, as the Agent did before it named a call at its association.
    const other = toolCall(s.access.tenant, 'unnamed')
    const otherConsumer = { ...other.entry.consumer, work: s.execution }
    const issued = { ...other.pending, position: otherConsumer }
    await wait('issue-unnamed', issued, false)
    const unnamed = { ...other.entry, consumer: otherConsumer }
    const { material: _material, ...draft } = unnamed
    await receive('unnamed-account', unnamed, toolMaterialOf(s.access.tenant, draft))
    await fed('placeholder-processed', pending, {
      producer: { kind: 'tool', call: tool.call },
      version: 'placeholder',
      delivery: 'tdel_0',
      source: evidence('placeholder'),
    })
    const outcome = resultEntry(account)
    await receive('outcome', outcome, outcomeMaterial(s.access.tenant, outcome))
    await c.mount(
      createSessionToolLogConsumptionPlugin({ toolDeliveries: reader, coordinator }).plugin,
      {},
    )
    const interpretation = createSessionJournalInterpretationPlugin<string>({ coordinator })
    await c.mount(interpretation.plugin)
    ok(await interpretation.interpret(targetOf(s)))
    await vi.waitFor(() => expect(callOrder(s).processed).toBeGreaterThanOrEqual(0), {
      timeout: 5000,
    })
    expect(kindsOf(s)).toContain('call.backgrounded')
  })
})

// A late delivery to an execution that ended with a call still out: the reader that consumes it may
// hold no view of that execution, and finds it from the source of the material.
describe('a material kept after its execution ended', () => {
  it('is read by its source from a reader whose book does not hold that execution', async () => {
    const s = await scene('material-of-ended')
    const c = await cordisScene(s)
    disposers.push(() => c.dispose())
    const { wait, backgrounded, end, receive } = await opening(s, c)
    const tool = toolCall(s.access.tenant, 'background')
    if (tool.entry.delivery.producer !== 'tool') throw new Error('fixture: a Tool entry')
    const consumer = { ...tool.entry.consumer, work: s.execution }
    const account = { ...tool.entry, consumer }
    const pending = { ...tool.pending, position: consumer }
    await wait('wait', pending)
    const placeholder = placeholderEntry(account)
    await receive('placeholder', placeholder, placeholderMaterial(s.access.tenant, placeholder))
    await backgrounded('placeholder-held', pending)
    await end()
    const outcome = resultEntry(account)
    const material = outcomeMaterial(s.access.tenant, outcome)
    await receive('outcome', outcome, material)
    const page = ok(
      await s.fresh().entries.read({ ...s.access, execution: s.execution, after: null, limit: 10 }),
    )
    const kept = page.items.flatMap(({ entry }) =>
      entry.kind === 'received' && entry.delivery.key.kind === 'result' ? [entry.material] : [],
    )
    expect(kept).toHaveLength(1)
    expect(await s.fresh().materials.read({ ...s.access, source: kept[0]! })).toEqual(
      succeed(material),
    )
  })
})

// The coordinator closes the Run because the Agent refused to resume it; the execution record stays as it is.
async function boundRun(s: SqlScene): Promise<void> {
  const work = ok(await s.port.readWork(s.sessionAccess))
  if (work.run.kind !== 'active') throw new Error('an active Run expected')
  ok(
    await s.port.commit({
      access: s.sessionAccess,
      command: {
        kind: 'finishRun',
        input: {
          ...s.sessionAccess,
          operation: operationId('bound'),
          run: work.run.run,
          expected: work.run.revision,
          bounded: {
            kind: 'drive-refused',
            failure: 'invalid',
            field: 'execution',
            reason: 'halted 3 times at call-1 on invalid',
            inputs: [],
          },
        },
      },
      guards: [],
    }),
  )
}

describe('an abandoned execution and the calls still out under its name (Agent SPEC「放弃」)', () => {
  it('voids a call no result came for: the Session holds none of the execution, acknowledges its end, and the record settles though the callee never answers', async () => {
    const s = await scene('abandon-call-out')
    const f = await interpreting(s)
    const { wait, ports } = await opening(s, f.c)
    const tool = toolCall(s.access.tenant, 'lost')
    const consumer = { ...tool.entry.consumer, work: s.execution }
    await wait('wait', { ...tool.pending, position: consumer })
    await f.interpret()
    expect(ok(await s.port.readWork(s.sessionAccess)).callRegistrations).toHaveLength(1)
    await boundRun(s)

    ok(
      await ports.journal.abandon({
        ...s.access,
        execution: s.execution,
        operation: operation('abandon'),
        cause: evidence('abandon-cause'),
      }),
    )
    await f.interpret()

    const head = await settled(s)
    expect(head.acknowledged).toBe(head.emitted)
    expect(kindsOf(s).filter(kind => kind === 'call.voided')).toHaveLength(1)
    expect(ok(await s.port.readWork(s.sessionAccess)).callRegistrations).toEqual([])
  })
})
