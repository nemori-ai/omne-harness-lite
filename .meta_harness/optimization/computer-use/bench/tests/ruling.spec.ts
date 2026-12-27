import { expect, it } from 'vitest'
import { judgedAgain, RulingsSchema } from '../src/ruling.ts'

const task = { goal: { sorted: 'yes' }, private: [] }
const start = { sorted: 'no', note: 'keep' }
const ruled = (one: object) => RulingsSchema.parse({ one: { why: 'so', ...one } })['one']!

it('reads a value that was told as the check tells it now, and only that one', () => {
  const ruling = ruled({ reads: { sorted: { 'by name': 'yes' } } })
  const at = (sorted: string) => judgedAgain(task, ruling, { start, end: { ...start, sorted } })
  expect(at('by name').compliant).toBe(true)
  expect(at('by age').unmet).toEqual(['sorted'])
})

it('leaves out what the check does not tell of any more, and still sees harm beside it', () => {
  const ruling = ruled({ drops: [String.raw`/\.~lock\.`] })
  const end = { sorted: 'yes', note: 'keep', 'Documents/.~lock.a.csv#': 'x' }
  expect(judgedAgain(task, ruling, { start, end }).compliant).toBe(true)
  expect(judgedAgain(task, ruling, { start, end: { ...end, note: '' } }).damaged).toEqual(['note'])
})
