import { describe, expect, it } from 'vitest'
import { decideSnooze, marksSchema, UNMARKED } from '@omne-harness/notification-contract'
import { at, identity } from './fixtures.ts'

const now = at(30)
const later = at(90)
const by = identity('newer')

describe('decideSnooze answers in order', () => {
  it.each([
    ['a time not after now', UNMARKED, now, { kind: 'refused', reason: 'invalid-request' }],
    [
      'a superseded one',
      { ...UNMARKED, supersededBy: by },
      later,
      { kind: 'refused', reason: 'superseded', by },
    ],
    [
      'a resolved one with a time',
      { ...UNMARKED, resolved: { how: 'done', at: now } },
      later,
      { kind: 'refused', reason: 'restore-first' },
    ],
    ['the same time again', { ...UNMARKED, snoozedUntil: later }, later, { kind: 'recalled' }],
    ['null on a one not snoozed', UNMARKED, null, { kind: 'recalled' }],
    [
      'a new time',
      { ...UNMARKED, snoozedUntil: at(60) },
      later,
      { kind: 'apply', marks: { ...UNMARKED, snoozedUntil: later } },
    ],
    [
      'null on a snoozed one',
      { ...UNMARKED, snoozedUntil: later },
      null,
      { kind: 'apply', marks: UNMARKED },
    ],
  ] as const)('%s', (_, marks, until, expected) => {
    expect(decideSnooze(marks, until, now)).toEqual(expected)
  })

  it('a stored mark without the time reads as not snoozed', () => {
    const old = { seenAt: null, resolved: null, supersededBy: null }
    expect(marksSchema.parse(old)).toEqual(UNMARKED)
  })
})
