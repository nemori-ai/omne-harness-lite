import { guestItem, type PointRules } from '@omne-harness/plugin-protocol'
import { expect, it } from 'vitest'

const shape = {
  kind: 'object',
  fields: {
    label: { shape: { kind: 'text' } },
    render: {
      shape: {
        kind: 'function',
        takes: [{ name: 'input', shape: { kind: 'text' } }],
        gives: { kind: 'text' },
      },
    },
  },
} as const

const rules: PointRules = {
  arity: 'one',
  binding: 'run',
  item: { kind: 'pure', fields: {}, shape },
}
const wrapped: string[] = []
const wrap = (path: readonly (string | number)[], _shape: unknown, fn: unknown) => {
  wrapped.push(path.join('/'))
  return fn as never
}

it('what code gives becomes an item: the data is checked through and each function is wrapped once', () => {
  wrapped.length = 0
  const given = { label: 'Pins', render: (input: string) => input }
  const made = guestItem(rules, given, wrap)
  expect('ok' in made, JSON.stringify(made)).toBe(true)
  expect(wrapped).toEqual(['render'])
})

it('data that does not fit is refused where it sits, and nothing is wrapped', () => {
  wrapped.length = 0
  const made = guestItem(rules, { label: 7, render: () => 'x' }, wrap)
  expect(made).toEqual({
    failure: { at: ['label'], given: 'the number 7', allows: 'text' },
  })
  expect(wrapped).toEqual([])
})

it('a place that must hold a function and holds something else is refused', () => {
  wrapped.length = 0
  expect(guestItem(rules, { label: 'Pins', render: 'not a function' }, wrap)).toEqual({
    failure: { at: ['render'], given: 'the text "not a function"', allows: 'a function' },
  })
})

it('a point that declares no shape takes what it is given, as it did before', () => {
  const plain: PointRules = { arity: 'one', binding: 'run', item: { kind: 'pure', fields: {} } }
  const given = { anything: 1 }
  expect(guestItem(plain, given, wrap)).toEqual({ ok: given })
})

it('refuses non-object returns, passes non-object shapes through, and skips absent optional functions or opaque function values', () => {
  expect(guestItem(rules, 'bad', wrap)).toEqual({
    failure: { at: [], given: 'string', allows: 'an object' },
  })
  expect(guestItem(rules, null, wrap)).toEqual({
    failure: { at: [], given: 'object', allows: 'an object' },
  })
  expect(guestItem(rules, [1, 2], wrap)).toEqual({
    failure: { at: [], given: 'object', allows: 'an object' },
  })

  const recordRules: PointRules = {
    arity: 'one',
    binding: 'run',
    item: { kind: 'pure', fields: {}, shape: { kind: 'record', value: { kind: 'text' } } },
  }
  expect(guestItem(recordRules, { a: 'one' }, wrap)).toEqual({ ok: { a: 'one' } })

  const mixedRules: PointRules = {
    arity: 'one',
    binding: 'run',
    item: {
      kind: 'pure',
      fields: {},
      shape: {
        kind: 'object',
        fields: {
          render: {
            shape: {
              kind: 'function',
              takes: [],
              gives: { kind: 'text' },
            },
          },
          cleanup: {
            optional: true,
            shape: {
              kind: 'function',
              takes: [],
              gives: { kind: 'null' },
            },
          },
          raw: {
            shape: { kind: 'opaque', name: 'hook', says: 'host hook' },
          },
        },
      },
    },
  }
  wrapped.length = 0
  const rawHook = () => 'unwrapped'
  const made = guestItem(mixedRules, { render: () => 'ok', raw: rawHook }, wrap)
  expect(wrapped).toEqual(['render'])
  expect('ok' in made && made.ok['raw']).toBe(rawHook)
  expect('ok' in made && 'cleanup' in made.ok).toBe(false)
})
