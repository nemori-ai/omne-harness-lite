import { describe, expect, it } from 'vitest'
import { OTHER, TENANT, openOf, world } from './fixtures/world.ts'

const CHANGED = { done: false, value: { kind: 'changed' } }

async function observe(w: ReturnType<typeof world>, signal = new AbortController().signal) {
  return w.contribution.observations.changed({ ...w.context, signal } as never, openOf(TENANT))
}

/** Settles to `waiting` when the promise has nothing to give yet; the taking stays the same promise. */
async function settled<T>(taking: Promise<T>) {
  const waiting = new Promise<'waiting'>(resolve => setTimeout(() => resolve('waiting'), 20))
  return Promise.race([taking, waiting])
}

describe('the observation changed', () => {
  it.each([
    ['denied', 'denied'],
    ['basis-unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('a login answered %s does not subscribe', async (login, outcome) => {
    const w = world()
    w.state.login = login
    expect(await observe(w)).toEqual({ outcome })
    expect(w.feed.listeners.size).toBe(0)
  })

  it('without the change feed the basis is unavailable', async () => {
    const w = world()
    w.state.feed = false
    expect(await observe(w)).toEqual({ outcome: 'basis-unavailable' })
  })

  it('gives one frame at once, then one for each change of its own tenant, with no content', async () => {
    const w = world()
    const answer = await observe(w)
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    expect(await settled(answer.frames.next())).toEqual(CHANGED)
    const second = answer.frames.next()
    expect(await settled(second)).toBe('waiting')
    w.feed.emit(OTHER)
    expect(await settled(second)).toBe('waiting')
    w.feed.emit(TENANT)
    w.feed.emit(TENANT)
    expect(await settled(second)).toEqual(CHANGED)
    expect(await settled(answer.frames.next())).toBe('waiting')
  })

  it('ends when the login no longer acts for the tenant, and lets go of the feed when aborted', async () => {
    const w = world()
    const answer = await observe(w)
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    await answer.frames.next()
    w.state.login = 'denied'
    w.feed.emit(TENANT)
    expect(await answer.frames.next()).toEqual({ done: true, value: 'denied' })
    expect(w.feed.listeners.size).toBe(0)
    const stop = new AbortController()
    const again = await observe(world(), stop.signal)
    if (again.outcome !== 'succeeded') throw new Error(again.outcome)
    await again.frames.next()
    stop.abort()
    expect(await again.frames.next()).toEqual({ done: true, value: 'unavailable' })
  })
})
