import { agentEvaluator } from '@omne-harness/agent'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeExecutionAttachmentId,
  decodeInputId,
  type AcceptedInput,
  type AgentLoopJournal,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scriptedLoops } from '@omne-harness/agent-contract/testing'
import { judgeMessage, parseMessageId } from '@omne-harness/message'
import { fail, succeed } from '@omne-harness/operation-result'
import { afterEach, expect, it } from 'vitest'
import {
  IDLE_MS,
  caller,
  definitions,
  ok,
  openWorld,
  scope,
  slotOf,
  turns,
  type World,
} from './host-support.ts'

const opened: World[] = []
afterEach(async () => {
  for (const host of opened.splice(0)) await host.dispose()
})

function initial(): AcceptedInput {
  const id = parseMessageId(`msg_${'a'.repeat(24)}`)
  if (!id.ok) throw new Error('invalid fixture message id')
  const judged = judgeMessage({
    role: 'user',
    id: id.value,
    blocks: [
      { kind: 'text', id: 'blk_1', visibility: { toHuman: true, toModel: true }, text: 'hello' },
    ],
  })
  if (!('ok' in judged)) throw new Error('fixture message refused')
  return {
    id: ok(decodeInputId('reserved-input')),
    content: judged.ok,
    source: null,
    priority: 'ordinary',
  }
}

it('the real runtime keeps an opening slot out of idle reclamation, then releases a refused slot', async () => {
  const opening = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const host = await openWorld({
    journal: port => ({
      ...port,
      async open() {
        entered.resolve()
        await opening.promise
        return fail({ kind: 'unavailable', owner: 'test-journal', diagnostic: 'open refused' })
      },
    }),
  })
  opened.push(host)
  host.controls.adoptions.define(definitions.first, {
    definition: {
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on what the person asks for.',
      name: 'test',
      references: [],
      attributes: [],
    },
    evaluator: agentEvaluator,
    extensions: [],
  })
  const { instance } = ok(await host.provision.acquire(slotOf('a')))
  const runtime = ok(await host.directory.resolve({ ...caller('a'), instance }))
  const pending = runtime.invoke({
    ...caller('a'),
    execution: ok(decodeAgentExecutionId('reserved-execution')),
    operation: ok(decodeAgentOperationId('reserved-invoke')),
    initial: [initial()],
    grant: null,
  })
  try {
    await entered.promise
    host.advance(IDLE_MS + 1)
    await turns()
    expect(host.controls.access.check.calls.filter(call => call.operation === 'quiesce')).toEqual(
      [],
    )
    expect(host.retired).toEqual([])
    ok(await host.directory.resolve({ ...caller('a'), instance }))
  } finally {
    opening.resolve()
  }
  expect(await pending).toMatchObject({ failure: { kind: 'unavailable' } })
  host.advance(IDLE_MS + 1)
  await turns()
  expect(host.retired).toMatchObject([{ instance, reason: 'withdrawn' }])
})

it('an invoke awaiting access cannot admit after idle reclamation starts', async () => {
  let opens = 0
  const host = await openWorld({
    journal: port => ({
      ...port,
      async open() {
        opens += 1
        return fail({ kind: 'invalid', field: 'value', reason: 'late admission' })
      },
    }),
  })
  opened.push(host)
  host.controls.adoptions.define(definitions.first, {
    definition: {
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on what the person asks for.',
      name: 'test',
      references: [],
      attributes: [],
    },
    evaluator: agentEvaluator,
    extensions: [],
  })
  const { instance } = ok(await host.provision.acquire(slotOf('a')))
  const runtime = ok(await host.directory.resolve({ ...caller('a'), instance }))
  const access = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  host.controls.access.check.once(async () => {
    entered.resolve()
    await access.promise
    return { kind: 'allowed', evidence: scope }
  })
  const pending = runtime.invoke({
    ...caller('a'),
    execution: ok(decodeAgentExecutionId('late-execution')),
    operation: ok(decodeAgentOperationId('late-invoke')),
    initial: [initial()],
    grant: null,
  })
  try {
    await entered.promise
    host.advance(IDLE_MS + 1)
    await turns()
    expect(host.retired).toMatchObject([{ instance, reason: 'withdrawn' }])
  } finally {
    access.resolve()
  }
  expect(await pending).toMatchObject({ failure: { kind: 'unavailable' } })
  expect(opens).toBe(0)
})

async function loopHost(entries: readonly LoopRecordEntry[]) {
  const loops = scriptedLoops<unknown>({ stalled: () => new Promise<null>(() => undefined) })
  loops.choose('stalled')
  const evidence = { owner: 'test-loops', record: 'r', revision: '1', digest: 'sha256:r' }
  const execution = ok(decodeAgentExecutionId('loop-execution'))
  const journal: AgentLoopJournal<unknown> = {
    openLoop: async input =>
      succeed({
        receipt: {
          operation: input.operation,
          execution,
          revision: '1',
          evidence,
          state: 'applied',
        },
        authority: {
          execution,
          executionAttachment: ok(decodeExecutionAttachmentId('loop-attachment')),
          instance: input.runtime.instance,
          generation: '1',
          source: evidence,
        },
      }) as never,
    appendLoop: async () => fail({ kind: 'unavailable', owner: 'test-loops', diagnostic: 'none' }),
    loadLoop: async () =>
      succeed({
        revision: '1',
        entries,
        inputWatermark: evidence,
        effects: [],
        controls: [],
      }) as never,
  }
  const host = await openWorld({ loops: { ...loops, journal } })
  opened.push(host)
  host.controls.adoptions.define(definitions.first, {
    definition: {
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on what the person asks for.',
      name: 'test',
      references: [],
      attributes: [],
    },
    evaluator: agentEvaluator,
    extensions: [],
  })
  const { instance } = ok(await host.provision.acquire(slotOf('a')))
  const runtime = ok(await host.directory.resolve({ ...caller('a'), instance }))
  ok(
    await runtime.invoke({
      ...caller('a'),
      execution,
      operation: ok(decodeAgentOperationId('loop-invoke')),
      initial: [initial()],
      grant: null,
    }),
  )
  await turns()
  host.advance(IDLE_MS + 1)
  await turns()
  return { host, instance }
}

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'stalled', version: '1', startedAt: 0, seed: 1 },
}

it('keeps an instance out of idle reclamation while a loop execution of it is driven', async () => {
  const { host } = await loopHost([ADOPTED])
  expect(host.quiesced).toEqual([])
  expect(host.retired).toEqual([])
})

it('gives the instance back to idle reclamation once its loop execution has ended', async () => {
  const { host, instance } = await loopHost([
    ADOPTED,
    { kind: 'issued', call: 1, target: { kind: 'finish', outcome: { kind: 'complete' } } },
    { kind: 'finished', outcome: { kind: 'complete' } },
  ])
  await turns()
  expect(host.retired).toMatchObject([{ instance, reason: 'withdrawn' }])
})
