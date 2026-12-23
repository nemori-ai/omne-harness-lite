// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import { testAdoption, testEvidence, testToolDefinition } from '@omne-harness/agent/testing'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { succeed } from '@omne-harness/operation-result'
import { appendedTo, entriesOf, openLoop, silent } from './loop-world.ts'
import { openW2World, preparedRequest, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
  finish: 'read',
})

// What goes to Tool carries the run's scope budget; only an action of a model's batch carries the batch decision.
it("hands a batch action over with the batch's decision and the scope budget, the program's own call with the budget alone", async () => {
  const actor = straightLoop(
    ['take', 'model', 'act', ['tool', 'read_file', { path: 'README.md' }]],
    { finish: 'read' },
  )
  let asked = 0
  const w = await openLoop(worlds, actor, {
    model: () =>
      asked++ === 0
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'done')], reason: 'stop' },
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  await w.createSession('tool-request-fields')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  const sent = w.tools.invoke.calls.map(({ request }) => ({
    budget: request.limits.scopeBudget,
    decided: request.batchDecision !== null,
  }))
  expect(sent).toEqual([
    { budget: 1, decided: true },
    { budget: 1, decided: false },
  ])
})

const actOnce = straightLoop(['take', 'model', 'act'], { finish: 'read' })
const suggesting = () =>
  ({ parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }) as const

type Asked = Parameters<typeof preparedRequest>[0]
const elsewhere = (input: Asked): Asked => ({ ...input, effectiveArguments: '{"path":"x"}' })
const otherTool = (input: Asked): Asked => ({ ...input, definition: testAdoption('w2-other') })
const otherCall = (input: Asked): Asked => ({
  ...input,
  consumer: { ...input.consumer, position: 'another-action' },
})

it.each([
  ['a batch action', 'arguments', actOnce, elsewhere],
  ['a batch action', 'definition', actOnce, otherTool],
  ['a batch action', 'consumer', actOnce, otherCall],
  ['the program call', 'arguments', reader, elsewhere],
])(
  'fails the execution when the trusted source prepares %s with other %s than allowed',
  async (_, field, loop, drift) => {
    const w = await openLoop(worlds, loop, {
      model: suggesting,
      tool: () => ({ content: [replyText('read', 'read')] }),
      toolRequests: { prepare: async input => ({ ok: preparedRequest(drift(input)) }) },
    })
    await w.createSession(`drift-${loop === reader ? 'program' : 'batch'}-${field}`)
    await w.accept('in-1', 'read it')
    await w.until(async () => (await w.lastOutcome()) === 'failed', 15_000)
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    const end = await w.runEnd(ended.run)
    expect(end).toMatchObject({
      conclusion: 'fail',
      failure: { kind: 'node-failed', category: 'rejected' },
    })
    expect(JSON.stringify(end)).toContain('is not the allowed action')
    expect(w.tools.invoke.calls).toHaveLength(0)
  },
)

it('hands Tool the request kept when the action was allowed, though the tool is described anew after that', async () => {
  let judged = false
  const described = (name: string) => testToolDefinition(testAdoption(name))
  const w = await openLoop(worlds, actOnce, {
    model: suggesting,
    tool: () => ({ content: [replyText('read', 'read')] }),
    toolRequests: {
      describe: async () => ({
        ok: { kind: 'tool', definition: described(judged ? 'w2-read_file-next' : 'w2-read_file') },
      }),
    },
  })
  w.admission.always(async () => {
    judged = true
    return succeed({ kind: 'allow', evidence: testEvidence('admission/allowed') })
  })
  await w.createSession('tool-request-kept')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  const sent = w.tools.invoke.calls.map(({ request }) => request.availability.definition)
  expect(sent).toEqual([testAdoption('w2-read_file')])
})

it('puts the answer a trusted source gave for a call into history as its result, not as a permission left undecided', async () => {
  const USAGE = 'usage: read_file --path <file>'
  const actor = straightLoop(['take', 'model', 'act', 'model'], { finish: 'read' })
  let asked = 0
  const w = await openLoop(worlds, actor, {
    model: () =>
      asked++ === 0
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'done')], reason: 'stop' },
    tool: () => ({ content: [replyText('read', 'read')] }),
    toolRequests: { describe: async () => ({ ok: { kind: 'answered', text: USAGE } }) },
  })
  await w.createSession('tool-answered')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  const texts = (await w.modelView()).flatMap(message =>
    message.role === 'tool'
      ? message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
      : [],
  )
  expect(texts).toEqual([USAGE])
  expect(w.tools.invoke.calls).toHaveLength(0)
})

// A call whose arguments cannot be read never runs and asks no one; the calls beside it do, and the model is told.
it('answers a call whose arguments cannot be read without running it, and runs the one beside it', async () => {
  const broken = { ...toolCallBlock('call-broken'), kind: 'tool_call_unparsed', raw: '{"path":' }
  Reflect.deleteProperty(broken, 'arguments')
  const actor = straightLoop(['take', 'model', 'act', 'model'], { finish: 'read' })
  let asked = 0
  const w = await openLoop(worlds, actor, {
    model: () =>
      asked++ === 0
        ? {
            parts: [broken as ReturnType<typeof toolCallBlock>, toolCallBlock('call-read')],
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('said', 'done')], reason: 'stop' },
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  await w.createSession('tool-unparsed')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  expect(w.tools.invoke.calls).toHaveLength(1)
  const view = await w.modelView()
  expect(view.flatMap(message => (message.role === 'assistant' ? message.blocks : []))).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'tool_call_unparsed',
        callId: 'call-broken',
        raw: '{"path":',
      }),
    ]),
  )
  expect(
    view.flatMap(message =>
      message.role === 'tool'
        ? message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
        : [],
    ),
  ).toEqual([expect.stringMatching(/did not run.*could not be read as JSON/s), 'read'])
})

// A port that refuses to judge the program's own call leaves it undecided: the call is blocked, the run goes on.
const blockedBy = async (w: W2World, landed: readonly { kind: string }[]) => {
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  return landed.flatMap(entry => {
    const fed = entry as Readonly<{ kind: string; answer?: { value?: { blocked?: string } } }>
    return fed.kind === 'fed' && fed.answer?.value?.blocked !== undefined
      ? [fed.answer.value.blocked]
      : []
  })
}

it('blocks the program call the request source refuses to describe, and goes on', async () => {
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
    toolRequests: { describe: async () => ({ failure: { kind: 'denied', action: 'describe' } }) },
  })
  const landed = appendedTo(w)
  await w.createSession('tool-describe-denied')
  await w.accept('in-1', 'read it')
  expect(await blockedBy(w, landed)).toEqual(['tool-requests'])
})

it('blocks the program call the admission port refuses to judge, and goes on', async () => {
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  w.admission.always(async () => ({ failure: { kind: 'denied', action: 'admit' } }))
  const landed = appendedTo(w)
  await w.createSession('tool-admission-denied')
  await w.accept('in-1', 'read it')
  expect(await blockedBy(w, landed)).toEqual(['admission'])
})

it('blocks the program call admission cannot decide, instead of waiting on it', async () => {
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  w.admission.always(async () =>
    succeed({ kind: 'undecidable', diagnostic: 'no rule matches this deployment' }),
  )
  const landed = appendedTo(w)
  await w.createSession('tool-admission-undecidable')
  await w.accept('in-1', 'read it')
  expect(await blockedBy(w, landed)).toEqual(['admission'])
})

// A hand-over Tool cannot answer now is waited on and sent again as it was; only a definite refusal answers the call.
it('waits on a Tool that cannot answer now and sends the same request again: the action is not refused', async () => {
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  w.tools.invoke.once(async () => ({
    kind: 'rejected',
    failure: { kind: 'unavailable', dependency: 'tool', diagnostic: 'not now' },
  }))
  const landed = appendedTo(w)
  await w.createSession('tool-unavailable')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  const [first, again] = w.tools.invoke.calls
  expect(w.tools.invoke.calls).toHaveLength(2)
  expect(again).toEqual(first)
  expect(landed.filter(entry => entry.kind === 'slot' || entry.kind === 'fed')).not.toContainEqual(
    expect.objectContaining({ answer: expect.objectContaining({ kind: 'rejected' }) }),
  )
})

it('takes a hand-over that throws as an unknown association, recognised by the same request: no node fault', async () => {
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  w.tools.invoke.once(async () => {
    throw new Error('the answer was lost on the way back')
  })
  await w.createSession('tool-throws')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  const [first, again] = w.tools.invoke.calls
  expect(w.tools.invoke.calls).toHaveLength(2)
  expect(again).toEqual(first)
})

it('recovers a call Tool refuses after a hand-over whose answer was lost: no refusal, the same request again', async () => {
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  w.tools.invoke.once(async () => ({ kind: 'association-unknown' }))
  w.tools.invoke.once(async () => ({
    kind: 'rejected',
    failure: { kind: 'conflict', operation: 'tool-op' as never },
  }))
  const landed = appendedTo(w)
  await w.createSession('tool-refused-after-unknown')
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  const [first, ...again] = w.tools.invoke.calls
  expect(again).toEqual([first, first])
  expect(landed.filter(entry => entry.kind === 'fed')).not.toContainEqual(
    expect.objectContaining({
      answer: expect.objectContaining({ value: expect.objectContaining({ ok: false }) }),
    }),
  )
})

it('completes the Run after the Tool refused an action for good', async () => {
  const answer = Promise.withResolvers<void>()
  const w = await openW2World({
    model: a =>
      a.index === 0
        ? { parts: [toolCallBlock('refused-tool')], reason: 'tool-suggestions' }
        : {
            parts: [replyText(`reply-${a.index}`, 'done without the tool')],
            reason: 'stop',
            hold: answer.promise,
          },
  })
  let round: Promise<unknown> = Promise.resolve()
  try {
    w.tools.invoke.always(async () => ({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'request', reason: 'the arguments do not match' },
    }))
    await w.createSession('tool-refused')
    round = w.runRound(1, 'use the tool and finish', 15_000)
    await w.until(() => w.modelCalls.length === 2, 15_000)
    const entries = await entriesOf(w, await w.execution())
    const slots = entries.flatMap(entry => (entry.kind === 'slot' ? [entry.slot] : []))
    expect(slots).toMatchObject([{ kind: 'refused' }])
    // The refusal voids the intent in the commit that slots it (Agent SPEC 123).
    const at = entries.findIndex(entry => entry.kind === 'voided')
    expect(entries[at]).toMatchObject({ kind: 'voided', cause: 'not-accepted', again: null })
    expect(entries[at + 1]).toMatchObject({ kind: 'slot', slot: { kind: 'refused' } })
    const paired = (await w.modelView()).flatMap(message =>
      message.blocks.flatMap(block => (block.kind === 'tool_result' ? [block.callId] : [])),
    )
    expect(paired).toEqual(['refused-tool'])
    answer.resolve()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(w.modelCalls).toHaveLength(2)
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toEqual({
      conclusion: 'complete',
      failure: null,
      standing: expect.any(Object),
    })
    await w.until(() => w.settled(ended.execution), 10_000)
  } finally {
    answer.resolve()
    await round.catch(() => undefined)
    await w.close()
  }
})
