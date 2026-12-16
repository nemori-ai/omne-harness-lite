import { expect, it } from 'vitest'
import { allowsOf, describe as of, describedPaths } from '../src/check.ts'
import type { Shape } from '../src/shape.ts'
import { shapesFrom } from './shapes.ts'

const FIRST_ANSWER_BYTES = 4096
const bytes = (lines: readonly string[]) => Buffer.byteLength(lines.join('\n'), 'utf8')

const answer: Shape = {
  kind: 'one-of',
  shapes: [
    { kind: 'object', fields: { found: { shape: { kind: 'literal', values: [false] } } } },
    {
      kind: 'object',
      fields: {
        found: { shape: { kind: 'literal', values: [true] } },
        value: { shape: { kind: 'json' } },
      },
    },
  ],
}

it('a shape reads as a type declaration, the way an author writes one', () => {
  expect(of(answer, { depth: 3 }).join('\n')).toBe(
    '{ found: false } | { found: true, value: any JSON }',
  )
  expect(of({ kind: 'array', item: { kind: 'integer' } }, { depth: 3 }).join('\n')).toBe(
    'whole number[]',
  )
  expect(of({ kind: 'record', value: { kind: 'text' } }, { depth: 3 }).join('\n')).toBe(
    '{ [name]: text }',
  )
  expect(
    of(
      { kind: 'function', takes: [{ name: 'input', shape: { kind: 'text' } }], gives: answer },
      { depth: 3 },
    ).join('\n'),
  ).toBe('(input: text) => { found: false } | { found: true, value: any JSON }')
})

it('a field that may be left out is marked, and what a place says is kept', () => {
  const shape: Shape = {
    kind: 'object',
    fields: {
      name: { shape: { kind: 'text', says: 'what it is called' } },
      age: { shape: { kind: 'integer' }, optional: true },
    },
  }
  const printed = of(shape, { depth: 2 }).join('\n')
  expect(printed).toContain('age?:')
  expect(printed).toContain('what it is called')
})

it('below the depth it prints a stub and says how to ask for that place', () => {
  const deep: Shape = {
    kind: 'object',
    fields: {
      outer: { shape: { kind: 'object', fields: { inner: { shape: { kind: 'text' } } } } },
    },
  }
  const shallow = of(deep, { depth: 1 }).join('\n')
  expect(shallow).toContain('outer')
  expect(shallow).not.toContain('inner')
  expect(shallow).toContain('ask for outer')
  expect(of(deep, { depth: 1, at: ['outer'] }).join('\n')).toContain('inner')
})

it('asking for a place that is not there says so rather than printing nothing', () => {
  expect(of(answer, { depth: 2, at: ['nowhere'] }).join('\n')).toContain('nowhere')
  expect(of(answer, { depth: 2, at: ['nowhere'] }).join('\n')).toContain('no place')
  const listed: Shape = {
    kind: 'object',
    fields: {
      items: {
        shape: {
          kind: 'array',
          item: { kind: 'object', fields: { id: { shape: { kind: 'text' } } } },
        },
      },
      fn: {
        shape: {
          kind: 'function',
          takes: [
            {
              name: 'req',
              shape: { kind: 'object', fields: { url: { shape: { kind: 'text' } } } },
            },
          ],
          gives: { kind: 'object', fields: { ok: { shape: { kind: 'boolean' } } } },
        },
      },
      map: { shape: { kind: 'record', value: { kind: 'integer' } } },
    },
  }
  expect(of(listed, { depth: 2, at: ['items', 'id'] }).join('\n')).toContain('text')
  expect(of(listed, { depth: 2, at: ['items', 0, 'id'] }).join('\n')).toContain('text')
  expect(of(listed, { depth: 2, at: ['fn', 'req', 'url'] }).join('\n')).toContain('text')
  expect(of(listed, { depth: 2, at: ['fn', 'gives', 'ok'] }).join('\n')).toContain('boolean')
  expect(of(listed, { depth: 2, at: ['map', 'any'] }).join('\n')).toContain('whole number')
})

it('writes out object and record branches in allowsOf for one-of, and unfolds wide array/one-of/function blocks', () => {
  expect(allowsOf(answer)).toBe('{ found: false } or { found: true, value: any JSON }')
  expect(
    allowsOf({
      kind: 'one-of',
      shapes: [{ kind: 'record', value: { kind: 'text' } }, { kind: 'text' }],
    }),
  ).toBe('{ [name]: text } or text')
  const wideArray: Shape = {
    kind: 'array',
    nonempty: true,
    max: 5,
    item: {
      kind: 'object',
      fields: {
        firstLongFieldName: { shape: { kind: 'text', says: 'first description' } },
        secondLongFieldName: { shape: { kind: 'integer', says: 'second description' } },
        thirdLongFieldName: { shape: { kind: 'boolean', says: 'third description' } },
      },
    },
  }
  const printedArray = of(wideArray, { depth: 3 }).join('\n')
  expect(printedArray).toContain('firstLongFieldName: text  // first description')
  expect(printedArray).toContain('[], at least one, at most 5')
  const wideChoice: Shape = {
    kind: 'one-of',
    shapes: [
      {
        kind: 'object',
        says: 'branch A',
        fields: {
          alphaFieldWithLongName: { shape: { kind: 'text' } },
          betaFieldWithLongName: { shape: { kind: 'text' } },
        },
      },
      {
        kind: 'object',
        says: 'branch B',
        fields: {
          gammaFieldWithLongName: { shape: { kind: 'integer' } },
          deltaFieldWithLongName: { shape: { kind: 'boolean' } },
        },
      },
    ],
  }
  const printedChoice = of(wideChoice, { depth: 3 }).join('\n')
  expect(printedChoice).toContain('one of:')
  expect(printedChoice).toContain('// branch A')
  const wideFn: Shape = {
    kind: 'function',
    takes: [
      {
        name: 'firstLongParameter',
        shape: {
          kind: 'object',
          says: 'param note',
          fields: { innerKeyName: { shape: { kind: 'text' } } },
        },
      },
      {
        name: 'secondLongParameter',
        shape: { kind: 'object', fields: { anotherInnerKeyName: { shape: { kind: 'integer' } } } },
      },
    ],
    gives: {
      kind: 'object',
      says: 'return note',
      fields: { returnedKeyName: { shape: { kind: 'boolean' } } },
    },
  }
  const printedFn = of(wideFn, { depth: 3 }).join('\n')
  expect(printedFn).toContain(') =>')
  expect(printedFn).toContain('// return note')
})

it('the first answer keeps under its cap, however wide the shape is', () => {
  const fields: Record<string, { shape: Shape }> = {}
  for (let at = 0; at < 400; at += 1)
    fields[`field_number_${String(at)}`] = {
      shape: { kind: 'text', says: 'a long sentence about this field that an author would read' },
    }
  const wide: Shape = { kind: 'object', fields }
  const lines = of(wide, { depth: 3 })
  expect(bytes(lines)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)
  expect(lines.join('\n')).toContain('more')
})

it('every line keeps to its width', () => {
  for (const shape of shapesFrom(9, 80))
    for (const line of of(shape, { depth: 3 })) expect(line.length).toBeLessThanOrEqual(120)
})

it('what it prints is what it checks, for every shape it is given', () => {
  for (const shape of shapesFrom(11, 150)) {
    const printed = of(shape, { depth: 6 }).join('\n')
    for (const path of describedPaths(shape)) {
      const last = path[path.length - 1]
      if (typeof last === 'string' && last !== '*') expect(printed).toContain(last)
    }
  }
})
