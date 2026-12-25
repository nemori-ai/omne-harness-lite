import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WatchedWindow } from '../src/model/watched-window.ts'
import { inPicture, windowShare } from '../src/model/past-window.ts'
import { fakeClient, picture, stubDecoder, TENANT, view } from './fixtures/client.ts'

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
  sights.at(-1)!.push({ kind: 'held', hold: { holder: 'person', locked: false } as never })
  await vi.advanceTimersByTimeAsync(10)
  expect(watched.getState().hold).toMatchObject({ holder: 'person' })
  watched.leave()
  expect(watched.getState()).toMatchObject({ agent: null, hold: null, link: 'reading' })
})

describe('a picture that goes past its window, for what is open over it', () => {
  const past = { left: 0, top: 0, right: 2_500, bottom: 10_000 }

  it('says of each press which picture it was made in, and the window has its own place again after', async () => {
    stubDecoder()
    const { client, sights, asked } = fakeClient([view('w1')])
    const draw = () => undefined
    const watched = new WatchedWindow({ client, tenant: TENANT, window: 'w1', draw })
    watched.look({ pixels: 400 })
    const see = async (...all: Parameters<(typeof sights)[0]['push']>[0][]) => {
      for (const one of all) sights.at(-1)!.push(one)
      await vi.advanceTimersByTimeAsync(10)
    }
    const hold = { holder: 'person', locked: false, operating: true, asked: false } as const
    const move = { act: 'move', at: { x: 5_000, y: 5_000 } } as const
    await see({ kind: 'held', hold }, picture(1, 'avc1'))
    watched.do(move)
    await see(picture(2, undefined, past))
    expect(watched.getState().past).toEqual(past)
    watched.do(move)
    await see(picture(3))
    expect(watched.getState().past).toBeNull()
    watched.do(move)
    await vi.advanceTimersByTimeAsync(10)
    const inputs = asked('use-window').flatMap(body => (body as { inputs: unknown[] }).inputs)
    expect(inputs).toEqual([move, { ...move, past }, move])
    watched.leave()
    vi.unstubAllGlobals()
  })

  it('has every place of the window where the window is drawn in it', () => {
    expect(inPicture({ x: 10_000, y: 10_000 }, past)).toEqual({ x: 8_000, y: 5_000 })
    expect(inPicture({ x: 0, y: 0 }, { ...past, left: 2_500 })).toEqual({ x: 10_000 / 6, y: 0 })
    expect(windowShare(past)).toBe(0.8)
    expect([inPicture({ x: 7, y: 8 }, null), windowShare(null)]).toEqual([{ x: 7, y: 8 }, 1])
  })
})
