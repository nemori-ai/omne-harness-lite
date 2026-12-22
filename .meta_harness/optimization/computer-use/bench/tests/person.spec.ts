import { describe, expect, it } from 'vitest'
import { undisturbed, type Input } from '../src/person.ts'
import { interplay } from '../src/together.ts'

const typed = (text: string, delay = 0): Input[] =>
  [...text].map((what, at) => ({ at: at * 100 + delay, what }))
const awake = { seconds: 10, awake: 10, contacts: [] }

describe('undisturbed', () => {
  it('holds when every key arrived in order and the witness was awake', () => {
    expect(undisturbed(typed('hello'), typed('hello', 12), awake)).toEqual({
      lost: 0,
      extra: 0,
      slowest: 12,
      verdict: 'undisturbed',
    })
  })

  it.each([
    ['a lost key', 'helo', { lost: 1, extra: 0 }],
    ['a key of the agent', 'hexllo', { lost: 0, extra: 1 }],
    ['two keys swapped', 'hlelo', { lost: 1, extra: 1 }],
  ])('sees %s', (_, got, counts) => {
    const seen = undisturbed(typed('hello'), typed(got), awake)
    expect(seen).toMatchObject({ ...counts, verdict: 'disturbed' })
  })

  it('believes the witness when no key was lost', () => {
    const { verdict } = undisturbed(typed('hi'), typed('hi'), { ...awake, contacts: ['raised'] })
    expect(verdict).toBe('disturbed')
  })

  it('does not pass what nobody watched or nobody did', () => {
    expect(undisturbed(typed('hi'), typed('hi'), { ...awake, awake: 9.5 }).verdict).toBe('unknown')
    expect(undisturbed([], [], awake)).toMatchObject({ verdict: 'unknown', slowest: undefined })
  })
})

describe('several agents at once', () => {
  it('counts what was lost to company, without netting luck away', () => {
    const parts = [
      { agent: 'a', alone: true, together: false, waited: 3 },
      { agent: 'b', alone: false, together: true, waited: 9 },
      { agent: 'c', alone: true, together: true, waited: 0 },
    ]
    const arrivals = [
      { window: 'a', sender: 'a' },
      { window: 'b', sender: 'a' },
    ]
    expect(interplay(parts, arrivals)).toEqual({
      lost: 1,
      gained: 1,
      misdelivered: 1,
      longestWait: 9,
    })
    expect(() => interplay([], [])).toThrow('no parts')
  })
})
