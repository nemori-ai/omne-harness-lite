import { describe, expect, it } from 'vitest'
import {
  ABSENCE,
  ANOTHER,
  ME,
  OTHER,
  SESSION,
  STRANGER,
  TENANT,
  sourceNamed,
  world,
  type Name,
} from './fixtures/world.ts'

const leg = 'no-such-leg'
const SAMPLES: Readonly<Record<Name, unknown>> = {
  offer: { tenant: TENANT, session: SESSION, request: 'r', offer: 'v=0' },
  recognize: { tenant: TENANT, session: SESSION, request: 'r' },
  leave: { tenant: TENANT, session: SESSION, leg },
  sources: { tenant: TENANT, session: SESSION },
  switch: { tenant: TENANT, session: SESSION, leg, source: 'test.ticker', on: true },
}
const NAMES = Object.keys(SAMPLES) as Name[]
const COMMITS = ['offer', 'leave', 'switch']

async function frames(
  source: Awaited<ReturnType<ReturnType<typeof world>['observe']>>,
  count: number,
) {
  if (source.opened.outcome !== 'succeeded') throw new Error(source.opened.outcome)
  const seen: unknown[] = []
  for (let i = 0; i < count; i++) {
    const next = await source.opened.frames.next()
    seen.push(next.done === true ? { end: next.value } : next.value)
    if (next.done === true) break
  }
  return seen
}

describe('steps one to three, for every operation', () => {
  it.each(NAMES)(
    '%s: a login that does not act for the tenant is denied; one not known is unavailable',
    async name => {
      const w = world()
      expect(await w.call(name, STRANGER, SAMPLES[name])).toEqual({ outcome: 'denied' })
      expect(await w.call(name, ME, { ...(SAMPLES[name] as object), tenant: OTHER })).toEqual({
        outcome: 'denied',
      })
      w.state.identity = 'down'
      expect(await w.call(name, ME, SAMPLES[name])).toEqual({ outcome: 'basis-unavailable' })
      w.state.identity = 'throws'
      expect(await w.call(name, ME, SAMPLES[name])).toEqual({ outcome: 'basis-unavailable' })
    },
  )

  it.each(NAMES)('%s: with the legs of Live not there, the basis is unavailable', async name => {
    const w = world()
    w.state.legs = false
    expect(await w.call(name, ME, SAMPLES[name])).toEqual({ outcome: 'basis-unavailable' })
  })

  it.each(NAMES)(
    '%s: a throw of Live is unknown for a commit and unavailable for a read',
    async name => {
      const w = world()
      const boom = () => {
        throw new Error('boom')
      }
      Object.assign(w.registry, { offer: boom, recognize: boom, leave: boom })
      Object.assign(w.runner, { sources: boom, switch: boom })
      expect(await w.call(name, ME, SAMPLES[name])).toEqual({
        outcome: COMMITS.includes(name) ? 'unknown' : 'basis-unavailable',
      })
    },
  )
})

describe('an offer', () => {
  it('opens a ready leg for the login and the same request again finds it', async () => {
    const w = world()
    const given = await w.offer(ME)
    expect(given).toEqual({
      outcome: 'succeeded',
      body: { leg: expect.any(String), state: 'ready' },
    })
    expect(await w.offer(ME)).toEqual(given)
    expect(
      await w.call('recognize', ME, { tenant: TENANT, session: SESSION, request: 'press-1' }),
    ).toEqual(given)
    expect(
      await w.call('recognize', ANOTHER, { tenant: TENANT, session: SESSION, request: 'press-1' }),
    ).toEqual({ outcome: 'not-found', body: {} })
  })

  it('is refused while a call holds the session: another device, one connecting, one in a call', async () => {
    const w = world()
    const given = await w.offer(ME)
    const ref = { tenant: TENANT, session: SESSION, leg: (given.body as { leg: string }).leg }
    expect(await w.offer(ANOTHER, 'x')).toEqual({
      outcome: 'conflict',
      body: { reason: 'already-in-call' },
    })
    await w.registry.take({ leg: ref, tenant: TENANT, call: 'c1' })
    expect(await w.offer(ME, 'again')).toEqual({
      outcome: 'conflict',
      body: { reason: 'connecting' },
    })
    await w.registry.answer({ leg: ref, tenant: TENANT, call: 'c1', answer: 'v=0 answer' })
    expect(await w.offer(ME, 'third')).toEqual({ outcome: 'conflict', body: { reason: 'in-call' } })
  })

  it.each([
    ['not-allowed', 'agent-unsupported'],
    ['unknown-name', 'agent-unsupported'],
    ['disabled', 'agent-unsupported'],
    ['unfit', 'agent-unsupported'],
    ['no-live-model', 'no-model'],
    ['archived', 'session-unusable'],
    ['frozen', 'session-unusable'],
    ['not-found', 'session-unusable'],
    ['denied', 'denied'],
  ])('that the session refuses with %s answers the leg ended, saying %s', async (given, said) => {
    const w = world()
    w.state.session = async () => ({ kind: 'refused', reason: given })
    expect(await w.offer(ME)).toEqual({
      outcome: 'succeeded',
      body: {
        leg: expect.any(String),
        state: 'ended',
        reason: { kind: 'not-opened', cause: { by: 'session', reason: said } },
      },
    })
  })

  it('says a call its front ended before it was made was stopped before the call', async () => {
    const w = world()
    w.state.session = async () => ({ kind: 'refused', reason: 'front-over' })
    expect((await w.offer(ME)).body).toMatchObject({
      reason: { cause: { reason: 'session-unusable', why: 'stopped-before-call' } },
    })
  })

  it.each([
    ['content', { cause: 'refused', why: 'content' }],
    ['quota', { cause: 'refused', why: 'quota' }],
    ['unreachable', { cause: 'unreachable' }],
    ['unknown', { cause: 'unknown' }],
  ] as const)('that the upstream does not open says which kind it is: %s', async (cause, said) => {
    const w = world()
    const { leg } = (await w.offer(ME)).body as { leg: string }
    const ref = { tenant: TENANT, session: SESSION, leg }
    await w.registry.take({ leg: ref, tenant: TENANT, call: 'c1' })
    await w.registry.notOpened({ leg: ref, tenant: TENANT, call: 'c1', cause })
    expect(await w.call('leave', ME, ref)).toMatchObject({
      outcome: 'succeeded',
      body: { state: 'ended', reason: { kind: 'not-opened', cause: { by: 'upstream', ...said } } },
    })
  })
})

describe('leaving', () => {
  it('ends the leg as left; a number no leg has is not found', async () => {
    const w = world()
    const { leg: number } = (await w.offer(ME)).body as { leg: string }
    expect(await w.call('leave', ME, { tenant: TENANT, session: SESSION, leg: number })).toEqual({
      outcome: 'succeeded',
      body: { leg: number, state: 'ended', reason: { kind: 'left' } },
    })
    expect(await w.call('leave', ME, SAMPLES.leave)).toEqual({ outcome: 'not-found', body: {} })
  })
})

describe('watching a leg', () => {
  it('gives the answer only to the login that gave the offer (LV-8), and ends after the leg ends', async () => {
    const w = world()
    const { leg: number } = (await w.offer(ME)).body as { leg: string }
    const ref = { tenant: TENANT, session: SESSION, leg: number }
    const open = { tenant: TENANT, session: SESSION, leg: number }
    const mine = await w.observe(ME, open)
    const theirs = await w.observe(ANOTHER, open)
    await w.registry.take({ leg: ref, tenant: TENANT, call: 'c1' })
    await w.registry.answer({ leg: ref, tenant: TENANT, call: 'c1', answer: 'v=0 answer' })
    await w.registry.closed({ leg: ref, tenant: TENANT, call: 'c1', outcome: 'completed' })
    const ended = { kind: 'call-closed', outcome: 'completed' }
    expect(await frames(mine, 6)).toEqual([
      { kind: 'changed', view: { leg: number, state: 'ready' } },
      { kind: 'changed', view: { leg: number, state: 'taken' } },
      { kind: 'answer', answer: 'v=0 answer' },
      { kind: 'changed', view: { leg: number, state: 'connected' } },
      { kind: 'changed', view: { leg: number, state: 'ended', reason: ended } },
      { end: 'ended' },
    ])
    const rests = mine.opened.outcome === 'succeeded' ? mine.opened.restsOnNothing : undefined
    const answer = { kind: 'answer', answer: 'v=0 answer' } as const
    const change = {
      kind: 'changed',
      view: { leg: number, state: 'ended', reason: ended },
    } as const
    expect([rests?.(answer as never), rests?.(change as never)]).toEqual([true, false])
    expect(await frames(theirs, 5)).toEqual([
      { kind: 'changed', view: { leg: number, state: 'ready' } },
      { kind: 'changed', view: { leg: number, state: 'taken' } },
      { kind: 'changed', view: { leg: number, state: 'connected' } },
      { kind: 'changed', view: { leg: number, state: 'ended', reason: ended } },
      { end: 'ended' },
    ])
  })

  it('refuses a leg that is not here, a stranger, and with no legs there', async () => {
    const w = world()
    const open = { tenant: TENANT, session: SESSION, leg }
    expect((await w.observe(ME, open)).opened).toEqual({ outcome: 'invalid' })
    expect((await w.observe(STRANGER, open)).opened).toEqual({ outcome: 'denied' })
    w.state.legs = false
    expect((await w.observe(ME, open)).opened).toEqual({ outcome: 'basis-unavailable' })
  })

  it('ends when the observer goes away', async () => {
    const w = world()
    const { leg: number } = (await w.offer(ME)).body as { leg: string }
    const source = await w.observe(ME, { tenant: TENANT, session: SESSION, leg: number })
    expect(await frames(source, 1)).toEqual([
      { kind: 'changed', view: { leg: number, state: 'ready' } },
    ])
    source.abort()
    expect(await frames(source, 1)).toEqual([{ end: 'unavailable' }])
  })
})

describe('a device that does not watch its leg', () => {
  const left = (leg: string) => ({
    outcome: 'succeeded',
    body: { leg, state: 'ended', reason: { kind: 'left' } },
  })
  const recognize = (w: ReturnType<typeof world>) =>
    w.call('recognize', ME, { tenant: TENANT, session: SESSION, request: 'press-1' })

  it('one that never watches: past the absence the server ends the leg as left', async () => {
    const w = world()
    const { leg: number } = (await w.offer(ME)).body as { leg: string }
    await w.advance(ABSENCE - 1)
    expect(await recognize(w)).toEqual({
      outcome: 'succeeded',
      body: { leg: number, state: 'ready' },
    })
    await w.advance(1)
    expect(await recognize(w)).toEqual(left(number))
  })

  it('one whose watch broke and came back within the absence: the leg stays', async () => {
    const w = world()
    const { leg: number } = (await w.offer(ME)).body as { leg: string }
    const open = { tenant: TENANT, session: SESSION, leg: number }
    const first = await w.observe(ME, open)
    await w.advance(ABSENCE * 2)
    first.abort()
    await w.advance(ABSENCE - 1)
    await w.observe(ME, open)
    await w.advance(ABSENCE * 3)
    expect(await recognize(w)).toEqual({
      outcome: 'succeeded',
      body: { leg: number, state: 'ready' },
    })
  })

  it('one whose watch broke for good: past the absence the leg ends as left, though another login watches', async () => {
    const w = world()
    const { leg: number } = (await w.offer(ME)).body as { leg: string }
    const open = { tenant: TENANT, session: SESSION, leg: number }
    const mine = await w.observe(ME, open)
    await w.observe(ANOTHER, open)
    mine.abort()
    await w.advance(ABSENCE)
    expect(await recognize(w)).toEqual(left(number))
  })
})

describe('the protocol going away', () => {
  it('ends every leg it opened that has not ended as lost, and no other', async () => {
    const w = world()
    const { leg: open } = (await w.offer(ME)).body as { leg: string }
    const { leg: left } = (await w.offer(ME, 'second', TENANT)).body as { leg: string }
    expect(open).not.toEqual(left)
    await w.call('leave', ME, { tenant: TENANT, session: SESSION, leg: left })
    const { leg: other } = (await w.offer(ME, 'third')).body as { leg: string }
    await w.held.loseAll()
    const recognized = await w.call('recognize', ME, {
      tenant: TENANT,
      session: SESSION,
      request: 'third',
    })
    expect(recognized).toEqual({
      outcome: 'succeeded',
      body: { leg: other, state: 'ended', reason: { kind: 'runtime-lost' } },
    })
    expect(
      await w.call('recognize', ME, { tenant: TENANT, session: SESSION, request: 'second' }),
    ).toEqual({
      outcome: 'succeeded',
      body: { leg: left, state: 'ended', reason: { kind: 'left' } },
    })
  })
})

describe('the input sources of a session (revision 2)', () => {
  const TICKER = sourceNamed('test.ticker', false)
  const listed = (on: boolean) => ({
    outcome: 'succeeded',
    body: {
      sources: [
        { source: 'notes.screen', conflict: true },
        { source: 'test.ticker', label: 'Label of test.ticker', default: false, on },
      ],
    },
  })

  it('lists each source with its default and whether it is on, a key with two sources as a conflict', async () => {
    const w = world()
    w.state.listing = {
      kind: 'read',
      items: new Map([['test.ticker', TICKER]]),
      conflicts: ['notes.screen'],
    }
    expect(await w.call('sources', ME, SAMPLES.sources)).toEqual(listed(false))
    w.state.listing = { kind: 'unavailable' }
    expect(await w.call('sources', ME, SAMPLES.sources)).toEqual({ outcome: 'basis-unavailable' })
  })

  it('an offer that chooses a source turns it on for its call; without a choice the default holds', async () => {
    const w = world()
    w.state.listing = {
      kind: 'read',
      items: new Map([['test.ticker', TICKER]]),
      conflicts: ['notes.screen'],
    }
    const given = await w.call('offer', ME, {
      tenant: TENANT,
      session: SESSION,
      request: 'press-1',
      offer: 'v=0',
      sources: ['test.ticker'],
    })
    expect(given).toEqual({
      outcome: 'succeeded',
      body: { leg: expect.any(String), state: 'ready' },
    })
    expect(await w.call('sources', ME, SAMPLES.sources)).toEqual(listed(true))
  })

  it('switches one source for the call of a leg; a leg or a source not there is not found', async () => {
    const w = world()
    w.state.listing = { kind: 'read', items: new Map([['test.ticker', TICKER]]), conflicts: [] }
    const given = await w.offer(ME)
    const at = { tenant: TENANT, session: SESSION, leg: (given.body as { leg: string }).leg }
    expect(await w.call('switch', ME, { ...at, source: 'test.ticker', on: true })).toEqual({
      outcome: 'succeeded',
      body: { source: 'test.ticker', label: 'Label of test.ticker', default: false, on: true },
    })
    expect(await w.call('switch', ME, { ...at, source: 'no.such', on: true })).toEqual({
      outcome: 'not-found',
      body: {},
    })
    expect(await w.call('switch', ME, SAMPLES.switch)).toEqual({ outcome: 'not-found', body: {} })
  })
})
