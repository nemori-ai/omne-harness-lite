import type {
  IntakeDelivery,
  IntakeListing,
  IntakeSource,
  Leg,
  LegRef,
  LoginRef,
  SessionId,
  TenantId,
} from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import { IntakeRunner, type IntakeClock } from '../src/index.ts'

const TENANT = 't' as TenantId
const SESSION = 's' as SessionId
const LEG: LegRef = { tenant: TENANT, session: SESSION, leg: 'leg-1' }
const LOGIN = 'login-1' as LoginRef
const MEMBER = 'account-1'
const SOURCE = 'screen.share'
const ENTRY = { text: 'one sentence' }

function source(name = SOURCE): IntakeSource {
  return { name, label: name, enabled: true, start: () => () => undefined }
}

function manualClock(): IntakeClock & Readonly<{ advance(ms: number): void }> {
  let now = 0
  return {
    now: () => now,
    after: (ms: number, run: () => void) => {
      const handle = setTimeout(run, ms)
      handle.unref?.()
      return () => clearTimeout(handle)
    },
    advance(ms: number) {
      now += ms
    },
  }
}

type World = Readonly<{
  runner: IntakeRunner
  clock: ReturnType<typeof manualClock>
  taken: unknown[]
  open(): Promise<void>
}>

function world(
  over: Readonly<{
    listing?: IntakeListing
    deliver?: IntakeDelivery
    caller?: Readonly<{ account: string; principal: unknown }> | undefined
    intervalMs?: number
  }> = {},
): World {
  const clock = manualClock()
  const taken: unknown[] = []
  const listing: IntakeListing = over.listing ?? {
    kind: 'read',
    items: new Map([[SOURCE, source()]]),
    conflicts: [],
  }
  const runner = new IntakeRunner({
    read: () => listing,
    session: {
      entry: async input => {
        taken.push(input)
        return over.deliver ?? 'accepted'
      },
      stopped: async () => 'accepted',
    },
    caller: async () =>
      'caller' in over ? over.caller : { account: MEMBER, principal: { who: MEMBER } },
    policy: { startMs: 1000, intervalMs: over.intervalMs ?? 1000 },
    clock,
  })
  const connected: Leg = {
    ref: LEG,
    login: LOGIN,
    request: 'r1' as Leg['request'],
    offer: 'o1' as Leg['offer'],
    phase: { state: 'connected', call: 'call-1', answer: 'answer-1' },
  }
  return {
    runner,
    clock,
    taken,
    open: async () => {
      runner.offered(LEG, LOGIN, undefined)
      runner.changed(connected)
      await new Promise(done => setTimeout(done, 0))
    },
  }
}

const give = (runner: IntakeRunner, over: Partial<Parameters<IntakeRunner['give']>[0]> = {}) =>
  runner.give({
    tenant: TENANT,
    session: SESSION,
    source: SOURCE,
    member: MEMBER,
    entry: ENTRY,
    request: 'req-1',
    ...over,
  })

describe('what the intake answers one entry given into a call', () => {
  it('takes it, and hands it to the session once', async () => {
    const { runner, taken, open } = world()
    await open()
    expect(await give(runner)).toEqual({ kind: 'accepted' })
    expect(taken).toHaveLength(1)
  })

  it('the same request twice is the same entry: taken again, handed once', async () => {
    const { runner, taken, open } = world()
    await open()
    await give(runner)
    expect(await give(runner)).toEqual({ kind: 'accepted' })
    expect(taken).toHaveLength(1)
  })

  it('a second entry too soon says how long is left', async () => {
    const { runner, open, clock } = world({ intervalMs: 2000 })
    await open()
    await give(runner)
    clock.advance(500)
    expect(await give(runner, { request: 'req-2' })).toEqual({ kind: 'too-fast', waitMs: 1500 })
  })

  it('a second entry after the interval is taken', async () => {
    const { runner, open, clock, taken } = world({ intervalMs: 2000 })
    await open()
    await give(runner)
    clock.advance(2000)
    expect(await give(runner, { request: 'req-2' })).toEqual({ kind: 'accepted' })
    expect(taken).toHaveLength(2)
  })

  it('no call open in that session is refused with no-call', async () => {
    const { runner } = world()
    expect(await give(runner)).toMatchObject({ kind: 'refused', why: 'no-call' })
  })

  it('someone who is not the caller of that call is refused with no-call', async () => {
    const { runner, open } = world()
    await open()
    expect(await give(runner, { member: 'someone-else' })).toMatchObject({
      kind: 'refused',
      why: 'no-call',
    })
  })

  it('a source this call does not run is refused with source-off', async () => {
    const { runner, open } = world()
    await open()
    expect(await give(runner, { source: 'other.source' })).toMatchObject({
      kind: 'refused',
      why: 'source-off',
    })
  })

  it('an entry of the wrong shape is refused with invalid, and says what is wrong', async () => {
    const { runner, open } = world()
    await open()
    const answer = await give(runner, { entry: { text: '' } })
    expect(answer).toMatchObject({ kind: 'refused', why: 'invalid' })
    expect((answer as { detail: string }).detail).not.toBe('')
  })

  it('a session that does not say says unknown, and the same request may be given again', async () => {
    const { runner, open, taken } = world({ deliver: 'unknown' })
    await open()
    expect(await give(runner)).toEqual({ kind: 'unknown' })
    expect(await give(runner)).toEqual({ kind: 'unknown' })
    expect(taken).toHaveLength(2)
  })

  it('a session that refuses it says refused, not unknown', async () => {
    const { runner, open } = world({ deliver: 'refused' })
    await open()
    expect(await give(runner)).toMatchObject({ kind: 'refused', why: 'invalid' })
  })

  it('a listing it cannot read now answers unavailable, not a refusal', async () => {
    const { runner, open } = world()
    await open()
    const blind = world({ listing: { kind: 'unavailable' } })
    await blind.open()
    expect(await give(blind.runner)).toEqual({ kind: 'unavailable' })
    expect(await give(runner)).toEqual({ kind: 'accepted' })
  })

  it('a caller it cannot tell now answers unavailable', async () => {
    const { runner, open } = world({ caller: undefined })
    await open()
    expect(await give(runner)).toEqual({ kind: 'unavailable' })
  })
})
