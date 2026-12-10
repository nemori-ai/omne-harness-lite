// @module-tag slow
import { expect, it } from 'vitest'
import type { ModelInvocationRef } from '@omne-harness/model-contract'
import { appendedTo } from './loop-world.ts'
import { hostService, openW2World, replyText } from './w2-world.ts'

const LOCK = { owner: 'test-host', record: 'state-lock', revision: '1', digest: 'sha256:lock' }

it('closes a main call the Model lost in the Session log Journal, and a new call completes the Run', async () => {
  const hold = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let lost: ModelInvocationRef | 'next' | null = null
  const w = await openW2World({
    model: a =>
      a.index === 0
        ? { parts: [replyText('late', 'the late reply')], reason: 'stop', hold: hold.promise }
        : {
            parts: [replyText(`reply-${a.index}`, 'the second reply')],
            reason: 'stop',
            hold: second.promise,
          },
  })
  const { calls } = hostService(w, 'models')
  const contact = calls.contact.bind(calls)
  calls.contact = input => {
    if (lost === 'next') lost = input.reference
    return lost === input.reference
      ? Promise.resolve({ ok: { kind: 'lost' as const, evidence: LOCK } })
      : contact(input)
  }
  const landed = appendedTo(w)
  try {
    await w.createSession('lost-call')
    await w.accept('in-1', 'the first input')
    await w.until(() => w.modelCalls.length === 1, 10_000)
    const first = await w.execution()

    // The next wait that hears nothing asks the Model whether it still holds the call: it lost it.
    lost = 'next'
    await w.until(() => w.modelCalls.length === 2, 15_000)
    expect(w.modelCalls[1]).not.toBe(w.modelCalls[0])
    expect(lost).not.toBe('next')
    const fed = landed.flatMap(entry =>
      entry.kind === 'fed' && entry.answer.kind === 'inline' ? [entry.answer.value] : [],
    )
    expect(fed).toContainEqual(expect.objectContaining({ ok: false, lost: true }))

    second.resolve()
    await w.until(async () => (await w.lastOutcome()) !== null, 20_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toHaveLength(2)
    expect(w.endedRuns()).toHaveLength(1)
    const [ended] = w.endedRuns()
    expect(ended?.execution).toBe(first)
    expect(await w.runEnd(ended!.run)).toEqual({
      conclusion: 'complete',
      failure: null,
      standing: expect.any(Object),
    })
    await w.until(() => w.settled(first), 10_000)
  } finally {
    hold.resolve()
    second.resolve()
    await w.close()
  }
})
