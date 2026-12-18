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
        name: 'firstVeryLongParameterNameForExpansion',
        shape: {
          kind: 'object',
          says: 'param note',
          fields: { innerKeyName: { shape: { kind: 'text' } } },
        },
      },
      {
        name: 'secondVeryLongParameterNameForExpansion',
        shape: { kind: 'object', fields: { anotherInnerKeyName: { shape: { kind: 'integer' } } } },
      },
      {
        name: 'thirdVeryLongParameterNameForExpansion',
        shape: { kind: 'text' },
      },
    ],
    gives: {
      kind: 'object',
      says: 'return note',
      fields: { returnedKeyName: { shape: { kind: 'boolean' } } },
    },
  }
  expect(of(wideFn, { depth: 3 })).toEqual([
    '(',
    '  firstVeryLongParameterNameForExpansion: { innerKeyName: text }  // param note',
    '  secondVeryLongParameterNameForExpansion: { anotherInnerKeyName: whole number }',
    '  thirdVeryLongParameterNameForExpansion: text',
    ') => { returnedKeyName: boolean }  // return note',
  ])
  expect(of(wideFn, { depth: 1 })).toEqual([
    '(',
    '  firstVeryLongParameterNameForExpansion: { … }  // param note',
    '  secondVeryLongParameterNameForExpansion: { … }',
    '  thirdVeryLongParameterNameForExpansion: text',
    ') => { … }  // return note',
    '  ask for firstVeryLongParameterNameForExpansion, secondVeryLongParameterNameForExpansion, gives to see inside',
  ])
})

it('prints exact stubs, parentheses, stepAt/deeper paths, line width boundaries, and within byte cap boundaries', () => {
  expect(of({ kind: 'object', fields: {} }, { depth: 0 })).toEqual(['{}'])
  expect(of({ kind: 'object', fields: { a: { shape: { kind: 'text' } } } }, { depth: 0 })).toEqual([
    '{ … }',
  ])
  expect(of({ kind: 'record', value: { kind: 'text' } }, { depth: 0 })).toEqual(['{ [name]: … }'])
  expect(
    of(
      { kind: 'record', value: { kind: 'object', fields: { a: { shape: { kind: 'text' } } } } },
      { depth: 1 },
    ),
  ).toEqual(['{ [name]: { … } }'])
  expect(of({ kind: 'array', item: { kind: 'text' } }, { depth: 0 })).toEqual(['…[]'])
  expect(
    of(
      { kind: 'array', item: { kind: 'object', fields: { a: { shape: { kind: 'text' } } } } },
      { depth: 1 },
    ),
  ).toEqual(['{ … }[]'])
  expect(
    of({ kind: 'array', item: { kind: 'text' }, nonempty: true, max: 3 }, { depth: 2 }),
  ).toEqual(['text[], at least one, at most 3'])
  expect(
    of(
      {
        kind: 'array',
        item: { kind: 'one-of', shapes: [{ kind: 'text' }, { kind: 'null' }] },
      },
      { depth: 2 },
    ),
  ).toEqual(['(text | null)[]'])
  expect(
    of(
      {
        kind: 'array',
        item: { kind: 'function', takes: [], gives: { kind: 'text' } },
      },
      { depth: 2 },
    ),
  ).toEqual(['(() => text)[]'])
  expect(
    of({ kind: 'one-of', shapes: [{ kind: 'text' }, { kind: 'null' }] }, { depth: 0 }),
  ).toEqual(['… | …'])
  expect(
    of(
      {
        kind: 'one-of',
        shapes: [
          {
            kind: 'object',
            fields: {
              a: { shape: { kind: 'object', fields: { x: { shape: { kind: 'text' } } } } },
            },
          },
          {
            kind: 'object',
            fields: {
              b: { shape: { kind: 'object', fields: { y: { shape: { kind: 'integer' } } } } },
            },
          },
        ],
      },
      { depth: 1 },
    ),
  ).toEqual(['{ … } | { … }', '  ask for a, b to see inside'])
  expect(
    of(
      {
        kind: 'function',
        takes: [
          { name: 'a', shape: { kind: 'object', fields: { x: { shape: { kind: 'text' } } } } },
          { name: 'b', shape: { kind: 'text' } },
        ],
        gives: { kind: 'object', fields: { y: { shape: { kind: 'boolean' } } } },
      },
      { depth: 1 },
    ),
  ).toEqual(['(a: { … }, b: text) => { … }', '  ask for a, gives to see inside'])
  expect(
    of(
      {
        kind: 'function',
        takes: [
          { name: 'a', shape: { kind: 'object', fields: { x: { shape: { kind: 'text' } } } } },
        ],
        gives: { kind: 'text' },
      },
      { depth: 1, at: [] },
    ),
  ).toEqual(['(a: { … }) => text', '  ask for a to see inside'])
  expect(of({ kind: 'pattern', pattern: '^[a-z]+$', says: 'letters' }, { depth: 2 })).toEqual([
    'text matching ^[a-z]+$  // letters',
  ])
  expect(of({ kind: 'opaque', name: 'a handle', says: 'held' }, { depth: 2 })).toEqual([
    'a handle  // held',
  ])
  expect(of({ kind: 'array', item: { kind: 'text', says: 'short note' } }, { depth: 2 })).toEqual([
    'text[]',
  ])
  expect(
    of(
      {
        kind: 'object',
        says: 'top note',
        fields: { a: { shape: { kind: 'text', says: 'note' } } },
      },
      { depth: 0 },
    ),
  ).toEqual(['{ … }  // top note'])
  expect(
    of(
      {
        kind: 'object',
        fields: {
          ['p'.repeat(118)]: {
            shape: { kind: 'object', fields: { k: { shape: { kind: 'text' } } } },
          },
        },
      },
      { depth: 0, at: ['p'.repeat(118)] },
    ),
  ).toEqual([`${'p'.repeat(118)}:…`])
  expect(
    of(
      {
        kind: 'array',
        says: 'matrix',
        item: {
          kind: 'array',
          item: {
            kind: 'object',
            fields: { a: { shape: { kind: 'text', says: 'cell' } } },
          },
        },
      },
      { depth: 3 },
    ),
  ).toEqual(['{ a: text }[][]  // matrix'])
  expect(
    of(
      {
        kind: 'array',
        item: {
          kind: 'one-of',
          shapes: [
            { kind: 'literal', values: ['a'.repeat(68)] },
            { kind: 'literal', values: ['b'.repeat(68)] },
          ],
        },
      },
      { depth: 2 },
    ),
  ).toEqual([`("${'a'.repeat(68)}" | "${'b'.repeat(44)}…`])

  const nav: Shape = {
    kind: 'object',
    fields: {
      plain: { shape: { kind: 'text' } },
      rec: { shape: { kind: 'record', value: { kind: 'text' } } },
      arr: {
        shape: {
          kind: 'array',
          item: {
            kind: 'object',
            fields: {
              deep: { shape: { kind: 'object', fields: { leaf: { shape: { kind: 'text' } } } } },
            },
          },
        },
      },
      choice: {
        shape: {
          kind: 'one-of',
          shapes: [
            { kind: 'text' },
            { kind: 'object', fields: { picked: { shape: { kind: 'integer' } } } },
          ],
        },
      },
      fn: {
        shape: {
          kind: 'function',
          takes: [
            { name: 'first', shape: { kind: 'text' } },
            {
              name: 'second',
              shape: { kind: 'object', fields: { ok: { shape: { kind: 'boolean' } } } },
            },
          ],
          gives: { kind: 'object', fields: { out: { shape: { kind: 'text' } } } },
        },
      },
    },
  }
  expect(of(nav, { depth: 1 })).toEqual([
    '{ plain: text, rec: { [name]: … }, arr: …[], choice: … | …, fn: (first: text, second: { … }) => { … } }',
    '  ask for rec, arr, choice, fn to see inside',
  ])
  expect(of(nav, { depth: 1, at: ['fn'] })).toEqual([
    'fn: (first: text, second: { … }) => { … }',
    '  ask for fn/second, fn/gives to see inside',
  ])
  expect(of(nav, { depth: 1, at: ['arr'] })).toEqual([
    'arr: { … }[]',
    '  ask for arr/deep to see inside',
  ])
  expect(of(nav, { depth: 2, at: ['arr', '12', 'deep', 'leaf'] })).toEqual([
    'arr/12/deep/leaf: text',
  ])
  expect(of(nav, { depth: 2, at: ['arr', '0a'] })).toEqual(['arr/0a: no place of this name'])
  expect(of(nav, { depth: 2, at: ['arr', 'a0'] })).toEqual(['arr/a0: no place of this name'])
  expect(
    of({ kind: 'object', fields: { '0': { shape: { kind: 'text' } } } }, { depth: 1, at: [0] }),
  ).toEqual(['0: no place of this name'])
  expect(of(nav, { depth: 2, at: [0] })).toEqual(['0: no place of this name'])
  expect(of(nav, { depth: 2, at: ['fn', 'second', 'ok'] })).toEqual(['fn/second/ok: boolean'])
  expect(of(nav, { depth: 2, at: ['fn', 'missing'] })).toEqual([
    'fn/missing: no place of this name',
  ])
  expect(of(nav, { depth: 2, at: ['choice', 'picked'] })).toEqual(['choice/picked: whole number'])
  expect(of(nav, { depth: 2, at: ['nowhere', 'deeper'] })).toEqual([
    'nowhere/deeper: no place of this name',
  ])

  const tenNested: Record<string, { shape: Shape }> = {}
  for (let i = 0; i < 10; i += 1)
    tenNested[`n${String(i)}`] = {
      shape: { kind: 'object', fields: { k: { shape: { kind: 'text' } } } },
    }
  const tenLines = of({ kind: 'object', fields: tenNested }, { depth: 1 })
  expect(tenLines.at(-1)).toBe('  ask for n0, n1, n2, n3, n4, n5, n6, n7 to see inside')

  const exactInline: Shape = { kind: 'opaque', name: 'x'.repeat(100), says: 'y'.repeat(15) }
  expect(of(exactInline, { depth: 1 })).toEqual([`${'x'.repeat(100)}  // ${'y'.repeat(15)}`])

  const splitNoteAndOne: Shape = {
    kind: 'object',
    says: 'note above',
    fields: { f: { shape: { kind: 'literal', values: ['x'.repeat(111)] } } },
  }
  expect(of(splitNoteAndOne, { depth: 2 })).toEqual([
    '// note above',
    `{ f: "${'x'.repeat(111)}" }`,
  ])

  const shallowWideObject: Shape = {
    kind: 'object',
    fields: {
      firstVeryLongNestedObjectFieldName: {
        shape: { kind: 'object', fields: { leaf: { shape: { kind: 'text' } } } },
      },
      secondVeryLongNestedObjectFieldName: {
        shape: { kind: 'object', fields: { leaf: { shape: { kind: 'integer' } } } },
      },
      thirdVeryLongNestedObjectFieldName: {
        shape: { kind: 'object', fields: { leaf: { shape: { kind: 'boolean' } } } },
      },
    },
  }
  expect(of(shallowWideObject, { depth: 1 })).toEqual([
    '{',
    '  firstVeryLongNestedObjectFieldName: { … }',
    '  secondVeryLongNestedObjectFieldName: { … }',
    '  thirdVeryLongNestedObjectFieldName: { … }',
    '}',
    '  ask for firstVeryLongNestedObjectFieldName, secondVeryLongNestedObjectFieldName, thirdVeryLongNestedObjectFieldName t…',
  ])

  const shallowWideOneOf: Shape = {
    kind: 'one-of',
    shapes: Array.from({ length: 16 }, (_, idx) => ({
      kind: 'object' as const,
      fields: { [`sub${String(idx)}`]: { shape: { kind: 'text' as const } } },
    })),
  }
  const printedShallowOneOf = of(shallowWideOneOf, { depth: 1 })
  expect(printedShallowOneOf[0]).toBe('one of:')
  expect(printedShallowOneOf[1]).toBe('  | { … }')

  const cutOneLine: Shape = { kind: 'literal', values: ['z'.repeat(119)] }
  expect(of(cutOneLine, { depth: 1 })).toEqual([`"${'z'.repeat(118)}…`])

  const widePlainArr: Shape = {
    kind: 'array',
    item: {
      kind: 'object',
      fields: {
        firstLongFieldNameForArrayBlock: { shape: { kind: 'text' } },
        secondLongFieldNameForArrayBlock: { shape: { kind: 'integer' } },
        thirdLongFieldNameForArrayBlock: { shape: { kind: 'boolean' } },
      },
    },
  }
  const plainArrOut = of(widePlainArr, { depth: 2 })
  expect(plainArrOut[0]).toBe('{')
  expect(plainArrOut[1]).toBe('  firstLongFieldNameForArrayBlock: text')
  expect(plainArrOut.at(-1)).toBe('}[]')

  const wideChoiceOut = of(
    {
      kind: 'one-of',
      shapes: [
        { kind: 'opaque', name: 'a'.repeat(70), says: 'left' },
        { kind: 'literal', values: ['b'.repeat(68)] },
      ],
    },
    { depth: 2 },
  )
  expect(wideChoiceOut).toEqual([
    'one of:',
    `  | ${'a'.repeat(70)}  // left`,
    `  | "${'b'.repeat(68)}"`,
  ])

  const makeFields = (count: number) => {
    const f: Record<string, { shape: Shape }> = {}
    for (let i = 0; i < count; i += 1) {
      const key = `k${String(i).padStart(2, '0')}`
      f[key] = { shape: { kind: 'opaque', name: 'v'.repeat(90), says: 's' } }
    }
    return f
  }
  const exact40 = of({ kind: 'object', fields: makeFields(38) }, { depth: 2 })
  const size38 = exact40.reduce((acc, line) => acc + Buffer.byteLength(line, 'utf8') + 1, 0)
  const padValueLen = 4032 - size38 - Buffer.byteLength('  kpad: ', 'utf8') - 1
  const exactFields = makeFields(38)
  exactFields['kpad'] = { shape: { kind: 'literal', values: ['p'.repeat(padValueLen - 2)] } }
  const atBoundary = of({ kind: 'object', fields: exactFields }, { depth: 2 })
  expect(atBoundary.reduce((acc, line) => acc + Buffer.byteLength(line, 'utf8') + 1, 0)).toBe(4032)
  expect(atBoundary.at(-1)).toBe('}')
  const overFields: Record<string, { shape: Shape }> = {
    ...exactFields,
    kover: { shape: { kind: 'text' } },
  }
  const overBoundary = of({ kind: 'object', fields: overFields }, { depth: 2 })
  expect(overBoundary.at(-1)).toBe('… 2 more lines: ask for a place on its own')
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

it('a place whose words are longer than a line keeps every word, wrapped across lines', () => {
  const said =
    'JsonValue representation ({ kind: "object", entries: [{ key, value }] }, { kind: "string", value }, { kind: "number", lexeme: "1" }, { kind: "boolean", value }, { kind: "array", items }, { kind: "null" })'
  const shape: Shape = {
    kind: 'object',
    fields: { schema: { shape: { kind: 'json', says: said } } },
  }
  const lines = of(shape, { depth: 2 })
  expect(lines.some(line => line.includes('lexeme'))).toBe(true)
  expect(lines.every(line => line.length <= 120)).toBe(true)
  const words = lines
    .filter(line => line.trimStart().startsWith('//'))
    .map(line => line.slice(line.indexOf('// ') + 3))
  expect(words.join(' ')).toBe(said)
})

it('words that just fit stay on one line; a word longer than a line is cut at the width; no line is empty', () => {
  const noted = (said: string) =>
    of(
      { kind: 'object', fields: { schema: { shape: { kind: 'json', says: said } } } },
      { depth: 2 },
    ).filter(line => line.trimStart().startsWith('//'))
  const probe = noted(`${'word '.repeat(40)}end`)
  const room = 120 - (probe[0]!.indexOf('// ') + 3)
  const exact = `${'a'.repeat(room - 2)} b`
  expect(noted(exact).map(line => line.slice(line.indexOf('// ') + 3))).toEqual([exact])
  const long = 'x'.repeat(room + 10)
  const cut = noted(long)
  expect(cut.every(line => line.length <= 120)).toBe(true)
  expect(cut.map(line => line.slice(line.indexOf('// ') + 3)).join('')).toBe(long)
  const spaced = noted(` ${'y'.repeat(room + 5)}`)
  expect(spaced.every(line => line.slice(line.indexOf('// ') + 3).trim() !== '')).toBe(true)
})
