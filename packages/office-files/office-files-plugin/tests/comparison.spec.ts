import type { Compared, Notice } from '@omne-harness/office-files'
import { expect, it } from 'vitest'
import { comparisonOf } from '../src/comparers.ts'

const found = (more: object): Compared => ({
  kind: 'within',
  changed: [],
  followed: [],
  notices: [],
  beyond: [],
  unknown: [],
  ...more,
})

it('says how each difference is one, and which cannot be meant', () => {
  const beyond = (['gone', 'new', 'content', 'looks', 'left-behind'] as const).map(how => ({
    at: '表!B2',
    what: 'cell',
    how,
  }))
  const macros = { at: '宏', what: 'macros', how: 'content' } as const
  expect(comparisonOf(found({ kind: 'beyond', beyond: [...beyond, macros] }))).toMatchObject({
    kind: 'beyond',
    beyond: [
      { says: 'cell gone', mayBeMeant: true },
      { says: 'cell added', mayBeMeant: true },
      { says: 'cell changed', mayBeMeant: true },
      { says: 'looks of the cell changed', mayBeMeant: true },
      {
        says: 'cell still points where things were before rows or columns moved',
        mayBeMeant: false,
      },
      { at: '宏', says: 'macros changed', mayBeMeant: false },
    ],
  })
  expect(comparisonOf(found({ changed: [...beyond, ...beyond] }))).toMatchObject({
    changed: [
      '表!B2 (cell gone)',
      '表!B2 (cell added)',
      '表!B2',
      '表!B2 (looks of the cell changed)',
      '表!B2 (cell still points where things were before rows or columns moved)',
    ],
  })
})

it('says what to look at, with ten places and the number of the others', () => {
  const at = Array.from({ length: 12 }, (_, row) => `表!A${String(row)}`)
  const notices: Notice[] = [
    { what: 'not-calculated', at },
    { what: 'maybe-old', at: at.slice(0, 10) },
    { what: 'by-itself', at: ['表!B1'] },
    { what: 'signature-lost', at: [] },
    { what: 'broken-before', at: ['x is missing'] },
  ]
  const ten = at.slice(0, 10).join(', ')
  expect(comparisonOf(found({ notices }))).toMatchObject({
    notices: [
      `formulas without a value, which a program that does not calculate shows as empty: ${ten} and 2 more`,
      `values that may be old, for what they are made from changed: ${ten}`,
      'values that changed though nothing they are made from did: 表!B1',
      'the signature of the base does not hold for this file',
      'what was broken in the base already: x is missing',
    ],
  })
})

it.each<[Compared | 'failed', object]>([
  ['failed', { kind: 'not-compared', why: 'the comparison broke or took too long' }],
  [{ kind: 'same', isToTheByte: false }, { kind: 'same' }],
  [
    { kind: 'needs-base', created: '2020-01-01T00:00:00Z', revision: 3 },
    {
      kind: 'needs-base',
      because: 'its own record says it was made 2020-01-01T00:00:00Z and saved 3 times',
    },
  ],
  [
    { kind: 'new', created: '2027' },
    { kind: 'new', created: '2027' },
  ],
  [{ kind: 'new', created: undefined }, { kind: 'new' }],
  [
    { kind: 'not-compared', why: 'encrypted' },
    { kind: 'not-compared', why: 'it is locked with a password' },
  ],
  [
    { kind: 'not-compared', why: 'too-large' },
    { kind: 'not-compared', why: 'it holds more than is compared' },
  ],
  [
    { kind: 'not-compared', why: 'base-unreadable' },
    { kind: 'not-compared', why: 'the base cannot be read' },
  ],
])('answers %j in the words of who asks', (compared, said) => {
  expect(comparisonOf(compared)).toEqual(said)
})
