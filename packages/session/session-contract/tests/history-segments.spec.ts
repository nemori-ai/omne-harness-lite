import { describe, expect, it } from 'vitest'
import type { EntryId, HistoryEntry, SessionId } from '@omne-harness/session-contract'
import { sessionId, testingTenant } from '@omne-harness/session-contract/testing'
import { NO_SUCH_SEGMENT, segmentRefusal } from '../src/segment.ts'
import { beginCursor } from '../src/testing-history-cursor.ts'

const OPENED = 'session.opened'
const entries = ['message.user', 'message.tool', OPENED, 'message.user', OPENED].map(
  (kind, at) => ({ id: String(at + 1), kind }) as unknown as HistoryEntry,
)
const ask = {
  principal: 'tester',
  tenant: testingTenant('org_h1st0rysegments00000000000', 'acc_h1st0rysegments00000000000'),
  session: sessionId('session-1') as SessionId,
  kinds: [],
  from: null,
  direction: 'forward',
  pageBytes: 1,
} as const
const stands = (more: object) => {
  const cursor = beginCursor({ entries }, { ...ask, ...more })
  if ('failure' in cursor) return cursor.failure
  const { lower, upper, scanned } = cursor.ok
  return { lower, upper, scanned }
}
const from = (id: number) => String(id) as EntryId

describe('one session of a thread', () => {
  it('is asked for by its number, and never together with the prefix of a fork', () => {
    expect(segmentRefusal({})).toBeNull()
    expect(segmentRefusal({ inherited: true })).toBeNull()
    expect(segmentRefusal({ segment: 1 })).toBeNull()
    for (const segment of [0, -1, 1.5, Number.NaN])
      expect(segmentRefusal({ segment })).toEqual(NO_SUCH_SEGMENT)
    expect(segmentRefusal({ segment: 1, inherited: true })).toMatchObject({
      field: 'segment',
      reason: 'not with inherited',
    })
  })

  it('a read without messages is refused together with the prefix of a fork: the prefix brings them', () => {
    expect(segmentRefusal({ withoutMessages: true, segment: 1 })).toBeNull()
    expect(segmentRefusal({ withoutMessages: true, inherited: true })).toMatchObject({
      field: 'withoutMessages',
    })
  })

  it('is read from where it begins to where the next one does, from either end', () => {
    expect(stands({})).toEqual({ lower: 0, upper: 5, scanned: 0 })
    expect(stands({ segment: 1 })).toEqual({ lower: 0, upper: 2, scanned: 0 })
    expect(stands({ segment: 2 })).toEqual({ lower: 2, upper: 4, scanned: 2 })
    expect(stands({ segment: 3 })).toEqual({ lower: 4, upper: 5, scanned: 4 })
    expect(stands({ segment: 2, direction: 'backward' })).toEqual({
      lower: 2,
      upper: 4,
      scanned: 0,
    })
    expect(stands({ segment: 4 })).toEqual(NO_SUCH_SEGMENT)
  })

  it('is read on from an entry of it, and of no other', () => {
    expect(stands({ segment: 2, from: from(3) })).toEqual({ lower: 2, upper: 4, scanned: 3 })
    const back = { segment: 2, from: from(4), direction: 'backward' }
    expect(stands(back)).toEqual({ lower: 2, upper: 3, scanned: 0 })
    for (const outside of [2, 5, 9])
      expect(stands({ segment: 2, from: from(outside) })).toMatchObject({ field: 'from' })
  })
})
