import { describe, expect, it } from 'vitest'
import { measuredOf, type Pair } from '../src/suites/sandbox.ts'

const pairs = (count: number, more: (index: number) => number): Pair[] =>
  Array.from({ length: count }, (_, index) => ({ plain: 10, confined: 10 + more(index) }))
const states = (run: Parameters<typeof measuredOf>[0]) =>
  measuredOf(run).gates.map(({ state }) => state)

describe('what the sandbox costs beside the same on the host', () => {
  it('holds while all but one in twenty stay within the allowance', () => {
    const seldom = (index: number) => (index % 25 === 0 ? 500 : 1)
    const run = { starts: pairs(100, seldom), connections: pairs(100, seldom), asked: 3 }
    expect(states(run)).toEqual(['pass', 'pass', 'pass'])
  })

  it('fails when a start or a connection takes longer, or a destination is asked about again', () => {
    const often = (more: number) => (index: number) => (index % 10 === 0 ? more : 1)
    const fine = { starts: pairs(100, () => 1), connections: pairs(100, () => 1), asked: 3 }
    expect(states({ ...fine, starts: pairs(100, often(21)) })).toEqual(['fail', 'pass', 'pass'])
    expect(states({ ...fine, connections: pairs(100, often(3)) })).toEqual(['pass', 'fail', 'pass'])
    expect(states({ ...fine, asked: 4 })).toEqual(['pass', 'pass', 'fail'])
  })

  it('shows that its gates can fail and can hold', () => {
    const run = { starts: pairs(40, () => 1), connections: pairs(40, () => 1), asked: 3 }
    for (const { expected, state } of measuredOf(run).controls) expect(state).toBe(expected)
  })
})
