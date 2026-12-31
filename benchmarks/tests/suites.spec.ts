import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { profilingOf, type StepLine } from '../src/driver/lab.ts'
import { callId, LIST, requestsOf, roundMark, scriptOf, type RoundShape } from '../src/script.ts'
import { SUITES } from '../src/suites.ts'
import {
  backgroundJudged,
  measuredOf,
  MULTI_ROUND,
  MULTI_STEP,
  roundsJudged,
  stepsJudged,
  takenMeasured,
  writesOf,
} from '../src/suites/sessions.ts'
import {
  BYTE_ALLOWANCE,
  CHANGES,
  gatesOf,
  OWN_READS,
  READ_ALLOWANCE,
  READS,
  readingsOf,
  rungsOf,
  sampleOf,
  UNSWEPT_READS,
  type Axis,
} from '../src/suites/scale.ts'
import {
  compactedIn,
  compactionsIn,
  digestsOf,
  stepsOf,
  type Step,
  type Trajectory,
} from '../src/trajectory.ts'

const step = (round: number, at: number, over: Partial<Step> = {}): Step => ({
  round,
  step: at,
  reads: 900,
  commits: 81,
  commitBytes: 1_000_000,
  requestBytes: 60_000 + 700 * (round * 100 + at),
  homeBytes: 0,
  otherRequests: 0,
  wallMs: 1000,
  byHandler: { 'tenant-1/session.history': 30, 'system.identity/identity.standing': 360 },
  byParticipant: { 'tenant-1/session': 11, 'tenant-1/tool': 31 },
  ...over,
})

const AXIS: Axis = {
  name: 'step',
  from: 'the cost model of the test',
  scales: [2, 4, 8, 16],
  placeOf: one => one.step,
  known: {},
}

const round = (shape: (at: number) => Partial<Step> = () => ({})): Step[] =>
  Array.from({ length: 16 }, (_, index) => step(1, index + 1, shape(index + 1)))

const stateOf = (steps: readonly Step[], name: string, axis: Axis = AXIS) =>
  judged(gatesOf(steps, axis)).find(item => item.gate.name === name)

describe('the gates of an axis', () => {
  it('pass a trajectory whose steps cost the same at every rung', () => {
    const measured = gatesOf(round(), AXIS)
    expect(measured.gates.map(gate => gate.state)).toEqual(['pass', 'pass', 'pass'])
    expect(outcomeOf(measured)).toBe('pass')
  })

  it('fail the commits of a step on a single commit more at a later rung', () => {
    expect(
      stateOf(
        round(at => ({ commits: at > 8 ? 82 : 81 })),
        'commits of a step',
      ),
    ).toMatchObject({
      outcome: 'fail',
    })
  })

  it('fail the commit bytes of a step that grow with the steps before it', () => {
    const grown = round(at => ({ commitBytes: 1_000_000 + at * 4000 }))
    expect(stateOf(grown, 'commit bytes beyond the request of a step')?.outcome).toBe('fail')
    expect(stateOf(grown, 'commits of a step')?.outcome).toBe('pass')
  })

  it('let the commit bytes of a step move by the few bytes the clock writes, and fail them beyond that', () => {
    const request = (at: number): number => 60_000 + 700 * (100 + at)
    const wobbling = round(at => ({
      commitBytes: request(at) + (at === 4 ? 1_000_002 : 1_000_000),
    }))
    expect(stateOf(wobbling, 'commit bytes beyond the request of a step')?.outcome).toBe('pass')
    const beyond = round(at => ({
      commitBytes: request(at) + (at > 8 ? 1_000_000 * (1 + BYTE_ALLOWANCE * 2) : 1_000_000),
    }))
    expect(stateOf(beyond, 'commit bytes beyond the request of a step')?.outcome).toBe('fail')
  })

  it('let the reads of a step move inside the allowance, and fail them beyond it', () => {
    const within = round(at => ({ reads: at > 8 ? 900 * (1 + READ_ALLOWANCE / 2) : 900 }))
    expect(stateOf(within, 'reads of a step')?.outcome).toBe('pass')
    const beyond = round(at => ({ reads: at > 8 ? 900 * (1 + READ_ALLOWANCE * 2) : 900 }))
    expect(stateOf(beyond, 'reads of a step')?.outcome).toBe('fail')
  })

  it('take the middle step of a rung, so one slow step does not decide it', () => {
    expect(
      stateOf(
        round(at => ({ reads: at === 12 ? 2000 : 900 })),
        'reads of a step',
      )?.outcome,
    ).toBe('pass')
  })

  it('are blocked when the request does not grow: the sample that must fail got through', () => {
    const flat = round(() => ({ requestBytes: 60_000 }))
    for (const item of judged(gatesOf(flat, AXIS)))
      expect(item).toMatchObject({ outcome: 'blocked', note: 'its must-fail sample came out pass' })
  })

  it('are blocked when a rung has no step', () => {
    const short = round().slice(0, 8)
    expect(gatesOf(short, AXIS).gates.map(gate => gate.state)).toEqual([
      'blocked',
      'blocked',
      'blocked',
    ])
  })

  it('let a failure that was accepted stand, with the card and the reason', () => {
    const known = {
      'commit bytes beyond the request of a step': { card: '#1', reason: 'the next run' },
    }
    const grown = round(at => ({ commitBytes: 1_000_000 + at * 4000 }))
    expect(
      stateOf(grown, 'commit bytes beyond the request of a step', { ...AXIS, known }),
    ).toMatchObject({
      outcome: 'pass',
      note: expect.stringMatching(/^known failure, accepted in #1: the next run \(values /u),
    })
    expect(
      stateOf(round(), 'commit bytes beyond the request of a step', { ...AXIS, known })?.outcome,
    ).toBe('fail')
  })

  it('hold only the quantities an axis names, each with its two samples', () => {
    const held = gatesOf(round(), { ...AXIS, gated: [READS] })
    expect(held.gates.map(gate => gate.name)).toEqual(['reads of a step'])
    expect(held.controls.map(control => [control.gate, control.expected])).toEqual([
      ['reads of a step', 'fail'],
      ['reads of a step', 'pass'],
    ])
  })

  it('take one request out of the commit bytes: bytes that grow as the request grows pass', () => {
    const carried = round(at => ({ commitBytes: 1_000_000 + 60_000 + 700 * (100 + at) }))
    expect(stateOf(carried, 'commit bytes beyond the request of a step')?.outcome).toBe('pass')
    const twice = round(at => ({ commitBytes: 1_000_000 + 2 * (60_000 + 700 * (100 + at)) }))
    expect(stateOf(twice, 'commit bytes beyond the request of a step')?.outcome).toBe('fail')
  })

  describe('with a design budget for the reads', () => {
    const WITHIN = 'reads of a step within the design budget'
    const VIEWED = 'reads of a step that a view of the writer answers'
    const bounded: Axis = {
      ...AXIS,
      budget: { reads: 350, viewed: 0, from: 'the budget of the test' },
    }
    const lean = (
      reads: number,
      byHandler: Step['byHandler'] = { 'tenant-1/session.history': 30 },
    ) => round(() => ({ reads, byHandler }))

    it('add nothing to an axis without one', () => {
      expect(gatesOf(round(), AXIS).gates.map(gate => gate.name)).not.toContain(WITHIN)
    })

    it('pass the reads of the top rung at the budget, and fail them one above', () => {
      expect(stateOf(lean(350), WITHIN, bounded)).toMatchObject({
        outcome: 'pass',
        gate: { from: 'the budget of the test', detail: 'measured 350, budget 350' },
      })
      expect(stateOf(lean(351), WITHIN, bounded)).toMatchObject({
        outcome: 'fail',
        gate: { detail: 'measured 351, 1 above the design budget 350' },
      })
    })

    it('carry the acceptance of a gate that is known to fail: it passes while it fails, and fails once it holds', () => {
      const known = { card: '#1', reason: 'known in this test' }
      const accepted: Axis = { ...bounded, known: { [VIEWED]: known } }
      const asking = { 'tenant-1/session.work-version': 2, 'tenant-1/session.history': 30 }
      expect(stateOf(lean(300, asking), VIEWED, accepted)).toMatchObject({
        outcome: 'pass',
        gate: { known },
      })
      expect(stateOf(lean(300), VIEWED, accepted)).toMatchObject({ outcome: 'fail' })
      expect(stateOf(lean(300, asking), VIEWED, bounded)).toMatchObject({ outcome: 'fail' })
    })

    it('pass the reads a view answers at their own budget, and fail them one above', () => {
      const waiting: Axis = {
        ...AXIS,
        budget: { reads: 350, viewed: 10, from: 'the budget of the test' },
      }
      const asking = (count: number) => lean(300, { 'tenant-1/session.work-version': count })
      expect(stateOf(asking(10), VIEWED, waiting)).toMatchObject({
        outcome: 'pass',
        gate: { detail: 'measured 10, budget 10' },
      })
      expect(stateOf(asking(11), VIEWED, waiting)).toMatchObject({
        outcome: 'fail',
        gate: { detail: 'measured 11, 1 above the design budget 10' },
      })
      const controls = gatesOf(asking(10), waiting).controls.filter(
        control => control.gate === VIEWED,
      )
      expect(controls.map(control => [control.expected, control.state])).toEqual([
        ['fail', 'fail'],
        ['pass', 'pass'],
      ])
    })

    it('judge the top rung only: a step of an earlier rung above the budget does not fail it', () => {
      const early = round(at => ({ reads: at <= 8 ? 900 : 300, byHandler: {} }))
      expect(stateOf(early, WITHIN, bounded)?.outcome).toBe('pass')
    })

    it('fail a single read of the standing of the account or of the version of the work', () => {
      expect(stateOf(lean(300), VIEWED, bounded)?.outcome).toBe('pass')
      for (const name of ['system.identity/identity.standing', 'tenant-1/session.work-version'])
        expect(stateOf(lean(300, { [name]: 1 }), VIEWED, bounded)).toMatchObject({
          outcome: 'fail',
          gate: { detail: 'measured 1, 1 above the design budget 0' },
        })
    })

    it('add the two up, and count no handler whose name only starts or ends alike', () => {
      const both = lean(300, {
        'system.identity/identity.standing': 2,
        'tenant-1/session.work-version': 3,
      })
      expect(stateOf(both, VIEWED, bounded)?.gate.detail).toBe(
        'measured 5, 5 above the design budget 0',
      )
      const alike = lean(300, {
        'tenant-1/session.work': 4,
        'tenant-1/session.work-version-of': 4,
        'tenant-1/not-identity.standing': 4,
      })
      expect(stateOf(alike, VIEWED, bounded)?.outcome).toBe('pass')
    })

    it('carry a sample that must fail and one that must pass for each of the two', () => {
      const controls = gatesOf(lean(300), bounded).controls.filter(
        control => control.gate === WITHIN || control.gate === VIEWED,
      )
      expect(controls.map(control => [control.gate, control.expected, control.state])).toEqual([
        [WITHIN, 'fail', 'fail'],
        [WITHIN, 'pass', 'pass'],
        [VIEWED, 'fail', 'fail'],
        [VIEWED, 'pass', 'pass'],
      ])
    })

    it('are blocked when the top rung has no step', () => {
      const short = round().slice(0, 8)
      expect(stateOf(short, WITHIN, bounded)?.outcome).toBe('blocked')
      expect(stateOf(short, VIEWED, bounded)?.outcome).toBe('blocked')
    })
  })

  describe('with the budget of a unit of work', () => {
    const COMMITS_WITHIN = 'commits of a step within the budget of a unit of work'
    const READS_WITHIN = 'reads of a step within the budget of a unit of work'
    const united: Axis = {
      ...AXIS,
      unit: { commits: 8, reads: 20, from: 'the unit of work of the test' },
    }
    const costing = (commits: number, reads: number) => round(() => ({ commits, reads }))

    it('add nothing to an axis without one', () => {
      const names = gatesOf(round(), AXIS).gates.map(gate => gate.name)
      expect(names).not.toContain(COMMITS_WITHIN)
      expect(names).not.toContain(READS_WITHIN)
    })

    it('pass the commits of the top rung at the budget, and fail them one above', () => {
      expect(stateOf(costing(8, 20), COMMITS_WITHIN, united)).toMatchObject({
        outcome: 'pass',
        gate: { from: 'the unit of work of the test', detail: 'measured 8, budget 8' },
      })
      expect(stateOf(costing(9, 20), COMMITS_WITHIN, united)).toMatchObject({
        outcome: 'fail',
        gate: { detail: 'measured 9, 1 above the design budget 8' },
      })
    })

    it('pass the reads of the top rung at the budget, and fail them one above', () => {
      expect(stateOf(costing(8, 20), READS_WITHIN, united)).toMatchObject({
        outcome: 'pass',
        gate: { from: 'the unit of work of the test', detail: 'measured 20, budget 20' },
      })
      expect(stateOf(costing(8, 21), READS_WITHIN, united)).toMatchObject({
        outcome: 'fail',
        gate: { detail: 'measured 21, 1 above the design budget 20' },
      })
    })

    it('judge each on its own: commits above the budget do not fail the reads', () => {
      expect(stateOf(costing(81, 20), READS_WITHIN, united)?.outcome).toBe('pass')
      expect(stateOf(costing(8, 284), COMMITS_WITHIN, united)?.outcome).toBe('pass')
    })

    it('judge the top rung only', () => {
      const early = round(at => (at <= 8 ? { commits: 81, reads: 284 } : { commits: 8, reads: 20 }))
      expect(stateOf(early, COMMITS_WITHIN, united)?.outcome).toBe('pass')
      expect(stateOf(early, READS_WITHIN, united)?.outcome).toBe('pass')
    })

    it('carry for each the bytes of the same step, which must fail, and its one model request, which must pass', () => {
      const controls = gatesOf(costing(81, 284), united).controls.filter(
        control => control.gate === COMMITS_WITHIN || control.gate === READS_WITHIN,
      )
      expect(controls.map(control => [control.gate, control.expected, control.state])).toEqual([
        [COMMITS_WITHIN, 'fail', 'fail'],
        [COMMITS_WITHIN, 'pass', 'pass'],
        [READS_WITHIN, 'fail', 'fail'],
        [READS_WITHIN, 'pass', 'pass'],
      ])
    })

    it('are blocked when a step commits no more bytes than the budget: the sample that must fail got through', () => {
      const empty = round(() => ({ commits: 8, reads: 20, commitBytes: 8 }))
      expect(stateOf(empty, COMMITS_WITHIN, united)).toMatchObject({
        outcome: 'blocked',
        note: 'its must-fail sample came out pass',
      })
    })

    it('are blocked when the top rung has no step', () => {
      const short = round().slice(0, 8)
      expect(stateOf(short, COMMITS_WITHIN, united)?.outcome).toBe('blocked')
      expect(stateOf(short, READS_WITHIN, united)?.outcome).toBe('blocked')
    })

    it('stand beside the design budget of the reads, which keeps its own gates', () => {
      const both: Axis = {
        ...united,
        budget: { reads: 350, viewed: 10, from: 'the budget of the test' },
      }
      const names = gatesOf(costing(81, 284), both).gates.map(gate => gate.name)
      expect(names.slice(-4)).toEqual([
        'reads of a step within the design budget',
        'reads of a step that a view of the writer answers',
        COMMITS_WITHIN,
        READS_WITHIN,
      ])
      expect(
        stateOf(costing(81, 284), 'reads of a step within the design budget', both)?.outcome,
      ).toBe('pass')
      expect(stateOf(costing(81, 284), READS_WITHIN, both)?.outcome).toBe('fail')
    })
  })

  it('put a step in the rung above half its scale and up to it', () => {
    expect(
      rungsOf(round(), [2, 4, 8, 16], one => one.step).map(rung => rung.steps.map(one => one.step)),
    ).toEqual([[2], [3, 4], [5, 6, 7, 8], [9, 10, 11, 12, 13, 14, 15, 16]])
  })
})

describe('the request bytes of a rung', () => {
  // The same run put in two places: every step names its workspace `at` times, and the path is 14 bytes longer in the second.
  const placed = (longer: number) =>
    round(at => ({
      requestBytes: 60_000 + 700 * at + (70 + longer) * at,
      homeBytes: (70 + longer) * at,
    }))
  const counts = (steps: readonly Step[]) =>
    readingsOf(steps, AXIS)
      .filter(reading => reading.name.startsWith('request bytes after'))
      .map(reading => [reading.name, reading.kind, reading.value])

  it('leave out the bytes that spell where the lab runs: the count is the same wherever the run was put', () => {
    expect(counts(placed(14))).toEqual(counts(placed(0)))
    expect(counts(placed(0))).toContainEqual([
      'request bytes after a step at step 16',
      'count',
      68_750,
    ])
  })

  it('stay whole in what a step commits beyond its request: the commit carries the path too', () => {
    const beyond = (steps: readonly Step[]) =>
      readingsOf(steps, AXIS).find(
        reading => reading.name === 'commit bytes beyond the request of a step at step 16',
      )?.value
    expect(beyond(placed(0))).toBe(1_000_000 - (60_000 + 770 * 12.5))
    expect(beyond(placed(14))).toBe(1_000_000 - (60_000 + 784 * 12.5))
  })
})

describe('what a trajectory comes to', () => {
  const trajectory: Trajectory = {
    steps: round(),
    openings: [],
    watchings: [],
    rounds: [],
    digests: ['a', 'b'],
    kinds: { 'message.user': 1 },
    entryKinds: [],
    wallMs: 1234.5,
    processorMs: 2000,
    requests: 17,
    session: 's',
    others: 0,
  }

  it('gives every quantity at every rung, who committed and who read at the top rung, the floor and the times', () => {
    const { readings } = measuredOf(trajectory, AXIS)
    const named = (name: string) => readings.find(reading => reading.name === name)
    expect(named('commits of a step at step 16')).toMatchObject({ kind: 'count', value: 81 })
    expect(named('reads of a step at step 2')).toMatchObject({ kind: 'clocked', value: 900 })
    expect(named('commit bytes of a step at step 4')).toMatchObject({ kind: 'clocked' })
    expect(named('commit bytes of a step on an empty session')).toMatchObject({ kind: 'clocked' })
    expect(named('request bytes after a step at step 4')).toMatchObject({ kind: 'count' })
    expect(named('commits of a step by tenant-1/tool at step 16')).toMatchObject({
      kind: 'count',
      value: 31,
    })
    expect(named('reads of a step by system.identity/identity.standing at step 16')).toMatchObject({
      kind: 'clocked',
      value: 360,
    })
    expect(named('commits of a step on an empty session')).toMatchObject({ value: 81 })
    expect(named('wall time of a step at step 2')).toMatchObject({ kind: 'time', value: 1000 })
    expect(named('wall time of the trajectory')).toMatchObject({ kind: 'time', value: 1235 })
    expect(named('processor time of the server')).toMatchObject({ kind: 'time', value: 2000 })
  })

  it('gives a timed round the wall and processor times and what a step reads and commits in bytes, each with its smallest change', () => {
    expect(sampleOf(trajectory)).toEqual({
      digests: ['a', 'b'],
      measures: {
        'wall ms': 1234.5,
        'server processor ms': 2000,
        'wall ms of a step': 1000,
        'reads of a step': 900,
        'commit bytes of a step': 1_000_000,
      },
    })
    expect(CHANGES).toEqual({
      'reads of a step': READ_ALLOWANCE,
      'commit bytes of a step': BYTE_ALLOWANCE,
    })
    // The suites that measure a step; the others time nothing a smallest change is named for.
    const others = ['two-tenants', 'swarm', 'cache', 'new-session', 'fan-out', 'idle', 'sandbox']
    for (const suite of SUITES.filter(suite => !others.includes(suite.id)))
      expect(suite.changes).toBe(CHANGES)
    for (const suite of SUITES.filter(suite => others.includes(suite.id)))
      expect(suite.changes).toBeUndefined()
  })

  it('reads the wall time of a step as the middle step of each rung, and of the whole run in a timed round', () => {
    const slowing = round(at => ({ wallMs: at === 12 ? 9000 : 100 * at }))
    const { readings } = measuredOf({ ...trajectory, steps: slowing }, AXIS)
    const named = (name: string) => readings.find(reading => reading.name === name)?.value
    expect(named('wall time of a step at step 4')).toBe(350)
    expect(named('wall time of a step at step 16')).toBe(1350)
    const { measures } = sampleOf({ ...trajectory, steps: slowing })
    expect(measures['wall ms of a step']).toBe(850)
    expect(Object.keys(measures)[0]).toBe('wall ms')
  })

  it('holds no gate on the wall time of a step: a time kept in the repository gates nothing', () => {
    const { gates } = measuredOf(trajectory, AXIS)
    expect(gates.filter(gate => gate.name.includes('wall time of a step'))).toEqual([])
  })

  it('names who committed and who read in the middle step of the top rung, not who did so once on its own clock', () => {
    const once = round(at =>
      at === 12
        ? {
            byParticipant: { 'tenant-1/session': 11, 'tenant-1/media.index': 1 },
            byHandler: { 'tenant-1/session.history': 30, 'tenant-1/media.index.read': 1 },
          }
        : {},
    )
    const { readings } = measuredOf({ ...trajectory, steps: once }, AXIS)
    const names = readings.map(reading => reading.name)
    expect(names).toContain('commits of a step by tenant-1/session at step 16')
    expect(names).toContain('reads of a step by tenant-1/session.history at step 16')
    expect(names).not.toContain('commits of a step by tenant-1/media.index at step 16')
    expect(names).not.toContain('reads of a step by tenant-1/media.index.read at step 16')
  })

  it('leaves out the processor time where it cannot be read', () => {
    const { readings } = measuredOf({ ...trajectory, processorMs: null }, AXIS)
    expect(readings.some(reading => reading.name === 'processor time of the server')).toBe(false)
  })
})

describe('the script of a trajectory', () => {
  const two: RoundShape = { steps: [[LIST], [LIST, LIST]] }

  it('finds every step by the calls before it, and ends a round after its last step', () => {
    const { script, places } = scriptOf([two, { steps: [] }], [{ when: {}, say: 'other' }])
    const steps = script.steps as {
      when: { has: string[]; lacks: string[] }
      say?: string
      call?: { id: string }[]
    }[]
    expect(places).toEqual([
      null,
      { round: 2, step: 'end' },
      { round: 1, step: 'end' },
      { round: 1, step: 2 },
      { round: 1, step: 1 },
    ])
    expect(steps[0]).toEqual({ when: {}, say: 'other' })
    steps.shift()
    expect(steps).toHaveLength(4)
    const fits = (rule: (typeof steps)[number], body: string) =>
      rule.when.has.every(word => body.includes(word)) &&
      !rule.when.lacks.some(word => body.includes(word))
    const answerTo = (body: string) => steps.find(rule => fits(rule, body))
    expect(answerTo(roundMark(1))?.call?.map(call => call.id)).toEqual([callId(1, 1, 1)])
    expect(answerTo(`${roundMark(1)} ${callId(1, 1, 1)}`)?.call?.map(call => call.id)).toEqual([
      callId(1, 2, 1),
      callId(1, 2, 2),
    ])
    const afterAll = `${roundMark(1)} ${callId(1, 1, 1)} ${callId(1, 2, 1)} ${callId(1, 2, 2)}`
    expect(answerTo(afterAll)?.say).toBe(`finished ${roundMark(1)}`)
    expect(answerTo(`${afterAll} finished ${roundMark(2)}`)?.say).toBe(`finished ${roundMark(2)}`)
    expect(requestsOf(two)).toBe(3)
  })
})

const line = (
  request: number,
  reads: number,
  committed: number,
  step: number | null,
): StepLine => ({
  request,
  step,
  requestBytes: 1000 * request,
  homeBytes: 0,
  requestDigest: `sha256:${String(request)}`,
  receivedMs: request ** 2 * 10,
  storage: {
    reads: [
      {
        domain: 'tenant/org_a/acc_b',
        handler: 'session.history',
        read: reads,
        unavailable: 0,
        cancelled: 0,
      },
      {
        domain: 'system.identity',
        handler: 'identity.standing',
        read: reads * 2,
        unavailable: 3,
        cancelled: 0,
      },
    ],
    commits: [
      {
        domain: 'tenant/org_a/acc_b',
        committed,
        recalled: 0,
        rolledBack: 0,
        unknown: 0,
        conflicted: 0,
        rejected: 0,
        bytes: committed * 100,
      },
    ],
    participants: [
      { domain: 'tenant/org_a/acc_b', participant: 'session', committed, bytes: committed * 90 },
    ],
    queries: [],
  },
})

describe('the steps of a trajectory', () => {
  const shapes: RoundShape[] = [{ steps: [[LIST], [LIST]] }, { steps: [[LIST]] }]
  const { places } = scriptOf(shapes)
  const at = (round: number, step: number | 'end'): number =>
    places.findIndex(place => place?.round === round && place.step === step)
  const lines = [
    line(1, 10, 1, at(1, 1)),
    line(2, 25, 3, at(1, 2)),
    line(3, 45, 6, at(1, 'end')),
    line(4, 100, 20, at(2, 1)),
    line(5, 130, 24, at(2, 'end')),
  ]

  it('are what the storage gained between two requests of one round, never across the end of a round', () => {
    expect(stepsOf(lines, places)).toEqual([
      expect.objectContaining({
        round: 1,
        step: 1,
        reads: 45,
        commits: 2,
        commitBytes: 200,
        requestBytes: 2000,
      }),
      expect.objectContaining({ round: 1, step: 2, reads: 60, commits: 3 }),
      expect.objectContaining({ round: 2, step: 1, reads: 90, commits: 4, requestBytes: 5000 }),
    ])
  })

  it('last from the line that opens them to the next line of the trajectory, by the clock of the driver', () => {
    expect(stepsOf(lines, places).map(one => one.wallMs)).toEqual([30, 50, 90])
    const between = [lines[0]!, line(9, 12, 2, null), ...lines.slice(1)]
    expect(stepsOf(between, places)[0]?.wallMs).toBe(30)
  })

  it('count a request the trajectory does not hold into the step it fell in, and open no step for it', () => {
    const between = [
      lines[0]!,
      line(9, 12, 2, null),
      line(9, 14, 2, places.length),
      ...lines.slice(1),
    ]
    const [first, second] = stepsOf(between, places)
    expect(first).toMatchObject({ round: 1, step: 1, reads: 45, commits: 2, otherRequests: 2 })
    expect(second).toMatchObject({ round: 1, step: 2, otherRequests: 0 })
    expect(stepsOf(between, places)).toHaveLength(3)
  })

  it('name the domain of a tenant by the order it appears in, never by its identifiers', () => {
    const [first] = stepsOf(lines, places)
    expect(first?.byHandler).toEqual({
      'system.identity/identity.standing': 30,
      'tenant-1/session.history': 15,
    })
    expect(first?.byParticipant).toEqual({ 'tenant-1/session': 2 })
    expect(JSON.stringify(stepsOf(lines, places))).not.toContain('org_a')
  })

  it('name the domain of a session and of a slot by the order it appears in, never by its identifiers', () => {
    const slot = 'slot/{"organization":"org_a","account":"acc_b"}/local'
    const owned = lines.map(one => {
      const committed = one.storage.commits[0]!.committed
      const read = one.storage.reads[0]!.read
      return {
        ...one,
        storage: {
          ...one.storage,
          reads: [
            ...one.storage.reads,
            { domain: slot, handler: 'model.call', read, unavailable: 0, cancelled: 0 },
          ],
          participants: [
            ...one.storage.participants,
            { domain: 'session/sha256-abc', participant: 'session', committed, bytes: 1 },
            { domain: 'session/sha256-def', participant: 'session', committed, bytes: 1 },
            { domain: slot, participant: 'model', committed, bytes: 1 },
          ],
        },
      }
    })
    const [first] = stepsOf(owned, places)
    expect(first?.byHandler).toEqual({
      'slot-1/model.call': 15,
      'system.identity/identity.standing': 30,
      'tenant-1/session.history': 15,
    })
    expect(first?.byParticipant).toEqual({
      'session-1/session': 2,
      'session-2/session': 2,
      'slot-1/model': 2,
      'tenant-1/session': 2,
    })
    const told = JSON.stringify(stepsOf(owned, places))
    for (const identifier of ['org_a', 'sha256-abc', 'sha256-def'])
      expect(told).not.toContain(identifier)
  })

  it('leave out a step whose next request never came', () => {
    expect(stepsOf(lines.slice(0, 4), places)).toHaveLength(2)
  })

  it('carry the bytes each participant wrote in the step', () => {
    const [first, second] = stepsOf(lines, places)
    expect(first?.byParticipantBytes).toEqual({ 'tenant-1/session': 180 })
    expect(second?.byParticipantBytes).toEqual({ 'tenant-1/session': 270 })
  })

  it('carry the cost of each statement the step ran when the storage counted statements, and nothing when it did not', () => {
    const sql = 'SELECT 1 FROM sl_entry WHERE tenant = ?'
    const counted = (from: StepLine, executed: number): StepLine => ({
      ...from,
      storage: {
        ...from.storage,
        statements: [
          {
            domain: 'tenant/org_a/acc_b',
            owner: 'session',
            sql,
            executed,
            micros: executed * 40,
            rows: executed,
            changes: executed,
            fullscanSteps: 0,
            vmSteps: executed * 12,
            writtenBytes: executed * 100,
            plan: ['SEARCH sl_entry USING PRIMARY KEY (tenant=?)'],
          },
        ],
      },
    })
    const withStatements = [counted(lines[0]!, 3), counted(lines[1]!, 3), counted(lines[2]!, 10)]
    const [first, second] = stepsOf(withStatements, places)
    expect(first?.byStatement).toEqual({})
    expect(second?.byStatement).toEqual({
      [`tenant-1/session/${sql}`]: {
        executed: 7,
        micros: 280,
        rows: 7,
        changes: 7,
        fullscanSteps: 0,
        vmSteps: 84,
        writtenBytes: 700,
      },
    })
    expect(stepsOf(lines, places)[0]).not.toHaveProperty('byStatement')
  })
})

describe('what a run leaves at the edge of the measurement', () => {
  const history = [
    '#30 message.user: please work mk-round-0001',
    '#32 run.started: Run run_abc started (entry interactive)',
    '#50 message.assistant: [tool call Files call_r0001_s0001_c0001] {"entries":[]}',
    '#62 message.tool: [tool result call_r0001_s0001_c0001]',
    '    done request="c4d6b346"',
    '#72 message.assistant: finished mk-round-0001',
    '#75 run.terminal: Run run_abc ended: completed',
  ].join('\n')

  it('does not move with the order two entries landed in: a run and its repeat may interleave them differently', () => {
    const lines = history.split('\n')
    const swapped = [lines[0], lines[1], lines[3], lines[4], lines[2], ...lines.slice(5)].join('\n')
    expect(digestsOf(swapped).digests).toEqual(digestsOf(history).digests)
  })

  it('is one digest for each visible entry, and does not move with identifiers the product made up', () => {
    const { digests, kinds } = digestsOf(history)
    expect(digests).toHaveLength(6)
    expect(kinds).toEqual({
      'message.user': 1,
      'run.started': 1,
      'message.assistant': 2,
      'message.tool': 1,
      'run.terminal': 1,
    })
    const other = history
      .replaceAll('run_abc', 'run_xyz')
      .replace('c4d6b346', '00000000')
      .replace('#75', '#99')
    expect(digestsOf(other).digests).toEqual(digests)
  })

  it('counts the compactions a session took from the history alone, the summary request of none among them', () => {
    const compacted = `${history}\n#80 message.compaction: [compaction message]\n#81 history.annotated: 4 targets`
    expect(compactionsIn(history)).toBe(0)
    expect(compactionsIn(compacted)).toBe(1)
    expect(compactionsIn(`${compacted}\n#90 message.compaction: [compaction message]`)).toBe(2)
  })

  it('tells which request came first after each compaction, by the requests answered before it', () => {
    const compaction = '#80 message.compaction: [compaction message]'
    const next = '#90 message.assistant: finished mk-round-0002'
    expect(compactedIn(history)).toEqual([])
    expect(compactedIn([compaction, history].join('\n'))).toEqual([0])
    expect(compactedIn([history, compaction, next].join('\n'))).toEqual([2])
    // Two in a row come before one request.
    expect(compactedIn([history, compaction, compaction, next, compaction].join('\n'))).toEqual([
      2, 3,
    ])
  })

  it('moves when the work differs: another call, another input', () => {
    const { digests } = digestsOf(history)
    expect(
      digestsOf(history.replace('call_r0001_s0001_c0001]', 'call_r0001_s0009_c0001]')).digests,
    ).not.toEqual(digests)
    expect(digestsOf(history.replace('mk-round-0001', 'mk-round-0002')).digests).not.toEqual(
      digests,
    )
  })
})

describe('the suites', () => {
  it('are registered, each with a short and a full tier, a workload and the paths that move it', () => {
    expect(SUITES.map(suite => suite.id)).toEqual([
      'multi-step',
      'multi-round',
      'cold-open',
      'catch-up',
      'compaction',
      'tool-result',
      'background-calls',
      'attachments',
      'two-tenants',
      'swarm',
      'long-session',
      'cache',
      'new-session',
      'fan-out',
      'idle',
      'sandbox',
    ])
    for (const suite of SUITES) {
      // The cache suite has one tier more: its other assembly, on the default model of the release.
      expect(suite.tiers).toEqual(
        suite.id === 'cache'
          ? [
              'short',
              'full',
              'warmth',
              'rewrite',
              'automatic',
              'space',
              'space-1',
              'space-2',
              'space-3',
              'space-4',
              'space-automatic',
              'pilot',
              'sample',
            ]
          : ['short', 'full'],
      )
      // The sandbox suite starts no server.
      expect(suite.paths).toContain(
        suite.id === 'sandbox' ? 'packages/execution' : 'packages/storage',
      )
      expect(suite.limits.length).toBeGreaterThan(0)
      const short = suite.plan('short')
      expect(short.workload).toMatchObject({ suite: suite.id, tier: 'short' })
      expect(JSON.stringify(suite.plan('full').workload)).not.toBe(JSON.stringify(short.workload))
      expect(() => suite.plan('huge')).toThrow('has no tier huge')
    }
  })

  it('judge the open background calls by what really running calls cost: the reads that rise stand as known, the commits are read by the clock and hold no gate', () => {
    const measured = [296, 326, 394, 1500]
    const costs = (at: number): Partial<Step> => ({
      reads: measured[Math.ceil(Math.log2(at)) - 1] ?? 296,
      commits: at > 8 ? 61 : at > 4 ? 70 : 69,
    })
    const trajectory: Trajectory = {
      steps: round(costs),
      openings: [],
      watchings: [],
      rounds: [],
      digests: [],
      kinds: {},
      entryKinds: [],
      wallMs: 1,
      processorMs: null,
      requests: 17,
      session: 's',
      others: 0,
    }
    const judgedOf = backgroundJudged(trajectory, { rounds: [], scales: [2, 4, 8, 16] })
    const verdicts = judged(judgedOf)
    const reads = verdicts.find(item => item.gate.name === 'reads of a step')
    expect([reads?.gate.state, reads?.outcome, reads?.gate.known?.card]).toEqual([
      'fail',
      'pass',
      '#1823',
    ])
    expect(verdicts.find(item => item.gate.name === 'commits of a step')).toBeUndefined()
    expect(
      judgedOf.readings.find(
        reading => reading.name === 'commits of a step at open background calls 16',
      )?.kind,
    ).toBe('clocked')
    const level = backgroundJudged(
      { ...trajectory, steps: round() },
      { rounds: [], scales: [2, 4, 8, 16] },
    )
    expect(judged(level).find(item => item.gate.name === 'reads of a step')?.outcome).toBe('fail')
  })

  it('ask different questions: many steps of one round, many rounds of one step', () => {
    type Workload = { rounds: { steps: unknown[] }[] }
    const steps = MULTI_STEP.plan('short').workload as Workload
    const rounds = MULTI_ROUND.plan('short').workload as Workload
    expect([steps.rounds.length, steps.rounds[0]?.steps.length]).toEqual([1, 32])
    expect([rounds.rounds.length, rounds.rounds[0]?.steps.length]).toEqual([16, 1])
  })

  it('refuse a profile where the server restarts within a run, before anything starts', async () => {
    const place = { root: '/nowhere', dataDirectory: '/nowhere' }
    const coldOpen = SUITES.find(suite => suite.id === 'cold-open')
    await expect(coldOpen?.profile?.('short', place, '/nowhere/profiles')).resolves.toEqual({
      state: 'blocked',
      reason: 'cold-open restarts the server within a run: one profile does not hold it',
    })
  })

  it('start a profiled server with the sampling flags and a longer time to write the profile out', () => {
    expect(profilingOf(undefined)).toEqual({ flags: [], stopMs: 30_000 })
    expect(profilingOf('/out/profiles')).toEqual({
      flags: ['--cpu-prof', '--cpu-prof-dir', '/out/profiles', '--cpu-prof-interval', '4000'],
      stopMs: 600_000,
    })
  })

  it('put what sets a workload apart into its identity: the files, the restarts, the trigger of a compaction', () => {
    const byId = (id: string) => SUITES.find(suite => suite.id === id)!.plan('short')
    expect(byId('tool-result').workload).toMatchObject({
      files: { 'sized-1k.txt': 1024, 'sized-8k.txt': 8192 },
    })
    expect(byId('cold-open').workload).toMatchObject({ restartBefore: [3, 5, 9, 17] })
    expect(byId('compaction').assembly).toMatchObject({ compactionTrigger: '20' })
    expect(byId('multi-step').assembly).toMatchObject({ compactionTrigger: 'release' })
    expect(byId('attachments').workload).toMatchObject({
      rounds: expect.arrayContaining([expect.objectContaining({ attachBytes: 65536 })]),
    })
  })
})

describe('the budget of a unit of work in the suites of a step', () => {
  const COMMITS_WITHIN = 'commits of a step within the budget of a unit of work'
  const READS_WITHIN = 'reads of a step within the budget of a unit of work'
  const run = (count: number, place: (index: number) => [number, number], cost: Partial<Step>) => ({
    steps: Array.from({ length: count }, (_, index) => step(...place(index), cost)),
    openings: [],
    watchings: [],
    rounds: [],
    digests: [],
    kinds: {},
    entryKinds: [],
    wallMs: 1,
    processorMs: null,
    requests: count,
    session: 's',
    others: 0,
  })
  const today = { commits: 81, reads: 284, byHandler: {} }
  const fitting = { commits: 8, reads: 20, byHandler: {} }
  const suites = [
    {
      name: 'multi-step',
      judge: (cost: Partial<Step>) =>
        stepsJudged(
          run(32, index => [1, index + 1], cost),
          { rounds: [], scales: [4, 8, 16, 32] },
        ),
    },
    {
      name: 'multi-round',
      judge: (cost: Partial<Step>) =>
        roundsJudged(
          run(16, index => [index + 1, 1], cost),
          { rounds: [], scales: [2, 4, 8, 16] },
        ),
    },
  ]

  const [stepSuite, roundSuite] = suites as [(typeof suites)[number], (typeof suites)[number]]

  it('multi-round: a step of today fails both and stands accepted in the card of the run', () => {
    const verdicts = judged(roundSuite.judge(today))
    for (const name of [COMMITS_WITHIN, READS_WITHIN])
      expect(verdicts.find(item => item.gate.name === name)).toMatchObject({
        outcome: 'pass',
        note: expect.stringMatching(/^known failure, accepted in #1811: /u),
        gate: { from: expect.stringContaining('one unit of work') },
      })
    expect(verdicts.find(item => item.gate.name === COMMITS_WITHIN)?.gate.detail).toContain(
      'measured 81, 73 above the design budget 8',
    )
    expect(verdicts.find(item => item.gate.name === READS_WITHIN)?.gate.detail).toContain(
      'measured 284, 264 above the design budget 20',
    )
  })

  it('multi-round: a step that fits asks for the acceptance to be removed', () => {
    const verdicts = judged(roundSuite.judge(fitting))
    for (const name of [COMMITS_WITHIN, READS_WITHIN])
      expect(verdicts.find(item => item.gate.name === name)?.outcome).toBe('fail')
  })

  it('multi-step: no acceptance stands, so a step of today fails both and a step that fits passes both', () => {
    const over = judged(stepSuite.judge(today))
    const within = judged(stepSuite.judge(fitting))
    for (const name of [COMMITS_WITHIN, READS_WITHIN]) {
      const failed = over.find(item => item.gate.name === name)
      expect(failed?.outcome).toBe('fail')
      expect(failed?.note).not.toMatch(/^known failure/u)
      expect(within.find(item => item.gate.name === name)?.outcome).toBe('pass')
    }
    expect(over.find(item => item.gate.name === COMMITS_WITHIN)?.gate.detail).toContain(
      'measured 81, 73 above the design budget 8',
    )
    expect(over.find(item => item.gate.name === READS_WITHIN)?.gate.detail).toContain(
      'measured 284, 264 above the design budget 20',
    )
  })
})

describe('what taking an input comes to', () => {
  const opening = (round: number, commits: number) => ({
    round,
    cold: false,
    otherRequests: 0,
    compactions: 0,
    reads: 380,
    commits,
    commitBytes: 60_000,
    requestBytes: 60_000 + 700 * round,
    homeBytes: 0,
    byHandler: {},
  })
  const axis: Axis<ReturnType<typeof opening>> = {
    name: 'round',
    span: 'taking an input',
    from: 'the cost model of the test',
    scales: [2, 4],
    placeOf: one => one.round,
    gated: [],
    known: {},
  }
  const trajectory: Trajectory = {
    steps: [],
    openings: [],
    watchings: [],
    rounds: [],
    digests: [],
    kinds: {},
    entryKinds: [],
    wallMs: 1,
    processorMs: null,
    requests: 4,
    session: 's',
    others: 0,
  }

  it('reads the commits with the clock: the span starts at a moment of the client, and one more commit can fall in it', () => {
    const openings = [opening(1, 30), opening(2, 30), opening(3, 30), opening(4, 31)]
    const { readings } = takenMeasured(trajectory, openings, axis)
    const named = (name: string) => readings.find(reading => reading.name === name)
    expect(named('commits of taking an input at round 4')).toMatchObject({
      kind: 'clocked',
      value: 30.5,
    })
    expect(named('commit bytes of taking an input at round 4')).toMatchObject({ kind: 'clocked' })
    expect(named('reads of taking an input at round 4')).toMatchObject({ kind: 'clocked' })
    expect(named('request bytes after taking an input at round 4')).toMatchObject({
      kind: 'count',
    })
  })

  it('takes the recognition of the requests out of the reads: one more request for a part of a file is not a read that grew', () => {
    const NAME = 'reads beyond the recognition of the requests of taking an input'
    const taking = (round: number, requests: number, other = 0) => ({
      ...opening(round, 30),
      reads: 130 + 2 * requests + other,
      byHandler: {
        'system.identity/identity.login-by-proof': requests,
        'system.identity/identity.governance': requests,
        'system.identity/identity.standing': 0,
        'tenant-1/session.history': 17 + other,
      },
    })
    const held = { ...axis, scales: [1, 2, 4, 8], gated: [OWN_READS] }
    const outcome = (openings: ReturnType<typeof taking>[]) =>
      judged(gatesOf(openings, held)).find(item => item.gate.name === NAME)?.outcome
    const byParts = [1, 2, 4, 8].map(round => taking(round, 5 + round))
    expect(outcome(byParts)).toBe('pass')
    expect(
      takenMeasured(trajectory, byParts, held).readings.find(
        reading => reading.name === `${NAME} at round 8`,
      ),
    ).toMatchObject({ kind: 'clocked', value: 130 })
    const grown = [1, 2, 4, 8].map(round => taking(round, 5, round * 3))
    expect(outcome(grown)).toBe('fail')
  })

  it('takes the sweep of the tool ledger out of the reads: a sweep that falls in the span or does not is not a read that grew', () => {
    const NAME = 'reads beyond the sweep of the tool ledger of taking an input'
    const taking = (round: number, swept: number, other = 0) => ({
      ...opening(round, 30),
      reads: 1070 + swept + other,
      byHandler: {
        'tenant-1/tool.due.read': swept === 0 ? 0 : 4,
        'tenant-1/tool.ledger.read': swept === 0 ? 0 : swept - 4,
        'tenant-1/tool.ledger.pending': 3,
        'tenant-1/session.history': 17 + other,
      },
    })
    const held = { ...axis, scales: [1, 2, 4, 8], gated: [UNSWEPT_READS] }
    const outcome = (openings: ReturnType<typeof taking>[]) =>
      judged(gatesOf(openings, held)).find(item => item.gate.name === NAME)?.outcome
    const sweptOnce = [taking(1, 0), taking(2, 22), taking(4, 0), taking(8, 0)]
    expect(outcome(sweptOnce)).toBe('pass')
    expect(
      judged(gatesOf(sweptOnce, { ...held, gated: [READS] })).find(
        item => item.gate.name === 'reads of taking an input',
      )?.outcome,
    ).toBe('fail')
    const polled = [taking(1, 0), taking(2, 0, 20), taking(4, 0), taking(8, 0, 30)]
    expect(outcome(polled)).toBe('pass')
    const grown = [1, 2, 4, 8].map(round => taking(round, 0, round * 12))
    expect(outcome(grown)).toBe('fail')
  })
})

describe('what opening an observation writes', () => {
  const watching = (commits: number) => ({
    round: 2,
    reads: 30,
    commits,
    commitBytes: commits * 100,
    requestBytes: 1,
    homeBytes: 0,
    byHandler: {},
    byParticipant: {},
  })
  const steps = [step(1, 1)]

  it('passes when no observation committed anything: the expectation is nothing, from the cost model', () => {
    const judgedWrites = writesOf({ watchings: [watching(0), watching(0)], steps })
    expect(judgedWrites.gates).toMatchObject([
      { state: 'pass', from: expect.stringContaining('writes nothing') },
    ])
    expect(judgedWrites.controls.map(control => [control.expected, control.state])).toEqual([
      ['fail', 'fail'],
      ['pass', 'pass'],
    ])
    expect(outcomeOf(judgedWrites)).toBe('pass')
  })

  it('fails when the observations commit: the middle one did', () => {
    const judgedWrites = writesOf({ watchings: [watching(0), watching(1), watching(1)], steps })
    expect(judgedWrites.gates[0]).toMatchObject({
      state: 'fail',
      detail: expect.stringContaining('measured 1, expected 0'),
    })
  })

  it('does not fail on what the product committed on its own clock while one observation was open', () => {
    const judgedWrites = writesOf({
      watchings: [watching(0), watching(0), watching(5), watching(0), watching(0)],
      steps,
    })
    expect(judgedWrites.gates[0]).toMatchObject({ state: 'pass' })
    expect(outcomeOf(judgedWrites)).toBe('pass')
  })

  it('is blocked when no observation was opened', () => {
    expect(outcomeOf(writesOf({ watchings: [], steps }))).toBe('blocked')
  })
})
