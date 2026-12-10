import { describe, expect, it, vi } from 'vitest'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { openApplication, owner, request, T1 } from './fixture.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Long enough for a pass a timer started to have read: a pass on this storage takes a few milliseconds. */
const passed = () => new Promise(resolve => setTimeout(resolve, 250))

describe('notification on the time the assembly runs on', () => {
  it('rests while nothing is due: it holds no wait and asks for the tenants no more, however long the time goes on', async () => {
    const time = simulatedTime({ wall: Date.parse('2026-11-18T06:01:00.000Z') })
    const app = await openApplication({ timers: time.source })
    try {
      const atStart = app.scans.count
      expect(time.pending()).toBe(0)
      time.advance(3 * HOUR)
      expect(app.scans.count).toBe(atStart)
      expect(app.reported).toEqual([])
    } finally {
      await app.application.close()
    }
    expect(time.pending()).toBe(0)
  })

  it('a pass that could not read the standing items comes again after the retry interval, then after twice that; one that read them is not followed by another', async () => {
    const time = simulatedTime({ wall: Date.parse('2026-11-18T06:01:00.000Z') })
    const app = await openApplication({ timers: time.source })
    try {
      await app.application.sending.send(owner(), request('b1'))
      await app.application.scan()
      const read = vi.spyOn(app.standing, 'read')
      const passes = (count: number) => vi.waitFor(() => expect(read).toHaveBeenCalledTimes(count))
      app.standing.set({ kind: 'unknown' })
      app.application.look(T1)
      await passes(1)
      await vi.waitFor(() => expect(time.pending()).toBeGreaterThan(0))
      time.advance(MINUTE - 1)
      await passed()
      expect(read).toHaveBeenCalledTimes(1)
      time.advance(1)
      await passes(2)
      time.advance(2 * MINUTE - 1)
      await passed()
      expect(read).toHaveBeenCalledTimes(2)
      app.standing.set({ kind: 'ok', items: [] })
      time.advance(1)
      await passes(3)
      time.advance(20 * MINUTE)
      await passed()
      expect(read).toHaveBeenCalledTimes(3)
      expect(app.reported).toEqual([])
    } finally {
      await app.application.close()
    }
  })
})
