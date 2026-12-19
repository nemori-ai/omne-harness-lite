import { describe, expect, it } from 'vitest'
import { OTHER, world } from './fixtures/world.ts'

type Frames = AsyncGenerator<unknown, unknown>

async function settled<T>(taking: Promise<T>) {
  const waiting = new Promise<'waiting'>(resolve => setTimeout(() => resolve('waiting'), 20))
  return Promise.race([taking, waiting])
}

describe('observe-browser', () => {
  it.each([
    ['denied', 'denied'],
    ['basis-unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('a login answered %s does not subscribe', async (login, outcome) => {
    const w = world()
    w.state.login = login
    expect(await w.observe()).toEqual({ outcome })
    expect(w.state.listeners).toEqual([])
  })

  it('without changes to hear, the basis is unavailable', async () => {
    const w = world()
    w.state.feed = false
    expect(await w.observe()).toEqual({ outcome: 'basis-unavailable' })
  })

  it('frames once on opening, then once per run of changes of that tenant, and lets go when the call ends', async () => {
    const w = world()
    const answer = await w.observe(OTHER)
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    const frames = answer.frames as Frames
    expect(w.state.listeners.map(each => each.tenant)).toEqual(w.state.logins)
    expect(w.state.logins).toHaveLength(1)
    expect(await settled(frames.next())).toEqual({ done: false, value: { kind: 'changed' } })
    const pending = frames.next()
    expect(await settled(pending)).toBe('waiting')
    w.state.listeners[0]?.changed()
    w.state.listeners[0]?.changed()
    expect(await settled(pending)).toEqual({ done: false, value: { kind: 'changed' } })
    const last = frames.next()
    expect(await settled(last)).toBe('waiting')
    w.controller.abort()
    expect(await last).toMatchObject({ done: true })
    expect(w.state.listeners).toEqual([])
  })
})
