import { expect, it } from 'vitest'
import * as entry from '../src/index.ts'

it('offers the hold and its one way of changing', () => {
  expect(Object.keys(entry).sort()).toEqual([
    'AGENT_HOLD',
    'barred',
    'barredHold',
    'dueAt',
    'handoverOf',
    'inHand',
    'operable',
    'stepHandover',
  ])
  expect(
    entry.operable({
      holder: 'person',
      locked: false,
      operating: true,
      why: 'person',
      token: null,
    }),
  ).toBe(true)
  expect(entry.operable(entry.AGENT_HOLD)).toBe(false)
})
