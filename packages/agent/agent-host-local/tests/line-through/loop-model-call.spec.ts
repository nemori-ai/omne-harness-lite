// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelInvocationRef } from '@omne-harness/model-contract'
import { appendedTo } from './loop-world.ts'
import { hostService, openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const EVIDENCE = { owner: 'model', record: 'answer', revision: '1', digest: 'sha256:answer' }

async function world(hold?: Promise<unknown>) {
  const w = await openW2World({
    model: a =>
      a.index === 0 && hold !== undefined
        ? { parts: [replyText('first', 'the first reply')], reason: 'stop', hold }
        : { parts: [replyText(`reply-${a.index}`, 'a reply')], reason: 'stop' },
  })
  worlds.push(w)
  return { w, calls: hostService(w, 'models').calls, landed: appendedTo(w) }
}

describe('a main model request', () => {
  it('stops the execution when it is ready before before_model_call has passed', async () => {
    const { w } = await world()
    const requests = hostService(w, 'requests')
    const prepare = requests.prepare.bind(requests)
    requests.prepare = input =>
      prepare(input.beforeModelCall === null ? { ...input, beforeModelCall: [] } : input)
    await w.createSession('model-ready-early')
    await w.accept('in-1', 'say something')
    await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    expect(await w.runEnd(ended!.run)).toMatchObject({
      failure: { kind: 'node-failed', category: 'invariant' },
    })
    expect(w.modelCalls).toHaveLength(0)
  })
})

describe('a main model call the Model does not take', () => {
  it('waits while the Model cannot take it now, then asks again under the same identity', async () => {
    const { w, calls } = await world()
    const admit = calls.admit.bind(calls)
    let down = true
    const asked: string[] = []
    const at: string[] = []
    calls.admit = input => {
      asked.push(`${input.call}/${input.operation}`)
      at.push(w.clock.now())
      return down
        ? Promise.resolve({
            failure: { kind: 'unavailable', dependency: 'upstream', diagnostic: 'busy' },
          })
        : admit(input)
    }
    await w.createSession('model-unavailable')
    await w.accept('in-1', 'say something')
    await w.until(() => asked.length >= 4, 15_000)
    // A dependency wait, not a spin: past the wake the issuing commit itself brings, each ask comes at a later check.
    expect(new Set(at.slice(0, 4)).size).toBeGreaterThanOrEqual(3)
    down = false
    await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(new Set(asked).size).toBe(1)
  })

  it('ends the Run failed as refused by the Model when it refuses the call outright', async () => {
    const { w, calls } = await world()
    calls.admit = () => Promise.resolve({ failure: { kind: 'denied', action: 'admit' } as const })
    await w.createSession('model-refused')
    await w.accept('in-1', 'say something')
    await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    expect(await w.runEnd(ended!.run)).toEqual({
      conclusion: 'fail',
      failure: { kind: 'model-refused', failure: 'denied' },
      standing: expect.any(Object),
    })
  })

  it('voids the intent the Model took no call of and sends it again under a new identity', async () => {
    const hold = Promise.withResolvers<void>()
    const { w, calls, landed } = await world(hold.promise)
    const contact = calls.contact.bind(calls)
    let forget: ModelInvocationRef | 'next' | null = null
    calls.contact = input => {
      if (forget === 'next') forget = input.reference
      return forget === input.reference
        ? Promise.resolve({ ok: { kind: 'not-accepted' as const } })
        : contact(input)
    }
    try {
      await w.createSession('model-not-accepted')
      await w.accept('in-1', 'say something')
      await w.until(() => w.modelCalls.length === 1, 15_000)
      forget = 'next'
      await w.until(() => w.modelCalls.length === 2, 15_000)
      expect(w.modelCalls[1]).not.toBe(w.modelCalls[0])
      await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
      expect(await w.lastOutcome()).toBe('completed')
      const voided = landed.flatMap(entry => (entry.kind === 'voided' ? [entry] : []))
      expect(voided).toEqual([
        expect.objectContaining({ cause: 'not-accepted', again: expect.stringMatching(/-a1$/) }),
      ])
      const again = voided[0]?.again
      expect(landed).toContainEqual(
        expect.objectContaining({ kind: 'issued', target: { kind: 'model', action: again } }),
      )
      // Session reads the void and takes the first attempt's call out of its open work.
      expect(await w.logOf(['call.voided'])).toHaveLength(1)
    } finally {
      hold.resolve()
    }
  })

  it('voids a lost call in the commit that answers it lost', async () => {
    const hold = Promise.withResolvers<void>()
    const { w, calls, landed } = await world(hold.promise)
    const contact = calls.contact.bind(calls)
    let lost: ModelInvocationRef | 'next' | null = null
    calls.contact = input => {
      if (lost === 'next') lost = input.reference
      return lost === input.reference
        ? Promise.resolve({ ok: { kind: 'lost' as const, evidence: EVIDENCE } })
        : contact(input)
    }
    try {
      await w.createSession('model-lost')
      await w.accept('in-1', 'say something')
      await w.until(() => w.modelCalls.length === 1, 15_000)
      lost = 'next'
      await w.until(() => w.modelCalls.length === 2, 15_000)
      const at = landed.findIndex(entry => entry.kind === 'voided')
      expect(landed[at]).toMatchObject({ kind: 'voided', cause: 'lost', again: null })
      expect(landed[at + 1]).toMatchObject({ kind: 'fed', answer: { value: { lost: true } } })
      await w.until(async () => (await w.logOf(['call.voided'])).length === 1, 15_000)
    } finally {
      hold.resolve()
    }
  })
})
