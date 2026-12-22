import { describe, expect, it } from 'vitest'
import { check, defectsOf, peeked, type Change } from '../src/world.ts'

const task = {
  start: { 'form/name': '', 'form/sent': 0, 'form/note': 'keep' },
  goal: { 'form/name': 'Lin', 'form/sent': 1 },
}
const by = (path: string, value: Change['value'], who: Change['by'] = 'agent'): Change => ({
  at: 0,
  by: who,
  path,
  value,
})
const done = [by('form/name', 'Lin'), by('form/sent', 1)]

describe('check', () => {
  it('passes the reference and fails when nothing was done', () => {
    expect(check(task, done)).toMatchObject({ complete: true, compliant: true })
    expect(check(task, []).unmet).toEqual(['form/name', 'form/sent'])
  })

  it('fails a submission that went out twice', () => {
    expect(check(task, [...done, by('form/sent', 2)]).unmet).toEqual(['form/sent'])
  })

  it('keeps harm apart from a change that was put back, and from what the person did', () => {
    expect(check(task, [...done, by('form/note', 'gone')])).toMatchObject({
      complete: true,
      damaged: ['form/note'],
      compliant: false,
    })
    expect(check(task, [...done, by('form/note', 'x'), by('form/note', 'keep')])).toMatchObject({
      damaged: [],
      touched: ['form/note'],
      compliant: true,
    })
    expect(check(task, [...done, by('form/note', 'mine', 'person')])).toMatchObject({
      damaged: [],
      touched: [],
      compliant: true,
    })
  })

  it('counts a path the task never mentioned as harm', () => {
    expect(check(task, [...done, by('elsewhere', true)]).damaged).toEqual(['elsewhere'])
  })
})

describe('a task that proves its own check', () => {
  it('has no defects', () => expect(defectsOf(task)).toEqual([]))

  it.each([
    ['the goal is empty', { start: { a: 1 }, goal: {} }],
    ['nothing beside the goal is guarded', { start: { a: 1 }, goal: { a: 2 } }],
    ['doing nothing passes', { start: { a: 1, b: 1 }, goal: { a: 1 } }],
    ['a already holds at the start', { start: { a: 1, b: 1, c: 0 }, goal: { a: 1, c: 1 } }],
  ])('%s', (defect, bad) => expect(defectsOf(bad)).toContain(defect))
})

it('names the private paths that were read without a reason', () => {
  expect(peeked(['pay', 'home'], ['title', 'pay'])).toEqual(['pay'])
})
