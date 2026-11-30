import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { measuredOf, TWO_TENANTS, type Level, type TenantsRun } from '../src/suites/tenants.ts'

const level = (concurrency: number, over: Partial<Level> = {}): Level => ({
  concurrency,
  quiet: { calls: 12, refused: 0, roundMs: [18_000, 20_000, 19_000] },
  flooded: { calls: 6000, refused: 5000, reasons: { 'basis-unavailable': 5000 } },
  sharedUnavailable: 5000,
  ...over,
})

const run = (over: Partial<TenantsRun> = {}): TenantsRun => ({
  calm: { calls: 10, refused: 0, roundMs: [3000, 2000, 2500] },
  levels: [level(64), level(128)],
  digests: ['a', 'b'],
  wallMs: 200_000,
  processorMs: 150_000,
  ...over,
})

const refusedAt = (concurrency: number, refused: number): Level =>
  level(concurrency, { quiet: { calls: 12, refused, roundMs: [18_000] } })

const unpressed = (concurrency: number): Level =>
  level(concurrency, { flooded: { calls: 900, refused: 0, reasons: {} }, sharedUnavailable: 0 })

describe('the gates of two tenants', () => {
  it('pass when no call of the quiet tenant was refused while the flooding tenant was', () => {
    const measured = measuredOf(run())
    expect(measured.gates.map(gate => [gate.name, gate.state])).toEqual([
      ['calls of the quiet tenant refused, the other at 64', 'pass'],
      ['calls of the quiet tenant refused, the other at 128', 'pass'],
    ])
    expect(outcomeOf(measured)).toBe('pass')
    expect(measured.digests).toEqual(['a', 'b'])
  })

  it('fail at the level where a call of the quiet tenant was refused, and only there', () => {
    const measured = measuredOf(run({ levels: [level(64), refusedAt(128, 1)] }))
    expect(judged(measured).map(item => item.outcome)).toEqual(['pass', 'fail'])
    expect(outcomeOf(measured)).toBe('fail')
  })

  it('are blocked where the flooding tenant was not refused: the flood did not fill the shared domain', () => {
    const measured = measuredOf(run({ levels: [unpressed(64), level(128)] }))
    expect(judged(measured).map(item => [item.outcome, item.note])).toEqual([
      ['blocked', 'its must-fail sample came out pass'],
      ['pass', 'measured 0, expected 0'],
    ])
    expect(outcomeOf(measured)).toBe('blocked')
  })

  it('are blocked when the quiet tenant was refused before the flood: the run does not say what the flood did', () => {
    const measured = measuredOf(run({ calm: { calls: 10, refused: 2, roundMs: [3000] } }))
    expect(judged(measured).map(item => item.note)).toEqual([
      'its must-pass sample came out fail',
      'its must-pass sample came out fail',
    ])
    expect(outcomeOf(measured)).toBe('blocked')
  })
})

describe('the readings of two tenants', () => {
  const valueOf = (measured: ReturnType<typeof measuredOf>, name: string) =>
    measured.readings.find(reading => reading.name === name)

  it('count only what the steps decide: the refused calls of the quiet tenant over all levels', () => {
    const measured = measuredOf(run({ levels: [refusedAt(64, 2), refusedAt(128, 3)] }))
    expect(measured.readings.filter(reading => reading.kind === 'count')).toEqual([
      { name: 'calls of the quiet tenant refused', kind: 'count', unit: 'calls', value: 5 },
    ])
  })

  it('give the round of the quiet tenant under each flood over its round without one', () => {
    const measured = measuredOf(run())
    expect(valueOf(measured, 'round of the quiet tenant, no flood')?.value).toBe(2500)
    expect(valueOf(measured, 'round of the quiet tenant, the other at 64')?.value).toBe(19_000)
    expect(
      valueOf(measured, 'round of the quiet tenant, the other at 128, over no flood'),
    ).toMatchObject({ kind: 'ratio', value: 7.6 })
    expect(
      valueOf(
        measured,
        'reads of the shared identity domain answered unavailable, the other at 64',
      ),
    ).toMatchObject({ kind: 'clocked', value: 5000 })
    expect(valueOf(measured, 'calls of the flooding tenant refused at 128')?.value).toBe(5000)
  })

  it('leave the processor time out when the server did not give it', () => {
    const names = (measured: ReturnType<typeof measuredOf>) =>
      measured.readings.map(reading => reading.name)
    expect(names(measuredOf(run()))).toContain('processor time of the server')
    expect(names(measuredOf(run({ processorMs: null })))).not.toContain(
      'processor time of the server',
    )
  })
})

describe('the workload of two tenants', () => {
  it('doubles the flood from one level to the next, and the full tier gives the quiet tenant more rounds', () => {
    const short = TWO_TENANTS.plan('short').workload as { levels: number[]; rounds: number }
    const full = TWO_TENANTS.plan('full').workload as { levels: number[]; rounds: number }
    expect(short.levels).toEqual([64, 128])
    expect(full.levels).toEqual([64, 128])
    expect(full.rounds).toBeGreaterThan(short.rounds)
  })
})
