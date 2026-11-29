// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { replyText, type W2World } from './w2-world.ts'
import {
  cancelRun,
  openLoop,
  recordUntilSettled,
  silent,
  backgroundConsumption,
  takenAsInput,
} from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

describe('a loop execution that Session cancels', () => {
  it('ends cancelled without waking its decider again; what it dispatched is not cancelled, and its result goes to the custodian', async () => {
    const child = Promise.withResolvers<void>()
    const never = Promise.withResolvers<void>()
    const dispatcher: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'CHILD.md' } })
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish', 'never reached')
    }
    const w = await openLoop(worlds, dispatcher, {
      model: silent,
      tool: index =>
        index === 0
          ? {
              content: [replyText('child', 'the child is done')],
              background: true,
              hold: child.promise,
            }
          : index === 1
            ? { content: [replyText('read', 'read')], hold: never.promise }
            : { content: [replyText(`read-${index}`, 'read')] },
    })
    await w.createSession('loop-cancel')
    await w.accept('in-1', 'dispatch and read')
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    const execution = await w.execution()
    const consumption = await backgroundConsumption(w)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const before = await recordUntilSettled(w, execution, 1500)
    child.resolve()
    await w.until(async () => await takenAsInput(w, consumption), 15_000)
    await w.until(() => w.endedRuns().length === 2, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['cancelled', 'completed'])
    const kinds = before.entries.map(entry => entry.kind)
    const cancelled = kinds.indexOf('cancelled')
    expect(cancelled).toBeGreaterThan(0)
    expect(before.entries.slice(cancelled)).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'custody', call: 3, why: 'cancel' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(before.entries.slice(0, cancelled)).toContainEqual({
      kind: 'custody',
      call: 2,
      action: null,
      why: 'background',
    })
  })

  it('does not end while a model call it waits for was taken or not is unknown, though the Run is cancelled', async () => {
    const never = Promise.withResolvers<void>()
    const talker: LoopScript = async call => {
      await call('take')
      await call('model')
      return call('finish', 'never reached')
    }
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('r', 'too late')], reason: 'stop', hold: never.promise }),
      tool: () => ({ content: [] }),
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            await models.calls.admit(input)
            throw new Error('the answer of admission was lost on the way back')
          },
          async contact() {
            throw new Error('the Model cannot say')
          },
        },
      }),
    })
    await w.createSession('loop-cancel-unknown')
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    const execution = await w.execution()
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const held = await recordUntilSettled(w, execution, 3000)
    const kinds = held.entries.map(entry => entry.kind)
    expect(held.settled).toBe(false)
    // Nothing follows the cancellation: no call issued, no pass opened, no custody, no end.
    expect(kinds.slice(kinds.indexOf('cancelled'))).toEqual(['cancelled'])
  })
})
