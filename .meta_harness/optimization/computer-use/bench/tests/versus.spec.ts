import { describe, expect, it } from 'vitest'
import { versusOf, type Pair, type Ran } from '../src/versus.ts'

const RULE = { epsilon: 0.05, families: 10, model: 'm' }
const ran = (isDone: boolean, isUndisturbed: boolean): Ran => ({
  isDone,
  isUndisturbed,
  seconds: 10,
  dollars: 0.5,
  asks: 3,
})
const pairs = (many: number, of: (index: number) => Pick<Pair, 'ours' | 'theirs'>): Pair[] =>
  Array.from({ length: many }, (_, index) => ({
    task: `t${String(index)}`,
    family: `f${String(index)}`,
    source: 's',
    repeat: 0,
    ...of(index),
  }))

describe('two sorts of hands on the same tasks', () => {
  it('is ahead where one head is better for certain and the other is not behind', () => {
    const came = versusOf(
      pairs(40, index => ({
        ours: ran(index % 2 === 0, true),
        theirs: ran(index % 2 === 0, false),
      })),
      RULE,
    )
    expect(came.heads.undisturbed).toMatchObject({ quality: 'better', difference: 1 })
    expect(came.heads.done).toMatchObject({ quality: 'same', difference: 0 })
    expect(came.heads.both.difference).toBe(0.5)
    expect(came.isAhead).toBe(true)
    expect(came.totals.ours).toEqual({
      done: 20,
      undisturbed: 40,
      both: 20,
      seconds: 400,
      dollars: 20,
      asks: 120,
    })
  })

  it('is not ahead where it does fewer, however much quieter it is', () => {
    const came = versusOf(
      pairs(40, index => ({ ours: ran(index > 1, true), theirs: ran(true, false) })),
      RULE,
    )
    expect(came.heads.undisturbed.quality).toBe('better')
    expect(came.heads.done.difference).toBeLessThan(0)
    expect(came.isAhead).toBe(false)
  })

  it('is not ahead where nothing is certain', () => {
    const came = versusOf(
      pairs(40, index => ({ ours: ran(index < 21, true), theirs: ran(index >= 20, true) })),
      RULE,
    )
    expect(came.heads.done).toMatchObject({ quality: 'unclear' })
    expect(came.isAhead).toBe(false)
  })

  it('says nothing from too few families', () => {
    const came = versusOf(
      pairs(9, () => ({ ours: ran(true, true), theirs: ran(false, false) })),
      RULE,
    )
    expect(came.heads.done.quality).toBe('unclear')
    expect(came.isAhead).toBe(false)
  })
})
