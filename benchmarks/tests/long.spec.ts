import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { shapeOf } from '../src/shape.ts'
import {
  COARSE,
  heldOf,
  longJudged,
  LONG_SESSION,
  slowedOf,
  STRETCHES,
  stretchOf,
  STRICT,
  SYNTHETIC,
} from '../src/suites/long.ts'
import { syntheticShape } from '../src/synthetic.ts'
import type { Step, Trajectory } from '../src/trajectory.ts'

const step = (round: number, stretch: number, over: Partial<Step> = {}): Step => ({
  round,
  step: 1,
  reads: 280,
  commits: 81,
  commitBytes: 1_500_000,
  requestBytes: 400_000,
  homeBytes: 0,
  otherRequests: 0,
  othersBefore: stretch - 1,
  wallMs: 1010,
  gatewayMs: 10,
  syncs: 12,
  byHandler: {},
  byParticipant: {},
  ...over,
})

function steps(cost: (stretch: number) => Partial<Step> = () => ({})): Step[] {
  const made: Step[] = []
  for (let stretch = 1; stretch <= 8; stretch += 1)
    for (let at = 0; at < 6; at += 1) made.push(step(made.length + 1, stretch, cost(stretch)))
  return made
}

const trajectory = (
  of: readonly Step[],
  kinds: Readonly<Record<string, number>> = {},
): Trajectory => ({
  steps: of,
  openings: [],
  watchings: [],
  rounds: [],
  digests: [],
  kinds,
  entryKinds: [],
  wallMs: 1,
  processorMs: null,
  requests: of.length,
  session: 's',
  others: 7,
})

const TIER = { rounds: [], scales: STRETCHES }
const stateOf = (measured: ReturnType<typeof longJudged>, name: string): string | undefined =>
  measured.gates.find(gate => gate.name === name)?.state

describe('the stretch a step of a replay lies in', () => {
  it('is one before any compaction and one more after each: the requests the trajectory does not hold are the summaries', () => {
    expect(stretchOf(step(1, 1))).toBe(1)
    expect(stretchOf(step(1, 1, { othersBefore: 6 }))).toBe(7)
    expect(stretchOf({ ...step(1, 1), othersBefore: undefined } as unknown as Step)).toBe(1)
  })
})

describe('the gates of a long session', () => {
  const SLOWED =
    'wall time beyond the scripted gateway of a step: the last stretch against the first'

  it('pass a session whose steps cost the same in every stretch', () => {
    const measured = longJudged(trajectory(steps()), TIER)
    expect(measured.gates.map(gate => gate.state)).toEqual(['pass', 'pass', 'pass', 'pass'])
    expect(outcomeOf(measured)).toBe('pass')
  })

  it('held strictly, fail the commits, the reads or the bytes of a step that rise a little with the stretch', () => {
    const more = (field: 'commits' | 'reads' | 'commitBytes', by: number) =>
      longJudged(
        trajectory(steps(stretch => ({ [field]: step(1, 1)[field] + by * stretch }))),
        TIER,
        STRICT,
      )
    expect(stateOf(more('commits', 2), 'commits of a step')).toBe('fail')
    expect(stateOf(more('reads', 10), 'reads of a step')).toBe('fail')
    expect(stateOf(more('commitBytes', 10_000), 'commit bytes of a step')).toBe('fail')
    expect(stateOf(more('commits', 0), 'commits of a step')).toBe('pass')
  })

  it('held strictly, fail the commit bytes of a step that rise with the stretch, however fast its request rises', () => {
    const judged = (by: number) =>
      longJudged(
        trajectory(
          steps(stretch => ({
            commitBytes: step(1, 1).commitBytes + by * stretch,
            requestBytes: step(1, 1).requestBytes + 1_000_000 * stretch,
          })),
        ),
        TIER,
        STRICT,
      )
    expect(stateOf(judged(10_000), 'commit bytes of a step')).toBe('fail')
    expect(stateOf(judged(0), 'commit bytes of a step')).toBe('pass')
  })

  it('held coarsely, as the tiers of the repository are, let a rise of a tenth for each doubling stand and fail one of a fifth', () => {
    const grown = (rate: number) =>
      longJudged(
        trajectory(
          steps(stretch => ({ commits: Math.round(80 * (1 + rate) ** Math.log2(stretch)) })),
        ),
        TIER,
      )
    expect(stateOf(grown(0.1), 'commits of a step')).toBe('pass')
    expect(stateOf(grown(0.2), 'commits of a step')).toBe('fail')
    expect(COARSE.doubling).toBeGreaterThan(STRICT.doubling)
  })

  it('pass a time that is a fifth longer in the last stretch than in the first, and fail it beyond that; half as long again when held coarsely', () => {
    const slower = (lastMs: number, held = STRICT) =>
      slowedOf(
        steps(stretch => ({ wallMs: stretch <= 4 ? 1010 : lastMs })),
        STRETCHES,
        {},
        held,
      )
    expect(slower(10 + 1000 * STRICT.slower).gates[0]).toMatchObject({
      name: SLOWED,
      state: 'pass',
    })
    expect(slower(10 + 1000 * STRICT.slower + 1).gates[0]?.state).toBe('fail')
    expect(slower(10 + 1000 * COARSE.slower, COARSE).gates[0]?.state).toBe('pass')
    expect(slower(10 + 1000 * COARSE.slower + 1, COARSE).gates[0]?.state).toBe('fail')
    expect(slower(1510).readings[0]).toMatchObject({ unit: 'ratio', value: 1.5 })
  })

  it('take what the scripted gateway spent out of the time of a step before it compares', () => {
    const probe = slowedOf(
      steps(stretch => (stretch <= 4 ? {} : { wallMs: 1510, gatewayMs: 510 })),
      STRETCHES,
      {},
    )
    expect(probe.gates[0]?.state).toBe('pass')
  })

  it('carry a sample that must fail and one that must pass for the time, from the same run', () => {
    const { controls } = slowedOf(steps(), STRETCHES, {})
    expect(controls.map(control => [control.expected, control.state])).toEqual([
      ['fail', 'fail'],
      ['pass', 'pass'],
    ])
  })

  it('are blocked without a step in the first stretch, or on a lab that does not say what its gateway spent', () => {
    const late = steps().filter(one => stretchOf(one) > 1)
    expect(slowedOf(late, STRETCHES, {}).gates[0]?.state).toBe('blocked')
    const silent = steps().map(one => ({ ...one, gatewayMs: undefined }) as unknown as Step)
    expect(slowedOf(silent, STRETCHES, {}).gates[0]?.state).toBe('blocked')
  })

  it('let a failure that was accepted stand, with the card and the reason', () => {
    const known = {
      [SLOWED]: { card: '#1823', reason: 'the request is put together anew at every step' },
    }
    const measured = longJudged(trajectory(steps(stretch => ({ wallMs: 1010 * stretch }))), {
      ...TIER,
      known,
    })
    expect(measured.gates.find(gate => gate.name === SLOWED)?.known).toEqual(known[SLOWED])
    expect(judged(measured).find(item => item.gate.name === SLOWED)?.outcome).toBe('pass')
  })

  it('read the number of compactions and every quantity at each stretch, the time of the gateway among them', () => {
    const made = steps().map((one, at) =>
      at % 6 === 5 && at < 42 ? { ...one, otherRequests: 1 } : one,
    )
    const compacted = trajectory(made, { 'message.compaction': 7 })
    expect(
      longJudged(compacted, TIER).readings.find(
        reading => reading.name === 'compactions of the trajectory',
      )?.value,
    ).toBe(7)
    expect(
      longJudged(trajectory(made), TIER).readings.find(
        reading => reading.name === 'compactions of the trajectory',
      )?.value,
    ).toBe(0)
    const names = longJudged(compacted, TIER).readings.map(reading => reading.name)
    expect(names).toContain('compactions of the trajectory')
    expect(names).toContain('time of the scripted gateway of a step at stretch 8')
    expect(names).toContain('wall time beyond the scripted gateway of a step at stretch 1')
    expect(new Set(names).size).toBe(names.length)
  })

  it('keep the commits of a step out of the counts a baseline holds: a call writes again about a minute later, into whichever step runs then', () => {
    const { readings } = longJudged(trajectory(steps()), TIER)
    const kindOf = (name: string) => readings.find(reading => reading.name === name)?.kind
    expect(kindOf('commits of a step at stretch 1')).toBe('clocked')
    expect(kindOf('request bytes after a step at stretch 8')).toBe('clocked')
    expect(kindOf('compactions of the trajectory')).toBe('count')
    const shared = steps().map(one => ({ ...one, byParticipant: { 'tenant-1/tool': 38 } }))
    const share = longJudged(trajectory(shared), TIER).readings.find(
      reading => reading.name === 'commits of a step by tenant-1/tool at stretch 8',
    )
    expect(share?.kind).toBe('clocked')
  })

  it('judge the steps of a replay alone, as the command line does for a real shape: four gates, every sample judged its way', () => {
    const { gates, controls } = heldOf(steps(), STRETCHES, STRICT)
    expect(gates.map(gate => gate.state)).toEqual(['pass', 'pass', 'pass', 'pass'])
    expect(controls.every(control => control.state === control.expected)).toBe(true)
    const worse = heldOf(
      steps(stretch => ({ reads: 280 + 12 * stretch })),
      STRETCHES,
      STRICT,
    )
    expect(worse.gates.map(gate => gate.state)).toEqual(['pass', 'pass', 'fail', 'pass'])
  })
})

describe('the shape the short tier replays', () => {
  it('is the same for the same seed, holds numbers only, and compacts as often as the tier has stretches to fill', () => {
    const shape = syntheticShape(SYNTHETIC)
    expect(syntheticShape(SYNTHETIC)).toEqual(shape)
    expect(shapeOf(JSON.parse(JSON.stringify(shape)))).toEqual(shape)
    expect(shape.compactionCount).toBeGreaterThanOrEqual(SYNTHETIC.stretches - 1)
    expect(syntheticShape({ ...SYNTHETIC, seed: 8 })).not.toEqual(shape)
  })

  it('has the mix of a real session: most calls run a command, a step makes one call as a rule, a round ends with an answer that calls nothing', () => {
    const shape = syntheticShape({ ...SYNTHETIC, stretches: 40 })
    const all = shape.rounds.flatMap(round => round.steps)
    const calls = all.flatMap(one => one.calls)
    const share = (kind: number) => calls.filter(call => call[3] === kind).length / calls.length
    expect(share(2)).toBeGreaterThan(0.45)
    expect(share(1)).toBeGreaterThan(0.15)
    expect(all.filter(one => one.calls.length === 1).length / all.length).toBeGreaterThan(0.5)
    for (const round of shape.rounds) expect(round.steps.at(-1)?.calls).toEqual([])
  })

  it('is replayed by the suite with a script of its own for every round and a compaction due at a quarter of the window', () => {
    const plan = LONG_SESSION.plan('short')
    const workload = plan.workload as { follow?: boolean; rounds: { said?: unknown[] }[] }
    expect(workload.follow).toBe(true)
    expect(workload.rounds.every(round => Array.isArray(round.said))).toBe(true)
    expect(plan.assembly).toMatchObject({ compactionTrigger: '25' })
  })
})
