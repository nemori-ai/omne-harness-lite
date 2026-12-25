import { describe, expect, it } from 'vitest'
import type { Dispatch } from '@omne-harness/dispatch-contract'
import { reportInputOf } from '@omne-harness/dispatch'
import { sessionNamed } from '@omne-harness/dispatch/testing'
import { PARENT, TENANT, read, started, valueOf, world, type World } from './world.ts'

const NEXT = sessionNamed('next')
const LATER = sessionNamed('later')
const STRANGER = sessionNamed('stranger')
const ASK = { mode: 'delegate', agent: 'helper', instruction: 'look into it' } as const

/** A dispatch of the parent whose call stopped waiting; then the parent hands its work on to `next`. */
async function handedOn(created = true) {
  const w = world()
  const dispatch = await started(w)
  w.waits.close(dispatch.call)
  w.sessions.handOff(TENANT, PARENT, NEXT, created)
  return { w, dispatch }
}
const reports = async (w: World, dispatch: Dispatch) =>
  valueOf(await w.registry.report(w.ctx(dispatch.session), 'it is slow in the linker'))
const receivers = (w: World) => w.sessions.sent.map(({ to, input }) => [to, input])

describe('a dispatch stays with the work of its dispatcher when that is handed to another session', () => {
  it('sends the report to the session that goes on, once, and nothing to the one that dispatched', async () => {
    const { w, dispatch } = await handedOn()
    w.sessions.handOff(TENANT, NEXT, LATER)
    const reported = await reports(w, dispatch)
    expect(reported.delivery).toEqual({ kind: 'delivered', to: 'input' })
    await w.registry.reconcile(TENANT)
    expect(receivers(w)).toEqual([[LATER, reportInputOf(dispatch.id)]])
  })

  it('does not send a second report when the first was taken before the handoff and its answer was lost', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close(dispatch.call)
    w.sessions.sendNext('unknown-sent')
    await reports(w, dispatch)
    w.sessions.handOff(TENANT, PARENT, NEXT)
    await w.registry.reconcile(TENANT)
    expect(receivers(w)).toEqual([[PARENT, reportInputOf(dispatch.id)]])
    expect((await read(w, dispatch.id)).delivery).toEqual({ kind: 'delivered', to: 'input' })
  })

  it('goes on while the session that dispatched is archived and the one that goes on is not', async () => {
    const { w, dispatch } = await handedOn()
    w.sessions.archive(TENANT, PARENT)
    await w.registry.reconcile(TENANT)
    expect(await w.registry.dispatcherArchived(TENANT, PARENT)).toBe('done')
    expect((await read(w, dispatch.id)).state).toBe('started')
    await reports(w, dispatch)
    expect(receivers(w)).toEqual([[NEXT, reportInputOf(dispatch.id)]])
  })

  it('is taken back when the session that goes on is archived', async () => {
    const told = await handedOn()
    expect(await told.w.registry.dispatcherArchived(TENANT, NEXT)).toBe('done')
    const found = await handedOn()
    found.w.sessions.archive(TENANT, NEXT)
    await found.w.registry.reconcile(TENANT)
    for (const { w, dispatch } of [told, found])
      expect((await read(w, dispatch.id)).state).toBe('withdrawn')
  })

  it('waits while the session that goes on is not created yet: neither taken back nor undeliverable', async () => {
    const { w, dispatch } = await handedOn(false)
    w.sessions.archive(TENANT, PARENT)
    await w.registry.reconcile(TENANT)
    expect(await w.registry.dispatcherArchived(TENANT, PARENT)).toBe('unavailable')
    expect((await read(w, dispatch.id)).state).toBe('started')
    expect((await reports(w, dispatch)).delivery).toEqual({ kind: 'pending' })
    w.sessions.seat(TENANT, { session: NEXT })
    await w.registry.reconcile(TENANT)
    expect((await read(w, dispatch.id)).delivery).toEqual({ kind: 'delivered', to: 'input' })
    expect(receivers(w)).toEqual([[NEXT, reportInputOf(dispatch.id)]])
  })

  it('creates a session accepted before the handoff with the permission mode the work has now', async () => {
    const w = world()
    w.sessions.createNext('unknown')
    const accepted = valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, call: 'call-1' }))
    w.sessions.handOff(TENANT, PARENT, NEXT)
    w.sessions.seat(TENANT, { session: NEXT, permission: 'never' })
    await w.registry.reconcile(TENANT)
    expect((await read(w, accepted.id)).state).toBe('started')
    expect(w.sessions.created.map(({ creation }) => creation.permission)).toEqual(['never'])
  })
})

describe('the session that goes on is the dispatcher', () => {
  it('lists and withdraws what was dispatched before; a session of other work can do neither', async () => {
    const { w, dispatch } = await handedOn()
    w.sessions.seat(TENANT, { session: STRANGER })
    const listed = async (session = PARENT) =>
      valueOf(
        await w.registry.list(w.ctx(session), { by: { dispatcher: session }, states: ['started'] }),
      ).map(item => item.id)
    expect([await listed(NEXT), await listed(PARENT), await listed(STRANGER)]).toEqual([
      [dispatch.id],
      [dispatch.id],
      [],
    ])
    expect(await w.registry.withdraw(w.ctx(STRANGER), dispatch.id)).toEqual({
      kind: 'refused',
      reason: 'not-permitted',
    })
    valueOf(await w.registry.withdraw(w.ctx(NEXT), dispatch.id))
    expect((await read(w, dispatch.id)).state).toBe('withdrawn')
  })

  it('judges the limit of open dispatches over the whole work', async () => {
    const w = world(1)
    await started(w)
    w.sessions.handOff(TENANT, PARENT, NEXT)
    expect(await w.registry.dispatch(w.ctx(NEXT), { ...ASK, call: 'call-2' })).toEqual({
      kind: 'refused',
      reason: 'too-many-open',
    })
  })
})

describe('a message to a session that handed its work on', () => {
  const message = (w: World, from = STRANGER, to = PARENT) =>
    w.registry.message(w.ctx(from), { to, text: 'the cache is warm', id: 'm1' })

  it('reaches the session that goes on, also when the one named is archived, and the answer names who took it', async () => {
    const w = world()
    w.sessions.seat(TENANT, { session: STRANGER })
    w.sessions.handOff(TENANT, PARENT, NEXT)
    w.sessions.archive(TENANT, PARENT)
    expect(valueOf(await message(w))).toMatchObject({ to: NEXT })
    expect(w.sessions.sent.map(({ to }) => to)).toEqual([NEXT])
  })

  it('is one to itself when the sender is the session that goes on', async () => {
    const w = world()
    w.sessions.handOff(TENANT, PARENT, NEXT)
    expect(await message(w, NEXT)).toEqual({ kind: 'refused', reason: 'to-self' })
    expect(valueOf(await message(w, PARENT, NEXT))).toMatchObject({ to: NEXT })
  })

  it('waits while the session that goes on is not created yet', async () => {
    const w = world()
    w.sessions.seat(TENANT, { session: STRANGER })
    w.sessions.handOff(TENANT, PARENT, NEXT, false)
    expect(await message(w)).toEqual({ kind: 'basis-unavailable' })
  })
})
