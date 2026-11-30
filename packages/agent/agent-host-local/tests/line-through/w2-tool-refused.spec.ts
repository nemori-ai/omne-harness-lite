// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { appendedTo, entriesOf, openLoop, silent } from './loop-world.ts'
import { openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const reader: LoopScript = async call => {
  await call('take')
  await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
  return call('finish', 'read')
}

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
    const slots = (await entriesOf(w, await w.execution())).flatMap(entry =>
      entry.kind === 'slot' ? [entry.slot] : [],
    )
    expect(slots).toMatchObject([{ kind: 'refused' }])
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
    expect(await w.runEnd(ended.run)).toEqual({ conclusion: 'complete', failure: null })
    await w.until(() => w.settled(ended.execution), 10_000)
  } finally {
    answer.resolve()
    await round.catch(() => undefined)
    await w.close()
  }
})
