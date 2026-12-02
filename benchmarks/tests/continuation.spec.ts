import { judged, outcomeOf, workloadIdOf, assemblyIdOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import type { Done, Driver } from '../src/objects/object.ts'
import { OMNE } from '../src/objects/omne.ts'
import { ALIGNED, continuationOf, measuredOf, TURN } from '../src/suites/continuation.ts'

const done = (over: Partial<Done> = {}): Done => ({
  turns: 100,
  requests: 200,
  calls: 800,
  turnsMs: 5400,
  eachTurnMs: null,
  startMs: 640,
  processorMs: null,
  ...over,
})

const driverOf = (id: string, ran: Done = done()): Driver => ({
  id,
  title: `the ${id} object`,
  assembly: { object: id },
  paths: [],
  limits: [`${id} keeps its turns its own way`],
  run: () => Promise.resolve(ran),
})

const place = { root: '/checkout', dataDirectory: '/data' }

const valueOf = (name: string, of: Done = done()): number | undefined =>
  measuredOf(ALIGNED, of).readings.find(reading => reading.name === name)?.value

describe('the turns of the agent-continuation benchmark of dsh, asked of any object', () => {
  it('asks every object the same question, and tells the objects apart by their assembly', () => {
    const ours = continuationOf(OMNE)
    const theirs = continuationOf(driverOf('dsh'))
    expect([ours.id, theirs.id]).toEqual(['continuation', 'continuation-dsh'])
    for (const tier of ['short', 'full']) {
      expect(workloadIdOf(ours.plan(tier).workload)).toBe(workloadIdOf(theirs.plan(tier).workload))
      expect(assemblyIdOf(ours.plan(tier).assembly)).not.toBe(
        assemblyIdOf(theirs.plan(tier).assembly),
      )
    }
    expect(theirs.limits.at(-1)).toBe('dsh keeps its turns its own way')
    expect(() => theirs.plan('huge')).toThrow('continuation-dsh has no tier huge')
  })

  it('reports the turns as a whole and one at a time, and the start and processor only where the object told them', () => {
    expect(valueOf('wall time of the turns')).toBe(5400)
    expect(valueOf(TURN)).toBe(54)
    expect(valueOf('start of the object')).toBe(640)
    expect(valueOf('processor time of the object')).toBeUndefined()
    expect(valueOf('start of the object', done({ startMs: null }))).toBeUndefined()
    expect(valueOf('processor time of the object', done({ processorMs: 90_000 }))).toBe(90_000)
  })

  it('reports the first and the last tenth of the turns where the object timed each one', () => {
    const each = Array.from({ length: 100 }, (_, index) => 40 + index)
    const ended = done({ eachTurnMs: each })
    expect(valueOf(`${TURN}, turns 1 to 10`, ended)).toBe(44.5)
    expect(valueOf(`${TURN}, turns 91 to 100`, ended)).toBe(134.5)
    expect(valueOf(`${TURN}, turns 1 to 10`)).toBeUndefined()
    expect(valueOf(`${TURN}, turns 1 to 1`, done({ eachTurnMs: [7] }))).toBeUndefined()
  })

  it('passes an object that made every request and call of every turn', () => {
    const measured = measuredOf(ALIGNED, done())
    expect(measured.gates.map(gate => [gate.name, gate.state])).toEqual([
      ['requests of the turns', 'pass'],
      ['tool calls of the turns', 'pass'],
    ])
    expect(outcomeOf(measured)).toBe('pass')
    expect(measured.digests).toEqual(['turns 100', 'requests 200', 'tool calls 800'])
  })

  it('fails an object that left a turn or a call undone', () => {
    const short = measuredOf(ALIGNED, done({ turns: 99, requests: 198, calls: 792 }))
    expect(judged(short).map(item => item.outcome)).toEqual(['fail', 'fail'])
    const dropped = measuredOf(ALIGNED, done({ calls: 799 }))
    expect(judged(dropped).map(item => item.outcome)).toEqual(['pass', 'fail'])
  })

  it('is blocked when a must-fail sample comes out pass: requests and calls that are equal tell nothing apart', () => {
    const odd = measuredOf({ ...ALIGNED, callsPerTurn: 2 }, done({ requests: 200, calls: 200 }))
    expect(judged(odd).map(item => item.outcome)).toEqual(['blocked', 'blocked'])
  })

  it('samples the wall time of a turn and what work was done, so two objects can be timed in rounds', async () => {
    const sample = await continuationOf(driverOf('dsh')).sample('short', place)
    expect(sample).toEqual({
      measures: { [TURN]: 54 },
      digests: ['turns 100', 'requests 200', 'tool calls 800'],
    })
  })
})
