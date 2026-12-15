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

const rules: PointRules = { binding: 'run', item: { kind: 'pure', fields: {}, shape } }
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
  const plain: PointRules = { binding: 'run', item: { kind: 'pure', fields: {} } }
  const given = { anything: 1 }
  expect(guestItem(plain, given, wrap)).toEqual({ ok: given })
})
