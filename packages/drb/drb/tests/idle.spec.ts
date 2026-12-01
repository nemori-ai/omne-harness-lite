import { describe, expect, it } from 'vitest'
import type { Actor, DrbId, Instant } from '@omne-harness/drb-contract'
import { ASKER, AGENT, dir, valueOf, world } from './world.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb.idle-check' }

async function made(w: ReturnType<typeof world>, title: string, afterMinutes?: number) {
  const sleep = afterMinutes === undefined ? {} : { sleep: { kind: 'idle', afterMinutes } as const }
  const outcome = await w.services.manage.create(ASKER, AGENT, {
    title,
    purpose: '',
    scope: '',
    members: [{ ref: dir('/drafts'), role: { name: 'drafts', purpose: '' } }],
    request: title,
    ...sleep,
  })
  return valueOf(outcome).drb.id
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
      unread: [],
    })
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      unread: [],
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
      unread: [],
    })
    w.ports.idle.set('session-1', '2026-11-30T09:00:00.000Z' as Instant)
    const port = w.ports.ports().consumers as unknown as Record<string, unknown>
    port['using'] = async () => ({ kind: 'unavailable', reason: 'sessions are down' })
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM))).toEqual({
      slept: [],
      woke: [],
      unread: [{ drb: busy, reason: 'sessions are down' }],
    })
    expect(valueOf(await w.services.manage.show(ASKER, busy)).standing).toEqual('awake')
  })

  it('wakes one that sleeps although its policy is to stay awake', async () => {
    const w = world()
    const kept = await made(w, 'kept')
    valueOf(await w.services.close.sleep(ASKER, SYSTEM, kept))
    expect(valueOf(await w.services.close.idle(ASKER, SYSTEM)).woke).toEqual([kept])
  })
})
