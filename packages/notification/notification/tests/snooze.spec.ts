import { describe, expect, it } from 'vitest'
import { instantSchema } from '@omne-harness/notification-contract'
import { fakeChannel } from '@omne-harness/notification/testing'
import { agent, declared, person, request, world } from './world.ts'

const strong = () => declared({ defaults: { person: 'strong', agent: 'off' } })
const members = (deliveries: readonly { unit: { members: readonly { eventId: string }[] } }[]) =>
  deliveries.map(delivery => delivery.unit.members.map(member => member.eventId))
const T = (time: string) => instantSchema.parse(`2026-11-18T${time}:00.000Z`)

async function snoozed(w: ReturnType<typeof world>, eventId: string, until: string | null) {
  const answer = await w.inbox.snooze(w.ctx, w.ref(eventId), until === null ? null : T(until))
  if (answer.kind !== 'done') throw new Error(`snooze answered ${JSON.stringify(answer)}`)
  return answer
}

describe('remind me later', () => {
  async function twoPlaces(...types: Parameters<typeof world>) {
    const w = world(...types)
    const mail = fakeChannel('mail')
    w.channels.register(mail)
    const place = { recipient: person, channel: 'mail', address: 'me@x', minLevel: 'weak' }
    await w.destinations.add(w.ctx, place as never)
    return { w, mail }
  }

  it('reminds of a seen strong one at its time once on each of two destinations', async () => {
    const { w, mail } = await twoPlaces(strong())
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('e1'))
    await w.advance()
    await w.inbox.mark(w.ctx, w.ref('e1'), 'seen')
    await snoozed(w, 'e1', '07:01')
    for (const at of ['07:01', '07:02', '07:30', '08:00']) {
      w.clock.set(T(at))
      await w.advance()
    }
    for (const place of [w.inApp, mail]) {
      expect(place.deliveries.map(each => each.unit.kind)).toEqual(['strong', 'strong'])
      expect(members(place.deliveries)).toEqual([['e1'], ['e1']])
    }
  })

  it('carries a seen weak one in the first beat after its time once on each of two destinations', async () => {
    const { w, mail } = await twoPlaces()
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('w1'))
    await w.inbox.mark(w.ctx, w.ref('w1'), 'seen')
    await snoozed(w, 'w1', '07:01')
    for (const at of ['06:30', '07:00', '07:30', '08:00', '08:30']) {
      w.clock.set(T(at))
      await w.advance()
    }
    for (const place of [w.inApp, mail]) expect(members(place.deliveries)).toEqual([['w1']])
  })

  it('keeps a weak one out of every beat until its time, in the inbox, then the first beat after carries it', async () => {
    const w = world()
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('e1'))
    await snoozed(w, 'e1', '07:01')
    for (const at of ['06:30', '07:00']) {
      w.clock.set(T(at))
      await w.advance()
    }
    expect(w.inApp.deliveries).toEqual([])
    expect(await w.list()).toMatchObject([{ marks: { snoozedUntil: T('07:01'), seenAt: null } }])
    w.clock.set(T('07:30'))
    await w.advance()
    expect(members(w.inApp.deliveries)).toEqual([['e1']])
    expect(w.inApp.deliveries[0]?.unit.kind).toBe('beat')
  })

  it('reminds of a seen strong one again at its time, once', async () => {
    const w = world(strong())
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('e1'))
    await w.advance()
    await w.inbox.mark(w.ctx, w.ref('e1'), 'seen')
    await snoozed(w, 'e1', '07:01')
    w.clock.set(T('07:00'))
    await w.advance()
    expect(members(w.inApp.deliveries)).toEqual([['e1']])
    w.clock.set(T('07:01'))
    await w.advance()
    expect(w.inApp.deliveries.map(each => each.unit.kind)).toEqual(['strong', 'strong'])
    expect(members(w.inApp.deliveries)).toEqual([['e1'], ['e1']])
    for (const at of ['07:02', '07:30', '08:00']) {
      w.clock.set(T(at))
      await w.advance()
    }
    expect(w.inApp.deliveries).toHaveLength(2)
  })

  it('asks to be looked at again no later than the snooze time', async () => {
    const w = world(declared({ defaults: { person: 'weak', agent: 'off' } }))
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('e1'))
    await snoozed(w, 'e1', '06:17')
    await w.advance()
    expect(w.hints.wakes).toContainEqual({ tenant: w.ctx.tenant, at: T('06:17') })
  })

  it('changes the time when said again, and null takes it back to remindable now', async () => {
    const w = world(strong())
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('e1'))
    await snoozed(w, 'e1', '07:01')
    expect(w.changes).toEqual([w.ctx.tenant])
    expect((await snoozed(w, 'e1', '07:01')).recalled).toBe(true)
    expect(w.changes).toHaveLength(1)
    expect((await snoozed(w, 'e1', '08:01')).value.snoozedUntil).toBe(T('08:01'))
    await w.advance()
    expect(w.inApp.deliveries).toEqual([])
    await snoozed(w, 'e1', null)
    expect(w.changes).toHaveLength(3)
    await w.advance()
    expect(members(w.inApp.deliveries)).toEqual([['e1']])
  })

  it('refuses a resolved one, a time not in the future, and the inbox of another', async () => {
    const w = world()
    w.clock.set(T('06:01'))
    await w.sending.send(w.ctx, request('e1'))
    const ask = (until: string, ctx = w.ctx, ref = w.ref('e1')) =>
      w.inbox.snooze(ctx, ref, until as never)
    expect(await ask(T('06:01'))).toEqual({ kind: 'refused', reason: 'invalid-request' })
    expect(await ask('soon')).toEqual({ kind: 'refused', reason: 'invalid-request' })
    expect(await ask(T('07:00'), w.ctx, w.ref('e1', agent('nobody')))).toEqual({
      kind: 'refused',
      reason: 'not-found',
    })
    w.authority.answer(() => 'denied')
    expect(await ask(T('07:00'))).toEqual({ kind: 'refused', reason: 'not-found' })
    w.authority.answer(() => 'unavailable')
    expect(await ask(T('07:00'))).toEqual({ kind: 'basis-unavailable' })
    expect(w.authority.asked().at(-1)).toEqual({ kind: 'dispose', recipient: { kind: 'person' } })
    w.authority.answer(() => 'allowed')
    await w.inbox.mark(w.ctx, w.ref('e1'), 'done')
    expect(await ask(T('07:00'))).toEqual({ kind: 'refused', reason: 'restore-first' })
    expect(w.changes).toEqual([])
  })
})
