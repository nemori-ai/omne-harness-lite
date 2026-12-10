import { describe, expect, it } from 'vitest'
import type { KeepAlivePolicy } from '../src/cache/keep-alive.ts'
import { createWarmthSchedule, type Warmed } from '../src/cache/warmth.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const POLICY: KeepAlivePolicy = { marginMs: 2 * MINUTE, spareMs: 15_000, most: 3 }

/** A clock the test moves, a store in memory, and an upstream that answers a keep-alive or does not. */
function stage(over: Partial<{ answers: (nth: number) => boolean | Promise<boolean> }> = {}) {
  let now = 0
  const sleepers: { until: number; wake: (how: 'elapsed' | 'cancelled') => void }[] = []
  const stored = new Map<string, Warmed>()
  const sent: { key: string; nth: number; at: number }[] = []
  const reports: string[] = []
  const schedule = createWarmthSchedule({
    policy: POLICY,
    now: () => now,
    wait: (until, signal) =>
      new Promise(wake => {
        if (until <= now) return wake('elapsed')
        const sleeper = { until, wake }
        sleepers.push(sleeper)
        const given = (): void => {
          // A wait that is given up is no longer held: what `waiting` counts are the timers still set.
          sleepers.splice(sleepers.indexOf(sleeper), 1)
          wake('cancelled')
        }
        signal.addEventListener('abort', given, { once: true })
      }),
    load: async () => [...stored.values()],
    save: async record => void stored.set(record.key, record),
    drop: async key => void stored.delete(key),
    send: async (record, nth) => {
      sent.push({ key: record.key, nth, at: now })
      return (over.answers ?? (() => true))(nth)
    },
    report: event => reports.push(`${event.key}: ${event.kind}`),
  })
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 30; turn += 1) await new Promise(done => setImmediate(done))
  }
  const to = async (at: number): Promise<void> => {
    now = at
    for (const each of sleepers.splice(0)) {
      if (each.until <= now) each.wake('elapsed')
      else sleepers.push(each)
    }
    await settle()
  }
  return { schedule, stored, sent, reports, to, settle, waiting: () => sleepers.length }
}
const warmed = (over: Partial<Warmed> = {}): Warmed => ({
  key: 'chain-a',
  entry: { touchedMs: 0, lifetimeMs: HOUR, sent: 0 },
  untilMs: 10 * HOUR,
  ...over,
})

describe('the schedule that keeps the entry of a chain warm', () => {
  it('sends a keep-alive a margin before the entry would die, and the next one a lifetime after that one began', async () => {
    const s = stage()
    await s.schedule.watch(warmed())
    await s.to(58 * MINUTE - 1)
    expect(s.sent).toEqual([])
    await s.to(58 * MINUTE)
    expect(s.sent).toEqual([{ key: 'chain-a', nth: 1, at: 58 * MINUTE }])
    expect(s.stored.get('chain-a')?.entry).toEqual({
      touchedMs: 58 * MINUTE,
      lifetimeMs: HOUR,
      sent: 1,
    })
    await s.to(116 * MINUTE)
    expect(s.sent.map(each => each.nth)).toEqual([1, 2])
  })

  it('stops at the most between two real requests, and keeps nothing of the chain after', async () => {
    const s = stage()
    await s.schedule.watch(warmed())
    for (const minute of [58, 116, 174, 232, 290]) await s.to(minute * MINUTE)
    expect(s.sent.map(each => each.nth)).toEqual([1, 2, 3])
    expect(s.stored.size).toBe(0)
    expect(s.reports).toEqual(['chain-a: stopped spent'])
    expect(s.waiting()).toBe(0)
  })

  it('sends none once the caller no longer wants the chain warm, or a new request continues it', async () => {
    for (const end of ['cool', 'superseded'] as const) {
      const s = stage()
      await s.schedule.watch(warmed())
      await s.schedule[end]('chain-a')
      expect([end, s.waiting()]).toEqual([end, 0])
      await s.to(2 * HOUR)
      expect([end, s.sent, s.stored.size]).toEqual([end, [], 0])
    }
  })

  it('sends none for an entry the caller wants no longer than it lives by itself, and none past the wish', async () => {
    const s = stage()
    await s.schedule.watch(warmed({ untilMs: HOUR }))
    await s.to(2 * HOUR)
    expect([s.sent, s.stored.size]).toEqual([[], 0])
    const t = stage()
    await t.schedule.watch(warmed({ untilMs: 100 * MINUTE }))
    await t.to(58 * MINUTE)
    await t.to(116 * MINUTE)
    // One keep-alive carries the entry to minute 118, past the wish: no second one goes out.
    expect(t.sent.map(each => each.nth)).toEqual([1])
    expect(t.reports).toEqual(['chain-a: stopped over'])
  })

  it('gives a keep-alive up when the timer comes late, rather than find the entry dead', async () => {
    const s = stage()
    await s.schedule.watch(warmed())
    await s.to(HOUR)
    expect([s.sent, s.stored.size, s.reports]).toEqual([[], 0, ['chain-a: stopped late']])
  })

  it('does not send again after a keep-alive that failed, was refused or whose outcome is not known', async () => {
    for (const answers of [() => false, () => Promise.reject(new Error('unknown'))]) {
      const s = stage({ answers })
      await s.schedule.watch(warmed())
      await s.to(58 * MINUTE)
      await s.to(4 * HOUR)
      expect([s.sent.length, s.stored.size, s.reports]).toEqual([1, 0, ['chain-a: stopped failed']])
    }
  })

  it('takes the newest watch of a chain: the request before it is no longer the last', async () => {
    const s = stage()
    await s.schedule.watch(warmed())
    await s.schedule.watch(warmed({ entry: { touchedMs: 30 * MINUTE, lifetimeMs: HOUR, sent: 0 } }))
    expect(s.waiting()).toBe(1)
    await s.to(58 * MINUTE)
    expect(s.sent).toEqual([])
    await s.to(88 * MINUTE)
    expect(s.sent.map(each => each.at)).toEqual([88 * MINUTE])
  })

  it('goes on from what is stored after a restart, with the count it had', async () => {
    const s = stage()
    s.stored.set(
      'chain-a',
      warmed({ entry: { touchedMs: 58 * MINUTE, lifetimeMs: HOUR, sent: 2 } }),
    )
    s.stored.set(
      'chain-b',
      warmed({ key: 'chain-b', entry: { touchedMs: 0, lifetimeMs: HOUR, sent: 0 } }),
    )
    await s.to(70 * MINUTE)
    await s.schedule.resume()
    await s.settle()
    // chain-b was due at minute 58 and the process slept through it: late, given up. chain-a goes on.
    expect(s.reports).toEqual(['chain-b: stopped late'])
    await s.to(116 * MINUTE)
    expect(s.sent).toEqual([{ key: 'chain-a', nth: 3, at: 116 * MINUTE }])
    await s.to(174 * MINUTE)
    expect(s.reports).toEqual(['chain-b: stopped late', 'chain-a: stopped spent'])
  })

  it('sends nothing after it is closed, and leaves what is stored for the next start', async () => {
    const s = stage()
    await s.schedule.watch(warmed())
    s.schedule.close()
    expect(s.waiting()).toBe(0)
    await s.to(2 * HOUR)
    expect([s.sent, s.stored.size]).toEqual([[], 1])
  })
})
