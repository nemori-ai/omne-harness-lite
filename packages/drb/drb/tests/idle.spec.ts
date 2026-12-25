import { describe, expect, it } from 'vitest'
import type { Actor, DrbId, Instant } from '@omne-harness/drb-contract'
import { ASKER, AGENT, PERSON, TENANT, dir, inner, valueOf, world } from './world.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb.idle-check' }

const UNREAD = 'the DRB storage cannot be read now'

async function made(
  w: ReturnType<typeof world>,
  title: string,
  afterMinutes?: number,
  ref = dir('/drafts'),
) {
  const sleep = afterMinutes === undefined ? {} : { sleep: { kind: 'idle', afterMinutes } as const }
  const outcome = await w.services.manage.create(ASKER, AGENT, {
    title,
    purpose: '',
    scope: '',
    members: [{ ref, role: { name: 'part', purpose: '' } }],
    request: title,
    ...sleep,
  })
  return valueOf(outcome).drb.id
}

/** A world whose store cannot read when each DRB was last touched, and keeps which DRBs it was asked for. */
function untouchable() {
  const asked: DrbId[] = []
  const w = world(undefined, {
    over: () => ({
      async touched(_tenant, drb) {
        asked.push(drb)
        return { kind: 'unavailable' }
      },
    }),
  })
  return { w, asked }
}

const kindsOf = async (w: ReturnType<typeof world>, id: DrbId) =>
  valueOf(await w.services.manage.history(ASKER, id, 0, 50)).map(entry => [
    entry.what.kind,
    entry.by.kind,
  ])

describe('the idle check over one tenant', () => {
  it('puts to sleep what nobody used for long enough, and its own sleep does not wake it again', async () => {
    const w = world()
    const idle = await made(w, 'idle', 1)
    const kept = await made(w, 'kept')
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [idle],
      woke: [],
      released: [],
      unread: [],
      due: null,
      asleep: 1,
    })
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [],
      due: null,
      asleep: 1,
    })
    expect(await kindsOf(w, idle)).toEqual([
      ['created', 'agent'],
      ['slept', 'system'],
    ])
    expect(await kindsOf(w, kept)).toEqual([['created', 'agent']])
  })

  it('wakes one a session is busy in, and leaves one whose users cannot be read', async () => {
    const w = world()
    const busy = await made(w, 'busy', 1)
    valueOf(await w.services.close.sleep(ASKER, SYSTEM, busy))
    w.ports.selected.set('session-1', busy)
    w.ports.idle.set('session-1', null)
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [busy],
      released: [],
      unread: [],
      due: expect.stringMatching(/^2026-11-30T10:0\d:00\.000Z$/),
      asleep: 0,
    })
    w.ports.idle.set('session-1', '2026-11-30T09:00:00.000Z' as Instant)
    const port = w.ports.ports().consumers as unknown as Record<string, unknown>
    port['using'] = async () => ({ kind: 'unavailable', reason: 'sessions are down' })
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [{ drb: busy, reason: 'sessions are down' }],
      due: null,
      asleep: 0,
    })
    expect(valueOf(await w.services.manage.show(ASKER, busy)).standing).toEqual('awake')
  })

  it('wakes one that sleeps although its policy is to stay awake', async () => {
    const w = world()
    const kept = await made(w, 'kept')
    valueOf(await w.services.close.sleep(ASKER, SYSTEM, kept))
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM)).woke).toEqual([kept])
  })

  it('leaves one whose users nothing adapts, and names it', async () => {
    const w = world()
    const idle = await made(w, 'idle', 1)
    w.ports.without('consumers')
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [{ drb: idle, reason: 'nothing adapts the port "consumers" of DRB now' }],
      due: null,
      asleep: 0,
    })
  })

  it('leaves one whose last touch cannot be read, and names it', async () => {
    const { w } = untouchable()
    const idle = await made(w, 'idle', 1)
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [{ drb: idle, reason: UNREAD }],
      due: null,
      asleep: 0,
    })
  })

  it('answers the storage cannot be read when it cannot list the DRBs', async () => {
    const w = world()
    await made(w, 'idle', 1)
    w.store.unreadable(true)
    expect(await w.services.close.idle(ASKER, SYSTEM)).toEqual({
      kind: 'basis-unavailable',
      reason: UNREAD,
    })
  })

  it('reads and names only what the scan holds: awake under the idle policy, or asleep', async () => {
    const { w, asked } = untouchable()
    const idle = await made(w, 'idle', 1)
    await made(w, 'kept')
    const released = await made(w, 'released', 1)
    const basis = valueOf(await w.services.close.impact(ASKER, released, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, released, basis))
    const asleep = await made(w, 'asleep')
    valueOf(await w.services.close.sleep(ASKER, SYSTEM, asleep))
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [
        { drb: idle, reason: UNREAD },
        { drb: asleep, reason: UNREAD },
      ],
      due: null,
      asleep: 0,
    })
    expect(asked).toEqual([idle, asleep])
  })

  it('keeps awake one a session is busy in through the DRB that holds it', async () => {
    const w = world()
    const part = await made(w, 'part', 1)
    const outer = await made(w, 'outer', undefined, inner(part))
    w.ports.selected.set('session-1', outer)
    w.ports.idle.set('session-1', null)
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [],
      due: expect.stringMatching(/^2026-11-30T10:0\d:00\.000Z$/),
      asleep: 0,
    })
  })

  it('counts the idle time of one nobody uses from its last touch, not from its creation', async () => {
    const w = world()
    const idle = await made(w, 'idle', 1)
    const touched = '2026-11-30T10:01:30.000Z' as Instant
    const left = { kind: 'left', consumer: 'session-9' } as const
    await w.store.note(TENANT, { drb: idle, by: AGENT, at: touched, what: left })
    const times = valueOf(await w.services.manage.history(ASKER, idle, 0, 50)).map(
      entry => entry.at,
    )
    expect(times).toEqual(['2026-11-30T10:01:00.000Z', touched])
    const pass = async () => valueOf(await w.services.close.idle(ASKER, SYSTEM)).slept
    expect(await pass()).toEqual([])
    expect(await pass()).toEqual([idle])
  })

  it.each([
    ['sleep', 'rolled-back', 'basis-unavailable'],
    ['sleep', 'unknown', 'unknown'],
    ['wake', 'rolled-back', 'basis-unavailable'],
    ['wake', 'unknown', 'unknown'],
  ] as const)('names the one whose %s did not commit (%s)', async (step, failure, answered) => {
    const w = world()
    const id = step === 'sleep' ? await made(w, 'idle', 1) : await made(w, 'kept')
    if (step === 'wake') valueOf(await w.services.close.sleep(ASKER, SYSTEM, id))
    w.store.failNext(failure)
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      released: [],
      unread: [{ drb: id, reason: `the ${step} answered ${answered}` }],
      due: null,
      asleep: 0,
    })
  })
})
