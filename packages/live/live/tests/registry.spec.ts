import type {
  LegChange,
  LegInputFate,
  LegInputFatePort,
  LegRef,
  OfferInput,
  SessionInputPort,
} from '@omne-harness/live-contract'
import { legsConformance } from '@omne-harness/live-contract/testing'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LEG_POLICY,
  LEG_EXPIRY_MS,
  LEG_REGIVE_MS,
  LegRegistry,
  type LegTimers,
} from '../src/index.ts'

function manualTimers(): LegTimers & Readonly<{ advance(ms: number): void; pending(): number }> {
  let now = 0
  const queue = new Set<{ at: number; run: () => void }>()
  return {
    after(ms, run) {
      const entry = { at: now + ms, run }
      queue.add(entry)
      return () => queue.delete(entry)
    },
    advance(ms) {
      now += ms
      for (const entry of [...queue].sort((a, b) => a.at - b.at))
        if (entry.at <= now && queue.delete(entry)) entry.run()
    },
    pending: () => queue.size,
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const accept: SessionInputPort = async () => ({ kind: 'accepted' })
const asked: OfferInput = { tenant: 't', session: 's', login: 'me', request: 'r1', offer: 'o1' }

function world(sessionInput: SessionInputPort = accept, inputFate?: LegInputFatePort) {
  const timers = manualTimers()
  const legs = new LegRegistry({ sessionInput, timers, ...(inputFate ? { inputFate } : {}) })
  return { legs, timers }
}

async function open(legs: LegRegistry, input: OfferInput = asked): Promise<LegRef> {
  const reply = await legs.offer(input)
  if (reply.kind !== 'leg') throw new Error(JSON.stringify(reply))
  return reply.view.leg
}

function watch(legs: LegRegistry, leg: LegRef, login: string): LegChange[] {
  const seen: LegChange[] = []
  legs.subscribe({ tenant: leg.tenant, login, leg }, change => seen.push(change))
  return seen
}

const call = (leg: LegRef, name = 'c1') => ({ leg, tenant: leg.tenant, call: name })

describe('the registry conforms to the contract of legs', () => {
  it.each(legsConformance.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(async sessionInput => world(sessionInput).legs)
  })
})

describe('the reference', () => {
  it('names its tenant and session and cannot be guessed from another', async () => {
    const { legs } = world()
    const one = await open(legs)
    const two = await open(legs, { ...asked, session: 's2' })
    expect([one.tenant, one.session, two.session]).toEqual(['t', 's', 's2'])
    expect(one.leg).toMatch(/^[\w-]{24}$/u)
    expect(one.leg).not.toEqual(two.leg)
  })

  it('LV-3: another tenant taking it is answered as if there were no such leg', async () => {
    const { legs } = world()
    const leg = await open(legs)
    const stranger = await legs.take({ leg, tenant: 'other', call: 'c1' })
    const nothing = await legs.take(call({ ...leg, leg: 'missing' }))
    expect(stranger).toEqual(nothing)
    expect(stranger).toEqual({ kind: 'unavailable' })
    expect(await legs.take(call(leg))).toEqual({ kind: 'offer', offer: 'o1' })
  })
})

describe('the answer', () => {
  it('LV-8: reaches only the login that gave the offer', async () => {
    const { legs } = world()
    const leg = await open(legs)
    const mine = watch(legs, leg, 'me')
    const theirs = watch(legs, leg, 'someone-else')
    await legs.take(call(leg))
    expect(await legs.answer({ ...call(leg), answer: 'sdp-answer' })).toEqual({ kind: 'done' })
    const changes = [
      { kind: 'changed', view: { leg, state: 'ready' } },
      { kind: 'changed', view: { leg, state: 'taken' } },
    ]
    expect(mine).toEqual([
      ...changes,
      { kind: 'answer', leg, answer: 'sdp-answer' },
      { kind: 'changed', view: { leg, state: 'connected' } },
    ])
    expect(theirs).toEqual([...changes, { kind: 'changed', view: { leg, state: 'connected' } }])
  })

  it('LV-8: a watch that starts after the answer gets it only for the login that gave the offer', async () => {
    const { legs } = world()
    const leg = await open(legs)
    await legs.take(call(leg))
    await legs.answer({ ...call(leg), answer: 'sdp-answer' })
    const connected = { kind: 'changed', view: { leg, state: 'connected' } }
    expect(watch(legs, leg, 'someone-else')).toEqual([connected])
    expect(watch(legs, leg, 'me')).toEqual([
      { kind: 'answer', leg, answer: 'sdp-answer' },
      connected,
    ])
  })
})

describe('LV-2: a call that did not take the offer', () => {
  it('is refused when it answers, fails or closes the leg, and the leg stays as it was', async () => {
    const { legs } = world()
    const leg = await open(legs)
    const early = await legs.answer({ ...call(leg), answer: 'too-soon' })
    await legs.take(call(leg))
    const stranger = call(leg, 'c2')
    const replies = [
      await legs.answer({ ...stranger, answer: 'not-mine' }),
      await legs.notOpened({ ...stranger, cause: 'unreachable' }),
      await legs.closed({ ...stranger, outcome: 'completed' }),
    ]
    const notTaker = { kind: 'refused', reason: 'not-taker' }
    expect(early).toEqual({ kind: 'refused', reason: 'unreachable' })
    expect(replies).toEqual([notTaker, notTaker, notTaker])
    expect(await legs.recognize(asked)).toEqual({ kind: 'leg', view: { leg, state: 'taken' } })
  })
})

describe('recognizing', () => {
  it('a request that was never offered is answered as unavailable', async () => {
    const { legs } = world()
    await open(legs)
    expect(await legs.recognize({ ...asked, request: 'never' })).toEqual({ kind: 'unavailable' })
  })
})

describe('a watch', () => {
  it('on a leg there is not, or of another tenant, is answered as unavailable and hears nothing', async () => {
    const { legs } = world()
    const leg = await open(legs)
    const heard: LegChange[] = []
    const missing = legs.subscribe(
      { tenant: 't', login: 'me', leg: { ...leg, leg: 'missing' } },
      c => heard.push(c),
    )
    const stranger = legs.subscribe(
      { tenant: 'other', login: 'me', leg: { ...leg, tenant: 'other' } },
      c => heard.push(c),
    )
    expect([missing, stranger]).toEqual([{ kind: 'unavailable' }, { kind: 'unavailable' }])
    await legs.take(call(leg))
    expect(heard).toEqual([])
  })

  it('stopped hears no later change', async () => {
    const { legs } = world()
    const leg = await open(legs)
    const heard: LegChange[] = []
    const reply = legs.subscribe({ tenant: leg.tenant, login: 'me', leg }, c => heard.push(c))
    if (reply.kind !== 'subscribed') throw new Error(JSON.stringify(reply))
    reply.stop()
    await legs.take(call(leg))
    expect(heard).toEqual([{ kind: 'changed', view: { leg, state: 'ready' } }])
  })
})

describe('the expiry', () => {
  it('waits while the input of the leg waits for a round: three periods of another round, then the leg is taken', async () => {
    const fates: LegInputFate[] = ['waiting', 'waiting', 'waiting']
    const asks: unknown[] = []
    const { legs, timers } = world(
      accept,
      async input => (asks.push(input), fates.shift() ?? 'taken'),
    )
    const leg = await open(legs)
    for (let period = 0; period < 3; period++) {
      timers.advance(LEG_EXPIRY_MS)
      await settle()
    }
    expect(await legs.recognize(asked)).toEqual({ kind: 'leg', view: { leg, state: 'ready' } })
    expect(asks).toEqual([1, 2, 3].map(() => ({ tenant: 't', session: 's', login: 'me', leg })))
    expect(await legs.take(call(leg))).toEqual({ kind: 'offer', offer: 'o1' })
    expect(timers.pending()).toBe(0)
  })

  it('gives a taken input one more period for its call; then, with no call, the leg expires', async () => {
    const { legs, timers } = world(accept, async () => 'taken')
    const leg = await open(legs)
    timers.advance(LEG_EXPIRY_MS)
    await settle()
    expect(await legs.recognize(asked)).toEqual({ kind: 'leg', view: { leg, state: 'ready' } })
    timers.advance(LEG_EXPIRY_MS)
    await settle()
    expect(await legs.recognize(asked)).toEqual({
      kind: 'leg',
      view: { leg, state: 'ended', reason: { kind: 'expired' } },
    })
  })

  it.each(['gone', 'unknown'] as const)(
    'expires a leg whose input is %s (returned, withdrawn, or not known)',
    async fate => {
      const { legs, timers } = world(accept, async () => fate)
      const leg = await open(legs)
      timers.advance(LEG_EXPIRY_MS)
      await settle()
      expect(await legs.recognize(asked)).toEqual({
        kind: 'leg',
        view: { leg, state: 'ended', reason: { kind: 'expired' } },
      })
    },
  )

  it('expires when asking where the input is throws', async () => {
    const { legs, timers } = world(accept, async () => {
      throw new Error('session is down')
    })
    const leg = await open(legs)
    timers.advance(LEG_EXPIRY_MS)
    await settle()
    expect(await legs.recognize(asked)).toMatchObject({ view: { leg, state: 'ended' } })
  })

  it('ends a ready leg as expired once the period has passed', async () => {
    const { legs, timers } = world()
    const leg = await open(legs)
    const seen = watch(legs, leg, 'me')
    timers.advance(LEG_EXPIRY_MS - 1)
    await settle()
    expect(seen).toEqual([{ kind: 'changed', view: { leg, state: 'ready' } }])
    timers.advance(1)
    await settle()
    expect(seen.at(-1)).toEqual({
      kind: 'changed',
      view: { leg, state: 'ended', reason: { kind: 'expired' } },
    })
    expect(DEFAULT_LEG_POLICY.expiryMs).toBe(30_000)
  })

  it('is cancelled when the offer is taken: time passing no longer ends the leg', async () => {
    const { legs, timers } = world()
    const leg = await open(legs)
    expect(timers.pending()).toBe(1)
    await legs.take(call(leg))
    expect(timers.pending()).toBe(0)
    timers.advance(LEG_EXPIRY_MS * 3)
    await settle()
    expect(await legs.recognize(asked)).toEqual({ kind: 'leg', view: { leg, state: 'taken' } })
  })

  it('takes its period from the policy the registry was built with', async () => {
    const timers = manualTimers()
    const legs = new LegRegistry({
      sessionInput: accept,
      timers,
      policy: { expiryMs: 5, endedRetentionMs: 100 },
    })
    const leg = await open(legs)
    timers.advance(5)
    await settle()
    expect(await legs.leave({ tenant: 't', leg })).toEqual({
      kind: 'leg',
      view: { leg, state: 'ended', reason: { kind: 'expired' } },
    })
    timers.advance(100)
    await settle()
    expect(await legs.leave({ tenant: 't', leg })).toEqual({ kind: 'unavailable' })
  })
})

describe('superseding', () => {
  it('hands the new offer to a call that takes the old reference, and tells the old subscribers', async () => {
    const { legs } = world()
    const old = await open(legs)
    const seen = watch(legs, old, 'me')
    const fresh = await open(legs, { ...asked, request: 'r2', offer: 'o2' })
    expect(seen.at(-1)).toEqual({
      kind: 'changed',
      view: { leg: old, state: 'ended', reason: { kind: 'superseded', by: fresh } },
    })
    expect(await legs.take(call(old))).toEqual({ kind: 'offer', offer: 'o2' })
    expect(await legs.answer({ ...call(old), answer: 'a' })).toEqual({ kind: 'done' })
    expect(await legs.recognize({ ...asked, request: 'r2' })).toEqual({
      kind: 'leg',
      view: { leg: fresh, state: 'connected' },
    })
  })
})

describe('the session input port', () => {
  it('leaves the leg ready when the session accepted it', async () => {
    const { legs } = world()
    expect(await legs.offer(asked)).toEqual({
      kind: 'leg',
      view: { leg: expect.any(Object), state: 'ready' },
    })
  })

  it('ends the leg as not opened when the session refused, with the reason to the subscriber as given', async () => {
    let refuse: (reason: string) => void = () => undefined
    const { legs } = world(
      () => new Promise(resolve => (refuse = reason => resolve({ kind: 'refused', reason }))),
    )
    const offered = legs.offer(asked)
    const reply = await legs.recognize(asked)
    if (reply.kind !== 'leg') throw new Error('no leg')
    const seen = watch(legs, reply.view.leg, 'me')
    refuse('this agent takes no calls')
    const ended = {
      leg: reply.view.leg,
      state: 'ended',
      reason: { kind: 'not-opened', cause: { by: 'session', reason: 'this agent takes no calls' } },
    }
    expect(await offered).toEqual({ kind: 'leg', view: ended })
    expect(seen).toEqual([
      { kind: 'changed', view: { leg: reply.view.leg, state: 'ready' } },
      { kind: 'changed', view: ended },
    ])
  })

  it('leaves the leg as it is when the session cannot tell, or the port throws', async () => {
    for (const port of [
      (async () => ({ kind: 'unknown' })) satisfies SessionInputPort,
      (async () => Promise.reject(new Error('port down'))) satisfies SessionInputPort,
    ]) {
      const { legs, timers } = world(port)
      const leg = await open(legs)
      expect(await legs.recognize(asked)).toEqual({ kind: 'leg', view: { leg, state: 'ready' } })
      expect(timers.pending()).toBe(1)
    }
  })
})

describe('a leg whose input was not given', () => {
  const twiceNotGiven = () => {
    const calls: number[] = []
    const port: SessionInputPort = async () => {
      calls.push(calls.length + 1)
      return calls.length < 3 ? { kind: 'not-given' } : { kind: 'accepted' }
    }
    return { calls, port }
  }

  it('is given again each period while it is ready, until the session takes the input; then no more', async () => {
    const { calls, port } = twiceNotGiven()
    const { legs, timers } = world(port)
    const leg = await open(legs)
    await settle()
    const atOnce = calls.length
    timers.advance(LEG_REGIVE_MS - 1)
    await settle()
    const before = calls.length
    timers.advance(1)
    await settle()
    timers.advance(LEG_REGIVE_MS)
    await settle()
    timers.advance(LEG_REGIVE_MS * 3)
    await settle()
    expect([atOnce, before, calls, LEG_REGIVE_MS, await legs.recognize(asked)]).toEqual([
      1,
      1,
      [1, 2, 3],
      1000,
      { kind: 'leg', view: { leg, state: 'ready' } },
    ])
  })

  it('is not given again once it is no longer ready, or the registry is disposed', async () => {
    const never: number[] = []
    const port: SessionInputPort = async () => {
      never.push(1)
      return { kind: 'not-given' }
    }
    const left = world(port)
    const leg = await open(left.legs)
    await settle()
    await left.legs.leave({ tenant: 't', leg })
    left.timers.advance(LEG_REGIVE_MS * 3)
    await settle()
    const afterLeft = never.length
    const gone = world(port)
    await open(gone.legs)
    await settle()
    gone.legs.dispose()
    gone.timers.advance(LEG_REGIVE_MS * 3)
    await settle()
    expect([afterLeft, never.length]).toEqual([1, 2])
  })

  it('expires at the end of its period when the input is never given', async () => {
    const { legs, timers } = world(async () => ({ kind: 'not-given' }))
    const leg = await open(legs)
    for (let at = 0; at < LEG_EXPIRY_MS; at += LEG_REGIVE_MS) {
      timers.advance(LEG_REGIVE_MS)
      await settle()
    }
    await settle()
    expect(await legs.recognize(asked)).toEqual({
      kind: 'leg',
      view: { leg, state: 'ended', reason: { kind: 'expired' } },
    })
  })
})

describe('a registry that does not know the leg', () => {
  it('answers unavailable on the four call-side entries', async () => {
    const { legs } = world()
    const ghost = call({ tenant: 't', session: 's', leg: 'never-made' })
    expect([
      await legs.take(ghost),
      await legs.answer({ ...ghost, answer: 'a' }),
      await legs.notOpened({ ...ghost, cause: 'unknown' }),
      await legs.closed({ ...ghost, outcome: 'completed' }),
    ]).toEqual([
      { kind: 'unavailable' },
      { kind: 'unavailable' },
      { kind: 'unavailable' },
      { kind: 'unavailable' },
    ])
  })

  it('after dispose: every leg that had not ended ends as runtime-lost, then nothing is known', async () => {
    const { legs, timers } = world()
    const ready = await open(legs)
    const taken = await open(legs, { ...asked, session: 's2' })
    const done = await open(legs, { ...asked, session: 's3' })
    await legs.take(call(taken))
    await legs.leave({ tenant: 't', leg: done })
    const seen = [watch(legs, ready, 'me'), watch(legs, taken, 'me'), watch(legs, done, 'me')]
    legs.dispose()
    const lost = (leg: LegRef) => ({
      kind: 'changed',
      view: { leg, state: 'ended', reason: { kind: 'runtime-lost' } },
    })
    expect(seen.map(each => each.at(-1))).toEqual([
      lost(ready),
      lost(taken),
      { kind: 'changed', view: { leg: done, state: 'ended', reason: { kind: 'left' } } },
    ])
    expect(timers.pending()).toBe(0)
    expect(await legs.take(call(ready))).toEqual({ kind: 'unavailable' })
    expect(await legs.offer({ ...asked, request: 'again' })).toEqual({ kind: 'unavailable' })
  })
})
