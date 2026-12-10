import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { supplyRisksTold } from '../../../src/rows/calendar/context.ts'

type Health = Readonly<{ horizon: string; supply: string }>

function world() {
  const told: string[] = []
  const ctx = { parallel: (name: string) => void told.push(name) } as unknown as Context
  let health: Health | null = { horizon: 'ok', supply: 'ok' }
  const projection = async (calendarId: string) =>
    health === null
      ? { kind: 'error' }
      : {
          kind: 'ok',
          value: {
            calendarId,
            observedAt: '2026-12-10T00:00:00.000Z',
            coverageEnd: null,
            remainingCoverageDays: null,
            consecutiveFailures: 0,
            ...health,
          },
        }
  const ran = supplyRisksTold(ctx, projection as never, ['cn-mainland'] as never)
  return { told, ran, set: (next: Health | null) => void (health = next) }
}

describe('telling that the open supply risks changed, after a supply run', () => {
  it('tells nothing for the first reading nor while the risks stay, tells once when one opens and once when it closes, and reads nothing into a health that cannot be read', async () => {
    const w = world()
    await w.ran()
    await w.ran()
    expect(w.told).toEqual([])
    w.set({ horizon: 'ok', supply: 'failed' })
    await w.ran()
    await w.ran()
    expect(w.told).toEqual(['harness-server/calendar-supply-risks'])
    w.set(null)
    await w.ran()
    expect(w.told).toHaveLength(1)
    w.set({ horizon: 'ok', supply: 'ok' })
    await w.ran()
    expect(w.told).toHaveLength(2)
  })
})
