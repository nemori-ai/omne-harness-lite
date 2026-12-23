import { describe, expect, it } from 'vitest'
import { measuredOf, perCall, stepMsOf, type Rung } from '../src/suites/fan-out.ts'

const rung = (calls: number): Rung => ({
  calls,
  wallMs: 260 + 85 * calls,
  commits: 9 + calls,
  operations: 37 + 39 * calls,
})
const RUNGS = [1, 2, 4, 8].map(rung)

describe('a step that calls several tools', () => {
  it('is timed between the requests of its round, without the step that took the input', () => {
    expect(stepMsOf([0, 1000, 1300, 1600, 1900])).toBe(300)
  })

  it('is not timed from a round that left nothing to time', () => {
    expect(() => stepMsOf([0, 1000])).toThrow('too few requests')
    expect(() => stepMsOf([])).toThrow('too few requests')
  })

  it('gives what one more call costs, apart from what a step costs without any', () => {
    expect(perCall(RUNGS, one => one.wallMs)).toBeCloseTo(85)
    expect(perCall(RUNGS, one => one.operations)).toBeCloseTo(39)
  })

  it('reports each rung and the cost of one more call, and gates nothing', () => {
    const { readings, gates } = measuredOf(RUNGS)
    const named = (name: string) => readings.find(one => one.name === name)?.value
    expect(named('wall time of a step of 8 calls')).toBe(940)
    expect(named('commits of one more call')).toBeCloseTo(1)
    expect(readings).toHaveLength(15)
    expect(gates).toEqual([])
  })
})
