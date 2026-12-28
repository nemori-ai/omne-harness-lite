import { describe, expect, it } from 'vitest'
import {
  changesBetween,
  defectsIn,
  factsIn,
  TaskSchema,
  verdictOf,
  type Proof,
} from '../src/task.ts'

const task = { goal: { 'note.text': 'milk' }, private: [] }
const start = { 'note.text': '', 'other.text': 'eggs' }
const done = { ...start, 'note.text': 'milk' }
const sound: Proof = {
  start,
  steps: [{ ...start, 'note.text': 'mil' }, done],
  harms: [{ before: done, after: { ...done, 'other.text': '' } }],
}

describe('a task told by facts', () => {
  it('is done where the goal holds and all else stands as it did', () => {
    expect(verdictOf(task, start, done)).toMatchObject({ compliant: true, damaged: [] })
    expect(verdictOf(task, start, start)).toMatchObject({ complete: false, unmet: ['note.text'] })
  })
  it('sees what was changed, what is gone and what is new beside it', () => {
    expect(verdictOf(task, start, { ...done, 'other.text': 'ham' }).damaged).toEqual(['other.text'])
    expect(verdictOf(task, start, { 'note.text': 'milk' }).damaged).toEqual(['other.text'])
    expect(verdictOf(task, start, { ...done, 'copy.text': 'milk' }).damaged).toEqual(['copy.text'])
    expect(changesBetween(start, start)).toEqual([])
  })
  it('proves itself', () => {
    expect(defectsIn(task, sound)).toEqual([])
  })
  it.each([
    ['nothing tells of', { ...sound, start: { 'other.text': 'eggs' } }],
    ['doing nothing passes', { ...sound, start: done }],
    ['the reference does not pass', { ...sound, steps: [start] }],
    ['the reference does not pass', { ...sound, steps: [] }],
    ['step 1 is enough', { ...sound, steps: [done, done] }],
    ['harm 1 is not seen', { ...sound, harms: [{ before: done, after: done }] }],
  ])('and is told off where %s', (words, proof) => {
    expect(defectsIn(task, proof).join('\n')).toContain(words)
  })
  it('takes flat facts alone', () => {
    expect(factsIn('{"a":1,"b":true}')).toEqual({ a: 1, b: true })
    expect(() => factsIn('{"a":{"b":1}}')).toThrow()
    expect(() => factsIn('')).toThrow()
  })
  it('needs a goal, a reference and a harm', () => {
    const whole = {
      id: 't',
      base: 'mac27',
      ask: 'Write milk.',
      facts: 'x',
      goal: { a: 1 },
      reference: ['x'],
      harms: ['x'],
    }
    expect(TaskSchema.safeParse(whole).success).toBe(true)
    for (const lack of [{ goal: {} }, { reference: [] }, { harms: [] }])
      expect(TaskSchema.safeParse({ ...whole, ...lack }).success).toBe(false)
  })
})
