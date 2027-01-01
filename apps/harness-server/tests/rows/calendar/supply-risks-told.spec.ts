import type { Context } from '@deepseek-ai/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { supplyRiskWatch } from '../../../src/rows/calendar/context.ts'

type Health = Readonly<{
  horizon: string
  supply: string
  remainingCoverageDays: number | null
  consecutiveFailures?: number
}>
const OK: Health = { horizon: 'ok', supply: 'ok', remainingCoverageDays: null }
const DAY = 24 * 3_600_000
// 00:30 of 2026-06-11 in Tokyo.
const START = Date.parse('2026-06-10T15:30:00.000Z')

function world(first: Health | null = OK, others: Readonly<Record<string, Health>> = {}) {
  const time = simulatedTime({ wall: START })
  const told: string[] = []
  const ctx = { parallel: (name: string) => void told.push(name) } as unknown as Context
  let health = first
  let reads = 0
  const projection = async (calendarId: string) => {
    reads++
    if (health === null) return { kind: 'error' }
    const observedAt = new Date(time.source.now()).toISOString()
    const read = others[calendarId] ?? health
    const horizonSince = read.horizon === 'ok' ? null : observedAt
    const failingSince = read.supply === 'failed' ? observedAt : null
    const value = { calendarId, observedAt, coverageEnd: null, consecutiveFailures: 0 }
    return { kind: 'ok', value: { ...value, horizonSince, failingSince, ...read } }
  }
  const watch = supplyRiskWatch(
    ctx,
    time.source,
    projection as never,
    ['jp-legal-holidays', ...Object.keys(others)] as never,
    1000,
  )
  const settled = () => new Promise<void>(resolve => setImmediate(resolve))
  return {
    told,
    reads: () => reads,
    set: (next: Health | null) => void (health = next),
    async ran() {
      watch.wake()
      await settled()
    },
    async passes(ms: number) {
      time.advance(ms)
      await settled()
    },
    stop: () => watch.stop(),
  }
}

describe('telling that the open supply risks changed', () => {
  it('tells nothing for the first reading nor while the risks stay, tells once when one opens and once when it closes', async () => {
    const w = world()
    await w.ran()
    await w.ran()
    expect(w.told).toEqual([])
    w.set({ ...OK, supply: 'failed' })
    await w.ran()
    await w.ran()
    expect(w.told).toEqual(['harness-server/calendar-supply-risks'])
    w.set(OK)
    await w.ran()
    expect(w.told).toHaveLength(2)
    w.stop()
  })

  it('tells once more when an open risk reads otherwise: another failure in a row, or fewer days left', async () => {
    const w = world({ ...OK, supply: 'failed', consecutiveFailures: 1 })
    await w.ran()
    w.set({ ...OK, supply: 'failed', consecutiveFailures: 2 })
    await w.ran()
    await w.ran()
    expect(w.told).toHaveLength(1)
    w.set({ horizon: 'warning', supply: 'ok', remainingCoverageDays: 290 })
    await w.ran()
    w.set({ horizon: 'warning', supply: 'ok', remainingCoverageDays: 289 })
    await w.ran()
    expect(w.told).toHaveLength(3)
    w.stop()
  })

  it('rests after a reading in which no horizon can change by days passing', async () => {
    const w = world()
    await w.ran()
    await w.passes(400 * DAY)
    expect(w.reads()).toBe(1)
    w.stop()
  })

  it('reads again at the start of the day a coverage horizon changes class, and tells the risk that opened then', async () => {
    // Japan warns at 300 days and fewer: with 302 left, the second midnight of Tokyo from now.
    const w = world({ ...OK, remainingCoverageDays: 302 })
    await w.ran()
    w.set({ horizon: 'warning', supply: 'ok', remainingCoverageDays: 300 })
    await w.passes(DAY + 23.5 * 3_600_000 - 1)
    expect(w.reads()).toBe(1)
    await w.passes(1)
    expect(w.reads()).toBe(2)
    expect(w.told).toEqual(['harness-server/calendar-supply-risks'])
    // The next change is the critical floor, 30 days on.
    await w.passes(30 * DAY - 1)
    expect(w.reads()).toBe(2)
    w.set({ horizon: 'critical', supply: 'ok', remainingCoverageDays: 270 })
    await w.passes(1)
    expect(w.told).toHaveLength(2)
    await w.passes(400 * DAY)
    expect(w.reads()).toBe(3)
    w.stop()
  })

  it('reads at the earliest change among the calendars', async () => {
    // China warns at 11 days and fewer: with 50 left that is 39 days on, long after the change of Japan.
    const w = world(
      { ...OK, remainingCoverageDays: 302 },
      { 'cn-legal-holidays': { ...OK, remainingCoverageDays: 50 } },
    )
    await w.ran()
    expect(w.reads()).toBe(2)
    await w.passes(2 * DAY)
    expect(w.reads()).toBe(4)
    w.stop()
  })

  it('reads a health that could not be read again after each retry wait, and reads nothing into it', async () => {
    const w = world()
    await w.ran()
    w.set(null)
    await w.ran()
    expect(w.reads()).toBe(2)
    await w.passes(1000)
    await w.passes(999)
    expect(w.reads()).toBe(3)
    expect(w.told).toEqual([])
    w.set({ ...OK, supply: 'failed' })
    await w.passes(1)
    expect(w.reads()).toBe(4)
    expect(w.told).toEqual(['harness-server/calendar-supply-risks'])
    await w.passes(400 * DAY)
    expect(w.reads()).toBe(4)
    w.stop()
  })
})
