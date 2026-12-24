import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WatchedWindow } from '../src/model/watched-window.ts'
import { fakeClient, TENANT, view } from './fixtures/client.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('lets go of where the agent was a while after its last step, and at once when nobody looks', async () => {
  const { client, sights } = fakeClient([view('w1')])
  const watched = new WatchedWindow({ client, tenant: TENANT, window: 'w1', draw: () => undefined })
  watched.look({ pixels: 400 })
  const step = { step: 'click', at: { x: 1, y: 2 }, end: 'done' } as const
  const see = async () => {
    sights.at(-1)!.push({ kind: 'agent', ...step })
    await vi.advanceTimersByTimeAsync(10)
  }
  await see()
  await vi.advanceTimersByTimeAsync(3_000)
  await see()
  await vi.advanceTimersByTimeAsync(3_000)
  expect(watched.getState().agent).toEqual(step)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(watched.getState().agent).toBeNull()
  await see()
  watched.leave()
  expect(watched.getState().agent).toBeNull()
})
