// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { replyText, toolCallBlock, type W2World } from './w2-world.ts'
import {
  appendedTo,
  cancelRun,
  loopJournal,
  openLoop,
  recordUntilSettled,
  silent,
  backgroundConsumption,
  stopToolCall,
  takenAsInput,
  toolReferenceAt,
  toolTakesControls,
  twoCallsOut,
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

  it('recognises a tool call whose association is not known before it hands the call over: the execution settles', async () => {
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish', 'never reached')
    }
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
    })
    let execution: Awaited<ReturnType<W2World['execution']>> | null = null
    // The first hand-over is lost on the way: the record keeps the intent alone, and the cancel lands meanwhile.
    w.tools.invoke.once(async () => {
      execution = await w.execution()
      await cancelRun(w, 'cancel-1')
      return { kind: 'association-unknown' }
    })
    const landed = appendedTo(w)
    await w.createSession('loop-cancel-intent')
    await w.accept('in-1', 'read it')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    if (execution === null) throw new Error('the call was never handed over')
    const { settled } = await recordUntilSettled(w, execution, 5000)
    const [first, again] = w.tools.invoke.calls
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(again).toEqual(first)
    expect(settled).toBe(true)
    const kinds = landed.map(entry => entry.kind)
    expect(landed.slice(kinds.indexOf('cancelled'))).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'custody', call: 2, why: 'cancel' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
  })

  it('answers an intent Tool refuses when it is recognised after the cancel: no custody waits on it', async () => {
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish', 'never reached')
    }
    const w = await openLoop(worlds, reader, { model: silent, tool: () => ({ content: [] }) })
    let execution: Awaited<ReturnType<W2World['execution']>> | null = null
    w.tools.invoke.once(async () => {
      execution = await w.execution()
      await cancelRun(w, 'cancel-1')
      return { kind: 'association-unknown' }
    })
    w.tools.invoke.once(async () => ({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'arguments', reason: 'refused' },
    }))
    const landed = appendedTo(w)
    await w.createSession('loop-cancel-refused')
    await w.accept('in-1', 'read it')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    if (execution === null) throw new Error('the call was never handed over')
    const { settled } = await recordUntilSettled(w, execution, 5000)
    expect(settled).toBe(true)
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(landed.slice(-3)).toMatchObject([
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: { ok: false } } },
      { kind: 'cancelled' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(landed.some(entry => entry.kind === 'custody')).toBe(false)
  })

  it('answers an action of a batch Tool refuses after the cancel with its slot alone: no message is written once the cancel stands', async () => {
    const actor: LoopScript = async call => {
      await call('take')
      const reply = (await call('model')) as Readonly<{
        actions: readonly Readonly<{ id: string }>[]
      }>
      await call('act', { ids: reply.actions.map(action => action.id) })
      return call('finish', 'never reached')
    }
    const w = await openLoop(worlds, actor, {
      model: () => ({ parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }),
      tool: () => ({ content: [] }),
    })
    let execution: Awaited<ReturnType<W2World['execution']>> | null = null
    w.tools.invoke.once(async () => {
      execution = await w.execution()
      await cancelRun(w, 'cancel-1')
      return { kind: 'association-unknown' }
    })
    w.tools.invoke.once(async () => ({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'arguments', reason: 'refused' },
    }))
    const landed = appendedTo(w)
    await w.createSession('loop-cancel-act-refused')
    await w.accept('in-1', 'read it')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    if (execution === null) throw new Error('the call was never handed over')
    const { settled } = await recordUntilSettled(w, execution, 5000)
    expect(settled).toBe(true)
    expect(landed.slice(-3)).toMatchObject([
      { kind: 'slot', slot: { kind: 'refused' } },
      { kind: 'cancelled' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
  })

  it('answers a model call the Model never took once the cancel stands, and does not send it again', async () => {
    const never = Promise.withResolvers<void>()
    const talker: LoopScript = async call => {
      await call('take')
      await call('model')
      return call('finish', 'never reached')
    }
    let cancelled = false
    let admits = 0
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('r', 'too late')], reason: 'stop', hold: never.promise }),
      tool: () => ({ content: [] }),
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            admits += 1
            throw new Error(
              `the answer of admission ${String(input.call)} was lost on the way back`,
            )
          },
          async contact() {
            return { ok: { kind: cancelled ? 'not-accepted' : 'unknown' } }
          },
        },
      }),
    })
    const landed = appendedTo(w)
    await w.createSession('loop-cancel-not-taken')
    await w.accept('in-1', 'say something')
    await w.until(() => admits === 1, 15_000)
    const execution = await w.execution()
    await cancelRun(w, 'cancel-1')
    cancelled = true
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const { settled } = await recordUntilSettled(w, execution, 5000)
    expect(admits).toBe(1)
    expect(landed.slice(-3)).toMatchObject([
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: { ok: false } } },
      { kind: 'cancelled' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(landed.some(entry => entry.kind === 'custody')).toBe(false)
    expect(settled).toBe(true)
  })

  it('leaves one end when a cancel stands while the end is being written: the record and the Run both say cancelled', async () => {
    const talker: LoopScript = async call => {
      await call('take')
      await call('model')
      return call('finish', 'done')
    }
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('r', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
    })
    const gate = Promise.withResolvers<void>()
    let held = false
    const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      if (!held && String(input.operation).endsWith('-finish')) {
        held = true
        await gate.promise
      }
      return append(input)
    }
    const landed = appendedTo(w)
    await w.createSession('loop-cancel-race')
    await w.accept('in-1', 'say something')
    await w.until(() => held, 15_000)
    const execution = await w.execution()
    await cancelRun(w, 'cancel-1')
    gate.resolve()
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const { settled } = await recordUntilSettled(w, execution, 5000)
    expect(settled).toBe(true)
    expect(landed.filter(entry => entry.kind === 'finished')).toEqual([
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['cancelled'])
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

describe('a loop execution cancelled with two calls out, one of them interrupted', () => {
  it('NoInternalDeadlock: it settles all the same: the record ends cancelled, each call is handed to the custodian and each result is saved', async () => {
    const pair = twoCallsOut()
    const w = await openLoop(worlds, pair.script, { model: silent, tool: pair.tool })
    const told: { reference: string; intent: string }[] = []
    toolTakesControls(w, told)
    const landed = appendedTo(w)
    await w.createSession('loop-cancel-two-out')
    await w.accept('in-1', 'read both')
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    await stopToolCall(w, toolReferenceAt(0), 'interrupt-a')
    await w.until(() => told.length > 0, 15_000)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    pair.open()
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 15_000)
    expect(landed.filter(entry => entry.kind === 'finished')).toEqual([
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(
      landed.flatMap(entry => (entry.kind === 'custody' ? [[entry.call, entry.why]] : [])),
    ).toEqual([
      [2, 'cancel'],
      [3, 'cancel'],
    ])
    const saved = await Promise.all(w.toolPushes)
    expect(saved).toHaveLength(2)
    expect(saved.every(answer => answer !== null && 'ok' in (answer as object))).toBe(true)
    expect(pair.heard).toEqual([])
  })
})
