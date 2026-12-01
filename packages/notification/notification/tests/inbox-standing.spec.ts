import { describe, expect, it } from 'vitest'
import type { StandingItem } from '@omne-harness/notification-contract'
import { agent, declared, person, world } from './world.ts'

const blocked = declared({
  name: 'blocked' as never,
  kind: { kind: 'standing', binding: 'demo.blocked' },
  defaults: { person: 'strong', agent: 'off' },
})

const item = (id: string, subject: string | null = null): StandingItem => ({
  id,
  source: 'demo.things' as never,
  type: 'blocked' as never,
  subject,
  title: `Open ${id}`,
  locator: { kind: 'calendar', ref: id },
  since: '2026-11-18T06:00:30.000Z' as never,
})

const done = (value: unknown) => ({ kind: 'done', recalled: false, value })
const UNAVAILABLE = { kind: 'basis-unavailable' }

function standingWorld(...items: StandingItem[]) {
  const w = world(declared(), blocked)
  w.standing.set({ kind: 'ok', items })
  return w
}

async function subscribe(
  w: ReturnType<typeof world>,
  level: 'off' | 'weak' | 'strong',
  recipient = person,
  scope: { kind: 'all' } | { kind: 'subject'; equals: string } = { kind: 'all' },
) {
  const set = await w.subscriptions.set(w.ctx, {
    recipient,
    source: 'demo.things',
    type: 'blocked',
    scope,
    level,
    note: null,
    term: { kind: 'standing' },
  })
  if (set.kind !== 'done') throw new Error(`subscribe answered ${set.kind}`)
}

describe('the standing items open for a recipient', () => {
  it('lists each item at the default level of its type', async () => {
    const w = standingWorld(item('i1'), item('i2'))
    expect(await w.inbox.standing(w.ctx, person)).toEqual(
      done([
        { ...item('i1'), level: 'strong' },
        { ...item('i2'), level: 'strong' },
      ]),
    )
  })

  it('leaves out an item whose source is not registered, beside one that is listed', async () => {
    const stray = { ...item('i2'), source: 'no.such' as never }
    const w = standingWorld(item('i1'), stray)
    expect(await w.inbox.standing(w.ctx, person)).toEqual(
      done([{ ...item('i1'), level: 'strong' }]),
    )
  })

  it('lists an item at the level the recipient subscribed', async () => {
    const w = standingWorld(item('i1'))
    await subscribe(w, 'weak')
    expect(await w.inbox.standing(w.ctx, person)).toEqual(done([{ ...item('i1'), level: 'weak' }]))
  })

  it('leaves out what the recipient subscribed off', async () => {
    const w = standingWorld(item('i1'))
    await subscribe(w, 'off')
    expect(await w.inbox.standing(w.ctx, person)).toEqual(done([]))
  })

  it('lists for a subject subscription only the item of that subject', async () => {
    const w = standingWorld(item('i1', 'cal/a'), item('i2', 'cal/b'))
    await subscribe(w, 'strong', agent('s-1'), { kind: 'subject', equals: 'cal/a' })
    expect(await w.inbox.standing(w.ctx, agent('s-1'))).toEqual(
      done([{ ...item('i1', 'cal/a'), level: 'strong' }]),
    )
  })

  it('does not list an item that is for another recipient only', async () => {
    const w = standingWorld(item('i1'))
    await subscribe(w, 'off')
    await subscribe(w, 'weak', agent('s-1'))
    expect(await w.inbox.standing(w.ctx, person)).toEqual(done([]))
    expect(await w.inbox.standing(w.ctx, agent('s-2'))).toEqual(done([]))
  })

  it('leaves out an item whose source or type is not a registered standing type', async () => {
    const stray = { ...item('i0'), source: 'gone.away' as never }
    const event = { ...item('i9'), type: 'changed' as never }
    const w = standingWorld(stray, event, item('i1'))
    expect(await w.inbox.standing(w.ctx, person)).toEqual(
      done([{ ...item('i1'), level: 'strong' }]),
    )
  })

  it('answers an empty list and an unreadable source differently', async () => {
    const w = standingWorld()
    expect(await w.inbox.standing(w.ctx, person)).toEqual(done([]))
    for (const kind of ['refused', 'missing', 'unknown'] as const) {
      w.standing.set({ kind })
      expect(await w.inbox.standing(w.ctx, person)).toEqual(UNAVAILABLE)
    }
    w.standing.set('throw' as never)
    expect(await w.inbox.standing(w.ctx, person)).toEqual(UNAVAILABLE)
  })

  it('answers basis-unavailable when the subscriptions cannot be read', async () => {
    const w = standingWorld(item('i1'))
    Object.assign(w.store, { subscriptionsFor: async () => ({ kind: 'unavailable' }) })
    expect(await w.inbox.standing(w.ctx, person)).toEqual(UNAVAILABLE)
  })

  it('refuses as list does when the caller may not read the inbox', async () => {
    const w = standingWorld(item('i1'))
    w.authority.answer(() => 'denied')
    expect(await w.inbox.standing(w.ctx, person)).toEqual({
      kind: 'refused',
      reason: 'not-found',
    })
    w.authority.answer(() => 'unavailable')
    expect(await w.inbox.standing(w.ctx, person)).toEqual(UNAVAILABLE)
    expect(w.authority.asked().at(-1)).toEqual({ kind: 'read-inbox', recipient: person })
  })

  it('refuses an unknown kind of recipient', async () => {
    const w = standingWorld(item('i1'))
    expect(await w.inbox.standing(w.ctx, { kind: 'team' } as never)).toEqual({
      kind: 'refused',
      reason: 'invalid-request',
    })
  })
})
