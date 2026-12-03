import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { measuredOf, SWARM, type Level, type SwarmRun } from '../src/suites/swarm.ts'

const level = (over: Partial<Level> = {}): Level => ({
  sessions: 1,
  arrangement: 'one tenant',
  tenants: 1,
  wallMs: 4000,
  roundMs: [2000, 2000],
  sessionMs: [4000],
  calls: 90,
  refused: 0,
  processorMs: 3000,
  ...over,
})

const run = (over: Partial<SwarmRun> = {}): SwarmRun => ({
  levels: [
    level(),
    level({
      sessions: 4,
      wallMs: 8000,
      roundMs: [3000, 4000, 4000, 5000, 4000, 4000, 4000, 4000],
      sessionMs: [7000, 8000, 8000, 8000],
      processorMs: 7600,
    }),
    level({
      sessions: 4,
      arrangement: 'spread',
      tenants: 4,
      wallMs: 6000,
      roundMs: [3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000],
      sessionMs: [6000, 6000, 6000, 6000],
      processorMs: null,
    }),
  ],
  digests: ['a', 'b'],
  ...over,
})

const valueOf = (name: string, of = run()): number | undefined =>
  measuredOf(of).readings.find(reading => reading.name === name)?.value

describe('what the swarm reports', () => {
  it('reports steps a second over every round of every session, two steps a round', () => {
    expect(valueOf('steps a second, 1 sessions, one tenant')).toBe(1)
    expect(valueOf('steps a second, 4 sessions, one tenant')).toBe(2)
    expect(valueOf('steps a second, 4 sessions, spread over 4 tenants')).toBeCloseTo(16 / 6)
  })

  it('reports how much slower a round is than one session alone, and how unfair the sessions were', () => {
    expect(valueOf('round of a session, 4 sessions, one tenant, over one session alone')).toBe(2)
    expect(valueOf('slowest session over fastest, 4 sessions, one tenant')).toBeCloseTo(8 / 7)
    expect(valueOf('slowest session over fastest, 4 sessions, spread over 4 tenants')).toBe(1)
  })

  it('reports the processor time of the server over the wall time only where it was read', () => {
    expect(valueOf('processor time of the server over wall time, 4 sessions, one tenant')).toBe(
      0.95,
    )
    expect(
      valueOf('processor time of the server over wall time, 4 sessions, spread over 4 tenants'),
    ).toBeUndefined()
  })

  it('gates the calls refused only for one session stepping alone, and passes when none was', () => {
    const measured = measuredOf(run())
    expect(measured.gates.map(gate => [gate.name, gate.state])).toEqual([
      ['calls of a session stepping alone refused', 'pass'],
    ])
    expect(outcomeOf(measured)).toBe('pass')
    expect(measured.digests).toEqual(['a', 'b'])
  })

  it('reads the calls refused at a level of more sessions and does not hold them: they follow how fast the server serves', () => {
    const [alone, one, spread] = run().levels
    const measured = measuredOf(run({ levels: [alone!, { ...one!, refused: 3 }, spread!] }))
    expect(outcomeOf(measured)).toBe('pass')
    expect(
      valueOf(
        'calls refused, 4 sessions, one tenant',
        run({ levels: [alone!, { ...one!, refused: 3 }, spread!] }),
      ),
    ).toBe(3)
  })

  it('fails when one session stepping alone had a call refused', () => {
    const [alone, one, spread] = run().levels
    const measured = measuredOf(run({ levels: [{ ...alone!, refused: 1 }, one!, spread!] }))
    expect(judged(measured).map(item => item.outcome)).toEqual(['fail'])
  })

  it('is blocked when the session alone made no call: its must-fail sample came out pass', () => {
    const [alone, one, spread] = run().levels
    const measured = measuredOf(run({ levels: [{ ...alone!, calls: 0 }, one!, spread!] }))
    expect(judged(measured).map(item => item.outcome)).toEqual(['blocked'])
  })

  it('plans the levels, the rounds and both arrangements of each tier', () => {
    expect(SWARM.plan('short').workload).toMatchObject({
      levels: [1, 4, 8],
      rounds: 3,
      arrangements: ['one tenant', 'spread'],
    })
    expect(() => SWARM.plan('huge')).toThrow('swarm has no tier huge')
  })
})
