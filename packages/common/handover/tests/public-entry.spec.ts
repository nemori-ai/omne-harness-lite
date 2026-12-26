import { expect, it } from 'vitest'
import * as entry from '../src/index.ts'

it('offers the hold, its one way of changing, and what was heard of a person before', () => {
  expect(Object.keys(entry).sort()).toEqual([
    'AGENT_HOLD',
    'SENDERS_KEPT',
    'barred',
    'barredHold',
    'dueAt',
    'handoverOf',
    'heardWith',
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
