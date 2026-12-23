import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import {
  measuredOf,
  roundsInOneTenant,
  SWARM,
  watchSession,
  type Level,
  type ObservedEnd,
  type ObservedFrame,
  type SessionStream,
  type SwarmRun,
} from '../src/suites/swarm.ts'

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
  writers: null,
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
      writers: { opened: 8, yielded: 4, idled: 1, marked: 0 },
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

  it('reports how often a step had a write Worker started, made one give its slot away or marked one leaving, only where the storage was read', () => {
    expect(valueOf('write Workers started a step, 4 sessions, one tenant')).toBe(0.5)
    expect(valueOf('write Workers that gave their slot away a step, 4 sessions, one tenant')).toBe(
      0.25,
    )
    expect(valueOf('write Workers marked leaving a step, 4 sessions, one tenant')).toBe(0)
    expect(valueOf('write Workers started a step, 1 sessions, one tenant')).toBeUndefined()
    expect(
      valueOf('write Workers that gave their slot away a step, 4 sessions, spread over 4 tenants'),
    ).toBeUndefined()
  })

  it('gates the calls refused at every level of more than one session, and passes when none was', () => {
    const measured = measuredOf(run())
    expect(measured.gates.map(gate => [gate.name, gate.state])).toEqual([
      ['calls of the sessions refused, 4 sessions, one tenant', 'pass'],
      ['calls of the sessions refused, 4 sessions, spread over 4 tenants', 'pass'],
    ])
    expect(outcomeOf(measured)).toBe('pass')
    expect(measured.digests).toEqual(['a', 'b'])
  })

  it('fails the level where a call of a session was refused, and only there', () => {
    const [alone, one, spread] = run().levels
    const measured = measuredOf(run({ levels: [alone!, { ...one!, refused: 3 }, spread!] }))
    expect(judged(measured).map(item => item.outcome)).toEqual(['fail', 'pass'])
  })

  it('is blocked when one session alone was refused: the run does not say what the swarm did', () => {
    const [alone, one, spread] = run().levels
    const measured = measuredOf(run({ levels: [{ ...alone!, refused: 1 }, one!, spread!] }))
    expect(outcomeOf(measured)).toBe('blocked')
  })

  it('is blocked when the sessions made no call: its must-fail sample came out pass', () => {
    const [alone, one, spread] = run().levels
    const measured = measuredOf(run({ levels: [alone!, { ...one!, calls: 0 }, spread!] }))
    expect(judged(measured).map(item => item.outcome)).toEqual(['blocked', 'pass'])
  })

  it('plans the levels, the rounds and both arrangements of each tier', () => {
    expect(SWARM.plan('short').workload).toMatchObject({
      levels: [1, 4, 8],
      rounds: 3,
      arrangements: ['one tenant', 'spread'],
    })
    expect(SWARM.plan('full').workload).toMatchObject({
      levels: [1, 4, 8, 16, 32, 64],
      rounds: 5,
      arrangements: ['one tenant', 'spread'],
    })
    expect(() => SWARM.plan('huge')).toThrow('swarm has no tier huge')
  })

  it('reports running worker slots when recorded on a level', () => {
    expect(
      valueOf(
        'running worker slots, 4 sessions, one tenant',
        run({ levels: [level(), level({ sessions: 4, runningSlots: 3 })] }),
      ),
    ).toBe(3)
    expect(valueOf('running worker slots, 1 sessions, one tenant')).toBeUndefined()
  })
})

function scriptedStream(
  steps: readonly (ObservedFrame | Readonly<{ end: ObservedEnd }>)[],
): SessionStream {
  let index = 0
  return (async function* (): SessionStream {
    while (index < steps.length) {
      const next = steps[index++]!
      if ('end' in next) return next.end
      yield next
      await new Promise(resolve => setTimeout(resolve, 2))
    }
    return { kind: 'ended', reason: 'done' }
  })()
}

describe('waiting for a round through observe-session', () => {
  it('finishes with zero fate reads when the observation reports run start then run end', async () => {
    const push: ((frame: ObservedFrame) => void)[] = []
    const stream = (async function* (): SessionStream {
      yield { kind: 'state', run: null, revision: '1' }
      for (let count = 0; count < 2; count += 1) {
        const frame = await new Promise<ObservedFrame>(resolve => push.push(resolve))
        yield frame
      }
      return { kind: 'ended', reason: 'done' }
    })()
    const tally = { calls: 0, refused: 0 }
    const watcher = watchSession(() => stream, tally)
    await watcher.ready
    const turn = watcher.begin()
    let fateChecks = 0
    const waiting = turn.ended(async () => {
      fateChecks += 1
      return true
    }, performance.now() + 5000)
    while (push.length === 0) await new Promise(resolve => setTimeout(resolve, 2))
    push.shift()!({ kind: 'state', run: 'run-1', revision: '2' })
    while (push.length === 0) await new Promise(resolve => setTimeout(resolve, 2))
    push.shift()!({ kind: 'state', run: null, revision: '3' })
    await waiting
    await watcher.close()
    expect(fateChecks).toBe(0)
    expect(tally).toEqual({ calls: 1, refused: 0 })
  })

  it('checks fate once when a fast run coalesces into a revision bump with run null', async () => {
    const push: ((frame: ObservedFrame) => void)[] = []
    const tally = { calls: 0, refused: 0 }
    const watcher = watchSession(
      signal =>
        (async function* (): SessionStream {
          yield { kind: 'state', run: null, revision: '1' }
          const frame = await new Promise<ObservedFrame>(resolve => push.push(resolve))
          yield frame
          await new Promise<void>(resolve => {
            if (signal.aborted) resolve()
            else signal.addEventListener('abort', () => resolve(), { once: true })
          })
          return { kind: 'ended', reason: 'done' }
        })(),
      tally,
    )
    await watcher.ready
    const turn = watcher.begin()
    let fateChecks = 0
    const waiting = turn.ended(async () => {
      fateChecks += 1
      return true
    }, performance.now() + 5000)
    while (push.length === 0) await new Promise(resolve => setTimeout(resolve, 2))
    push.shift()!({ kind: 'state', run: null, revision: '5' })
    await waiting
    await watcher.close()
    expect(fateChecks).toBe(1)
  })

  it('reopens after a refused stream, tallies the refusal, and finishes via fate check', async () => {
    let opens = 0
    const tally = { calls: 0, refused: 0 }
    const watcher = watchSession(() => {
      opens += 1
      return opens === 1
        ? scriptedStream([
            { kind: 'state', run: null, revision: '1' },
            { end: { kind: 'refused', outcome: 'basis-unavailable' } },
          ])
        : scriptedStream([{ kind: 'state', run: null, revision: '1' }])
    }, tally)
    await watcher.ready
    const turn = watcher.begin()
    let fateChecks = 0
    await turn.ended(async () => {
      fateChecks += 1
      return fateChecks >= 1
    }, performance.now() + 5000)
    await watcher.close()
    expect(opens).toBeGreaterThanOrEqual(2)
    expect(tally.refused).toBeGreaterThanOrEqual(1)
    expect(fateChecks).toBeGreaterThanOrEqual(1)
  })
})

const spread = (sessions: number, over: Partial<Level> = {}): Level =>
  level({
    sessions,
    arrangement: 'spread',
    tenants: 4,
    wallMs: 10_000,
    roundMs: Array(10).fill(2000),
    sessionMs: Array(sessions).fill(20_000),
    writers: { opened: 1, yielded: 1, idled: 0, marked: 1 },
    ...over,
  })

const wide = (over: Partial<Level> = {}, sixteen: Partial<Level> = {}): SwarmRun =>
  run({ levels: [level(), spread(16, sixteen), spread(32, over)] })

const gateOf = (name: string, of: SwarmRun) => measuredOf(of).gates.find(gate => gate.name === name)

describe('the swarm gates past the design point', () => {
  const ratio =
    'steps a second, 32 sessions, spread over 4 tenants, over 16 sessions, spread over 4 tenants'
  const takeBack =
    'write Workers that gave their slot away a step, 32 sessions, spread over 4 tenants, within 0.5'

  it('passes when 32 sessions keep at least 0.8 of the steps a second of 16 and take back under half a seat a step', () => {
    const measured = measuredOf(
      wide({ wallMs: 12_000, writers: { opened: 2, yielded: 2, idled: 0, marked: 2 } }),
    )
    expect(measured.gates.find(gate => gate.name === ratio)?.state).toBe('pass')
    expect(measured.gates.find(gate => gate.name === takeBack)?.state).toBe('pass')
    expect(outcomeOf(measured)).toBe('pass')
    expect(
      measured.controls
        .filter(control => control.gate === ratio || control.gate === takeBack)
        .map(control => [
          control.gate === ratio ? 'ratio' : 'take-back',
          control.expected,
          control.state,
        ]),
    ).toEqual([
      ['ratio', 'fail', 'fail'],
      ['ratio', 'pass', 'pass'],
      ['take-back', 'fail', 'fail'],
      ['take-back', 'pass', 'pass'],
    ])
  })

  it('fails when 32 sessions fall below 0.8 of 16, and when seats are taken back more than half a time a step', () => {
    const measured = measuredOf(
      wide({ wallMs: 20_000, writers: { opened: 2, yielded: 20, idled: 0, marked: 2 } }),
    )
    expect(measured.gates.find(gate => gate.name === ratio)?.state).toBe('fail')
    expect(measured.gates.find(gate => gate.name === takeBack)?.state).toBe('fail')
  })

  it('gates neither when the run has no 32-session level, and blocks the take-back gate without storage readings', () => {
    expect(measuredOf(run()).gates.map(gate => gate.name)).toEqual([
      'calls of the sessions refused, 4 sessions, one tenant',
      'calls of the sessions refused, 4 sessions, spread over 4 tenants',
    ])
    const unread = measuredOf(wide({ writers: null }))
    expect(gateOf(takeBack, wide({ writers: null }))?.state).toBe('blocked')
    expect(unread.gates.find(gate => gate.name === ratio)?.state).toBe('pass')
  })
})

describe('what a comparison of two commits times beside the widest level', () => {
  it('is the round among the most sessions of one tenant and of one alone, never of a spread level', () => {
    const levels = [
      level({ roundMs: [900, 1000, 1100] }),
      level({ sessions: 4, roundMs: [1500] }),
      level({ sessions: 8, roundMs: [1800, 1700, 1900] }),
      level({ sessions: 8, arrangement: 'spread', tenants: 4, roundMs: [5000] }),
    ]
    expect(roundsInOneTenant(levels)).toEqual({
      'round ms of a session at the most sessions of one tenant': 1800,
      'round ms of a session alone': 1000,
    })
  })

  it('leaves out what the levels do not hold', () => {
    expect(roundsInOneTenant([])).toEqual({})
    expect(roundsInOneTenant([level({ sessions: 4, roundMs: [1500] })])).toEqual({
      'round ms of a session at the most sessions of one tenant': 1500,
    })
  })
})
