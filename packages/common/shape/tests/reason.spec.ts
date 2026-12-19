import { expect, it } from 'vitest'
import {
  describe as of,
  misfit,
  misfitText,
  returnMisfit,
  shapeProblem,
  withheldMisfit,
} from '../src/check.ts'
import type { Shape } from '../src/shape.ts'
import { sample } from '../src/testing.ts'
import { shapesFrom } from './shapes.ts'

const person: Shape = {
  kind: 'object',
  fields: {
    name: { shape: { kind: 'text' } },
    age: { shape: { kind: 'integer' }, optional: true },
    look: { shape: { kind: 'literal', values: ['plain', 'bold'] } },
  },
}

it('a refusal says what was given there and what that place takes', () => {
  expect(misfit(person, { name: 7, look: 'plain' })).toEqual({
    at: ['name'],
    given: 'the number 7',
    allows: 'text',
  })
  expect(misfit(person, { look: 'plain' })).toEqual({
    at: ['name'],
    given: 'nothing',
    allows: 'text',
  })
  expect(misfit(person, { name: 'ada', look: 'italic' })).toEqual({
    at: ['look'],
    given: 'the text "italic"',
    allows: 'one of "plain", "bold"',
  })
  expect(misfit(person, { name: 'ada', look: 'bold', extra: true })).toEqual({
    at: ['extra'],
    given: 'true',
    allows: 'no field of this name',
  })
  expect(misfit(person, 'not an object')).toEqual({
    at: [],
    given: 'the text "not an object"',
    allows: 'an object',
  })
  expect(misfit({ kind: 'text' }, null)).toEqual({
    at: [],
    given: 'null',
    allows: 'text',
  })
  expect(misfit({ kind: 'text' }, { a: 1 })).toEqual({
    at: [],
    given: 'an object',
    allows: 'text',
  })
  expect(misfit({ kind: 'boolean' }, 7)).toEqual({
    at: [],
    given: 'the number 7',
    allows: 'true or false',
  })
  expect(misfit({ kind: 'boolean' }, false)).toBeNull()
  expect(misfit({ kind: 'record', value: { kind: 'text' } }, 7)).toEqual({
    at: [],
    given: 'the number 7',
    allows: 'an object of any names',
  })
  expect(misfit({ kind: 'array', item: { kind: 'text' } }, 7)).toEqual({
    at: [],
    given: 'the number 7',
    allows: 'a list',
  })
  expect(misfit({ kind: 'array', item: { kind: 'text' } }, ['a', 'b', 'c'])).toBeNull()
  expect(misfit({ kind: 'function', takes: [], gives: { kind: 'null' } }, 7)).toEqual({
    at: [],
    given: 'the number 7',
    allows: 'a function',
  })
  expect(misfit({ kind: 'function', takes: [], gives: { kind: 'null' } }, () => null)).toBeNull()
  expect(misfit(person, { name: 'ada', age: undefined, look: 'bold' })).toBeNull()
})

it('a field that may be left out is not demanded, and a list says its place', () => {
  expect(misfit(person, { name: 'ada', look: 'bold' })).toBeNull()
  const list: Shape = { kind: 'array', item: { kind: 'integer' }, nonempty: true }
  expect(misfit(list, [])).toEqual({
    at: [],
    given: 'a list',
    allows: 'a list with something in it',
  })
  expect(misfit(list, [1, 'two'])).toEqual({
    at: [1],
    given: 'the text "two"',
    allows: 'a whole number',
  })
})

it('what a function answered is refused at a path that starts there', () => {
  const shape = {
    kind: 'function',
    takes: [{ name: 'input', shape: { kind: 'text' } }],
    gives: person,
  } as const
  expect(returnMisfit(shape, { name: 'ada', look: 'bold' })).toBeNull()
  expect(returnMisfit(shape, { name: 'ada', look: 'loud' })?.at).toEqual([
    'what it answered',
    'look',
  ])
})

it('a refusal reads as one line naming the place and both sides', () => {
  const found = misfit(person, { name: 7, look: 'plain' })
  expect(found).not.toBeNull()
  expect(misfitText(found as never)).toBe('name: the number 7; this place takes text')
  expect(misfitText({ at: [], given: 'a list', allows: 'an object' })).toBe(
    'the value: a list; this place takes an object',
  )
  expect(misfitText({ at: ['items', 2, 'name'], given: 'null', allows: 'text' })).toBe(
    'items/2/name: null; this place takes text',
  )
})

it('a description prints every field name and says what each takes', () => {
  const lines = of(person, { depth: 4 }).join('\n')
  for (const name of ['name', 'age', 'look']) expect(lines).toContain(name)
  expect(lines).toContain('"plain" | "bold"')
  expect(lines).toContain('age?:')
})

it('a description stops at its depth and says how to see further', () => {
  const deep: Shape = { kind: 'object', fields: { inner: { shape: person } } }
  const lines = of(deep, { depth: 1 }).join('\n')
  expect(lines).toContain('ask for inner')
  expect(lines).not.toContain('look')
})

it('a shape of the kinds is one, and each way of writing one wrong says where', () => {
  for (const shape of shapesFrom(7, 60)) expect(shapeProblem(shape)).toBeNull()
  expect(shapeProblem('not an object')).toBe('the shape is not an object')
  expect(shapeProblem({ kind: 'nothing' })).toBe('the shape has no kind it can be')
  expect(shapeProblem({ kind: 'pattern', says: 'x' })).toBe('the shape has no pattern')
  expect(shapeProblem({ kind: 'pattern', pattern: '[', says: 'x' })).toBe(
    'the shape has a pattern that is no pattern',
  )
  expect(shapeProblem({ kind: 'pattern', pattern: '\\a', says: 'x' })).toBe(
    'the shape has a pattern that is no pattern',
  )
  expect(shapeProblem({ kind: 'literal', values: [] })).toBe('the shape lists no values')
  expect(shapeProblem({ kind: 'object', fields: 'no' })).toBe('the shape has no fields')
  expect(shapeProblem({ kind: 'object', fields: { a: { shape: { kind: 'bad' } } } })).toBe(
    'the shape at a has no kind it can be',
  )
  expect(shapeProblem({ kind: 'array', item: { kind: 'bad' } })).toBe(
    'the shape at array has no kind it can be',
  )
  expect(shapeProblem({ kind: 'one-of', shapes: [] })).toBe('the shape is a choice of nothing')
  expect(shapeProblem({ kind: 'function', takes: 'no', gives: { kind: 'text' } })).toBe(
    'the shape says nothing about what it takes',
  )
  expect(shapeProblem({ kind: 'opaque' })).toBe('the shape has no name')
})

it('anything it calls a shape can be described and checked without throwing', () => {
  const odd: unknown[] = [null, 7, 'text', [], {}, { kind: 'text' }, { kind: 'object' }]
  for (const value of odd) {
    const problem = shapeProblem(value)
    if (problem !== null) continue
    const shape = value as Shape
    expect(() => of(shape, { depth: 3 })).not.toThrow()
    expect(() => misfit(shape, sample(shape, 1))).not.toThrow()
  }
})

it('a record can say what its names look like, and a list can say how many it takes', () => {
  const byName: Shape = {
    kind: 'record',
    key: { kind: 'pattern', pattern: '^[a-z]+$', says: 'lower case letters' },
    value: { kind: 'integer' },
  }
  expect(misfit(byName, { ada: 1 })).toBeNull()
  expect(misfit(byName, { Ada: 1 })).toEqual({
    at: ['Ada'],
    given: 'the text "Ada"',
    allows: 'text matching ^[a-z]+$',
  })
  expect(misfit(byName, { ada: 'one' })).toEqual({
    at: ['ada'],
    given: 'the text "one"',
    allows: 'a whole number',
  })
  const few: Shape = { kind: 'array', item: { kind: 'integer' }, max: 2 }
  expect(misfit(few, [1, 2])).toBeNull()
  expect(misfit(few, [1, 2, 3])).toEqual({ at: [], given: 'a list of 3', allows: 'at most 2' })
})

it('any JSON takes anything that is JSON, and nothing that is not', () => {
  const anything: Shape = { kind: 'json' }
  for (const value of [null, 0, '', [], { a: 1 }]) expect(misfit(anything, value)).toBeNull()
  expect(misfit(anything, () => undefined)).toEqual({
    at: [],
    given: 'a function',
    allows: 'any JSON value',
  })
  expect(misfit(anything, undefined)).toEqual({
    at: [],
    given: 'nothing',
    allows: 'any JSON value',
  })
})

it('a choice takes what any one of its sides takes, and nothing else', () => {
  const either: Shape = { kind: 'one-of', shapes: [{ kind: 'integer' }, { kind: 'null' }] }
  expect(misfit(either, 7)).toBeNull()
  expect(misfit(either, null)).toBeNull()
  expect(misfit(either, 'seven')).toEqual({
    at: [],
    given: 'the text "seven"',
    allows: 'a whole number or null',
  })
})

it('a whole number is not any number, and a number is a real one', () => {
  expect(misfit({ kind: 'integer' }, 1.5)?.allows).toBe('a whole number')
  expect(misfit({ kind: 'number' }, 1.5)).toBeNull()
  expect(misfit({ kind: 'number' }, Number.NaN)?.allows).toBe('a number')
  expect(misfit({ kind: 'number' }, Number.POSITIVE_INFINITY)?.allows).toBe('a number')
})

it('a shape written wrong deep inside says the whole way down to it', () => {
  expect(
    shapeProblem({
      kind: 'object',
      fields: { a: { shape: { kind: 'object', fields: { b: { shape: { kind: 'bad' } } } } } },
    }),
  ).toBe('the shape at a/b has no kind it can be')
  expect(shapeProblem({ kind: 'record', value: { kind: 'bad' } })).toBe(
    'the shape at record has no kind it can be',
  )
  expect(shapeProblem({ kind: 'one-of', shapes: [{ kind: 'text' }, { kind: 'bad' }] })).toBe(
    'the shape at 1 has no kind it can be',
  )
  expect(
    shapeProblem({
      kind: 'function',
      takes: [{ name: 'a', shape: { kind: 'bad' } }],
      gives: { kind: 'text' },
    }),
  ).toBe('the shape at takes/0 has no kind it can be')
  expect(
    shapeProblem({
      kind: 'function',
      takes: [{ shape: { kind: 'text' } }],
      gives: { kind: 'text' },
    }),
  ).toBe('the shape/takes/0 has no name')
  expect(shapeProblem({ kind: 'function', takes: [], gives: { kind: 'bad' } })).toBe(
    'the shape at gives has no kind it can be',
  )
  expect(shapeProblem({ kind: 'object', fields: { a: 'not a field' } })).toBe(
    'the shape/a is not a field',
  )
})

it('a pattern reads the whole of unicode, not only the letters of one keyboard', () => {
  const letters: Shape = { kind: 'pattern', pattern: '^\\p{L}+$', says: 'letters' }
  expect(shapeProblem(letters)).toBeNull()
  expect(misfit(letters, '书写')).toBeNull()
  expect(misfit(letters, 'ada')).toBeNull()
  expect(misfit(letters, 'ada1')?.allows).toBe('text matching ^\\p{L}+$')
})

it('a pattern is for text, and a number is not text that happens to match', () => {
  const digits: Shape = { kind: 'pattern', pattern: '^\\d+$', says: 'digits' }
  expect(misfit(digits, '7')).toBeNull()
  expect(misfit(digits, 7)).toEqual({
    at: [],
    given: 'the number 7',
    allows: 'text matching ^\\d+$',
  })
})

it('a place the host fills takes what the host put there, but not nothing', () => {
  const handle: Shape = { kind: 'opaque', name: 'a handle', says: 'something the host made' }
  expect(misfit(handle, { held: 1 })).toBeNull()
  expect(misfit(handle, undefined)).toEqual({
    at: [],
    given: 'nothing',
    allows: 'a handle',
  })
})

it('a shape written wrong in a later field is found, not skipped for an earlier one', () => {
  expect(
    shapeProblem({
      kind: 'object',
      fields: { first: { shape: { kind: 'text' } }, second: { shape: { kind: 'bad' } } },
    }),
  ).toBe('the shape at second has no kind it can be')
  expect(
    shapeProblem({ kind: 'one-of', shapes: [{ kind: 'text' }, { kind: 'text' }, { kind: 'bad' }] }),
  ).toBe('the shape at 2 has no kind it can be')
  expect(
    shapeProblem({
      kind: 'function',
      takes: [
        { name: 'a', shape: { kind: 'text' } },
        { name: 'b', shape: { kind: 'bad' } },
      ],
      gives: { kind: 'text' },
    }),
  ).toBe('the shape at takes/1 has no kind it can be')
})

it('a refusal of a call that carries a credential keeps the place but not the value', () => {
  const found = misfit(person, { name: 'tok-live-7', look: 'loud' })
  expect(found).not.toBeNull()
  const kept = withheldMisfit(found as never)
  expect(kept.at).toEqual(['look'])
  expect(kept.allows).toBe('one of "plain", "bold"')
  expect(kept.given).toBe('withheld: this call carries a credential')
  expect(JSON.stringify(kept)).not.toContain('tok-live-7')
})
