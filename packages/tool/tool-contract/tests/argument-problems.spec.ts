import { describe, expect, it } from 'vitest'
import { argumentProblems, type ArgumentIssue } from '../src/argument-problems.ts'
import { callFailureText } from '../src/call-failure.ts'

const told = (issues: readonly ArgumentIssue[], value: unknown) =>
  callFailureText('Schedules create', {
    kind: 'invalid',
    problems: argumentProblems(issues, value),
  })

// The issues are as zod 4 reports them.
describe('the faults of the arguments of a call', () => {
  it('are told all at once, each with its place, what stood there and what it takes', () => {
    const value = { name: 7, limit: 0, mode: 'add', since: 1, tags: ['a', 'b', 'c'] }
    const issues: ArgumentIssue[] = [
      { code: 'invalid_type', expected: 'string', path: ['name'], message: 'x' },
      { code: 'too_small', origin: 'number', minimum: 1, path: ['limit'], message: 'x' },
      { code: 'invalid_value', values: ['create', 'append'], path: ['mode'], message: 'x' },
      { code: 'invalid_type', expected: 'object', path: ['rule', 'every'], message: 'x' },
      { code: 'too_big', origin: 'array', maximum: 2, path: ['tags'], message: 'x' },
      { code: 'unrecognized_keys', keys: ['since'], path: [], message: 'x' },
    ]
    expect(told(issues, value)).toBe(
      'Schedules create did not run: 6 things to correct. ' +
        'name: it takes text in quotes; you gave 7. ' +
        'limit: it takes at least 1; you gave 0. ' +
        'mode: it takes one of "create", "append"; you gave "add". ' +
        'rule.every: it is missing; it takes an object. ' +
        'tags: it takes at most 2 items; you gave a list of 3. ' +
        'since: there is no such field here; leave it out.',
    )
  })

  it('go into the shape the value comes nearest to, instead of saying that none fits', () => {
    const value = { images: [{ storage: 'local', key: 'k', bytes: 12 }] }
    const issue: ArgumentIssue = {
      code: 'invalid_union',
      path: ['images'],
      message: 'Invalid input',
      errors: [
        [{ code: 'invalid_type', expected: 'string', path: [], message: 'x' }],
        [{ code: 'invalid_type', expected: 'string', path: [0, 'bytes'], message: 'x' }],
      ],
    }
    expect(told([issue], value)).toBe(
      'Schedules create did not run: one thing to correct. images[0].bytes: it takes text in quotes; you gave 12.',
    )
  })

  it('are bounded: many are counted, a long value is cut, and none is ever empty', () => {
    const many = Array.from({ length: 40 }, (_, at) => ({
      code: 'invalid_type',
      expected: 'string',
      path: ['rows', at],
      message: 'x',
    }))
    const text = told(many, { rows: Array.from({ length: 40 }, () => 1) })
    expect(text).toContain('and more: 32 other faults.')
    expect(text.length).toBeLessThan(700)
    expect(
      told([{ code: 'custom', path: ['text'], message: 'no words' }], { text: 'x'.repeat(9000) })
        .length,
    ).toBeLessThan(220)
    expect(told([], 3)).toContain('the arguments: they do not fit the command; you gave 3.')
  })
})
