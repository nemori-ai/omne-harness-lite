import { loopsOf } from './line-through/test-loops.ts'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeInputId,
  type AcceptedInput,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { unchosenLoops, straightLoop, NO_STANDING } from '@omne-harness/agent-contract/testing'
import { judgeMessage, parseMessageId } from '@omne-harness/message'
import { fail, succeed } from '@omne-harness/operation-result'
import { afterEach, expect, it } from 'vitest'
import {
  IDLE_MS,
  caller,
  definitions,
  ok,
  openWorld,
  slotOf,
  turns,
  type World,
  recordedLoop,
} from './host-support.ts'

const opened: World[] = []
afterEach(async () => {
  for (const host of opened.splice(0)) await host.dispose()
})

function initial(text = 'hello'): AcceptedInput {
  const id = parseMessageId(`msg_${'a'.repeat(24)}`)
  if (!id.ok) throw new Error('invalid fixture message id')
  const judged = judgeMessage({
    role: 'user',
    id: id.value,
    blocks: [{ kind: 'text', id: 'blk_1', visibility: { toHuman: true, toModel: true }, text }],
  })
  if (!('ok' in judged)) throw new Error('fixture message refused')
  return {
    id: ok(decodeInputId('reserved-input')),
    content: judged.ok,
    source: null,
    priority: 'ordinary',
  }
}

it('the loop engine keeps an opening slot out of idle reclamation, then releases a refused slot', async () => {
  const opening = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const loops = unchosenLoops<unknown>()
  const host = await openWorld({
    loops: {
      ...loops,
      journal: {
        ...loops.journal,
        async openLoop() {
          entered.resolve()
          await opening.promise
          return fail({ kind: 'unavailable', owner: 'test-journal', diagnostic: 'open refused' })
        },
      },
    },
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
    attendance: 'attended',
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

it('the loop engine keeps the slot of an opening whose commit is unknown, and submits that opening again as it was when asked the same', async () => {
  const execution = ok(decodeAgentExecutionId('unknown-opening'))
  const submitted: unknown[] = []
  let known = false
  const loops = unchosenLoops<unknown>()
  const recorded = recordedLoop(execution, [])
  const host = await openWorld({
    loops: {
      ...loops,
      journal: {
        ...recorded,
        async openLoop(input) {
          submitted.push(input)
          return known
            ? recorded.openLoop(input)
            : fail({ kind: 'commit-unknown', operation: input.operation })
        },
      },
    },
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
    extensions: [],
  })
  const { instance } = ok(await host.provision.acquire(slotOf('a')))
  const runtime = ok(await host.directory.resolve({ ...caller('a'), instance }))
  const invoke = () =>
    runtime.invoke({
      ...caller('a'),
      execution,
      operation: ok(decodeAgentOperationId('unknown-invoke')),
      initial: [initial()],
      grant: null,
      attendance: 'attended',
    })
  expect(await invoke()).toMatchObject({ failure: { kind: 'commit-unknown' } })
  host.advance(IDLE_MS + 1)
  await turns()
  expect(host.retired).toEqual([])
  const otherwise = (operation: string, text: string) =>
    runtime.invoke({
      ...caller('a'),
      execution,
      operation: ok(decodeAgentOperationId(operation)),
      initial: [initial(text)],
      grant: null,
      attendance: 'attended',
    })
  expect(await otherwise('another-invoke', 'hello')).toMatchObject({ failure: { kind: 'busy' } })
  expect(await otherwise('unknown-invoke', 'not the same')).toMatchObject({
    failure: { kind: 'conflict' },
  })
  expect(submitted).toHaveLength(1)
  known = true
  ok(await invoke())
  expect(submitted).toHaveLength(2)
  expect(submitted[1]).toEqual(submitted[0])
})

async function loopHost(entries: readonly LoopRecordEntry[]) {
  const loops = loopsOf({ stalled: straightLoop(['take']) })
  loops.choose('stalled')
  const execution = ok(decodeAgentExecutionId('loop-execution'))
  const host = await openWorld({ loops: { ...loops, journal: recordedLoop(execution, entries) } })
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
      attendance: 'attended',
    }),
  )
  await turns()
  host.advance(IDLE_MS + 1)
  await turns()
  return { host, instance }
}

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'stalled', version: '1', attendance: 'attended', closing: 'custody' },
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
    { kind: 'finished', standing: NO_STANDING, outcome: { kind: 'complete' } },
  ])
  await turns()
  expect(host.retired).toMatchObject([{ instance, reason: 'withdrawn' }])
})

it('the loop engine answers the resume of an execution whose record does not fold, instead of throwing', async () => {
  const execution = ok(decodeAgentExecutionId('unfolded-execution'))
  const loops = loopsOf({ stalled: straightLoop(['take']) })
  const issuedFirst: LoopRecordEntry = {
    kind: 'issued',
    call: 1,
    target: { kind: 'finish', outcome: { kind: 'complete' } },
  }
  // Session took the execution back: the attachment it resumes on stands.
  const host = await openWorld({
    loops: { ...loops, journal: recordedLoop(execution, [issuedFirst]) },
    journal: port => ({ ...port, attach: async () => succeed(null) as never }),
  })
  opened.push(host)
  const { instance } = ok(await host.provision.acquire(slotOf('a')))
  const runtime = ok(await host.directory.resolve({ ...caller('a'), instance }))
  const resumed = await runtime.resume({
    ...caller('a'),
    execution,
    operation: ok(decodeAgentOperationId('unfolded-resume')),
    recovery: null,
    grant: null,
  } as never)
  expect(resumed).toMatchObject({ failure: { kind: 'invalid', field: 'execution' } })
})
