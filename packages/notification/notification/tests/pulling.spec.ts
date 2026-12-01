import {
  instantSchema,
  sourceNameSchema,
  type PullState,
} from '@omne-harness/notification-contract'
import { describe, expect, it } from 'vitest'
import {
  PULL_BACKOFF_CAP_MS,
  PULL_FAILURE_LIMIT,
  afterPull,
  firstPullState,
  pullDue,
  pullInterval,
  readPullAnswer,
  type PullOutcome,
} from '../src/index.ts'

const SOURCE = sourceNameSchema.parse('notes.feed')
const at = (text: string) => instantSchema.parse(text)
const NOW = at('2026-12-01T06:00:00.000Z')
const plus = (ms: number) => at(new Date(Date.parse(NOW) + ms).toISOString())
const state = (over: Partial<PullState> = {}): PullState => ({ ...firstPullState(SOURCE), ...over })

describe('when a pull is made', () => {
  it('only while somebody subscribes and its time has come', () => {
    const cells = [null, NOW, plus(1), plus(-1)].flatMap(nextAt =>
      [true, false].map(wanted => [nextAt, wanted, pullDue(state({ nextAt }), wanted, NOW)]),
    )
    expect(cells).toEqual([
      [null, true, true],
      [null, false, false],
      [NOW, true, true],
      [NOW, false, false],
      [plus(1), true, false],
      [plus(1), false, false],
      [plus(-1), true, true],
      [plus(-1), false, false],
    ])
  })

  it('waits no less than the host floor, whatever the source declares', () => {
    expect([1, 10_000, 60_000].map(pullInterval)).toEqual([10_000, 10_000, 60_000])
  })
})

describe('what one pull leaves', () => {
  const pulled: PullOutcome = { kind: 'pulled', cursor: 'c2' }
  it('a good pull moves the cursor and closes 信源断了', () => {
    const down = state({ cursor: 'c1', failures: 7, downSince: plus(-5000), nextAt: NOW })
    expect(afterPull(down, pulled, 60_000, NOW)).toEqual(
      state({ cursor: 'c2', failures: 0, nextAt: plus(60_000), downSince: null }),
    )
  })

  it('events not taken now keep the cursor, and are pulled again in an interval', () => {
    const kept = state({ cursor: 'c1', failures: 2, downSince: null })
    expect(afterPull(kept, { kind: 'kept' }, 60_000, NOW)).toEqual({
      ...kept,
      nextAt: plus(60_000),
    })
  })

  it('failures back off by doubling to a cap, and open 信源断了 at the limit, once', () => {
    let current = state({ cursor: 'c1' })
    const seen: [number, number, string | null][] = []
    for (let round = 1; round <= PULL_FAILURE_LIMIT + 9; round += 1) {
      current = afterPull(current, { kind: 'failed' }, 60_000, NOW)
      seen.push([
        current.failures,
        Date.parse(current.nextAt!) - Date.parse(NOW),
        current.downSince,
      ])
    }
    expect(seen.map(([failures]) => failures)).toEqual(
      Array.from({ length: PULL_FAILURE_LIMIT + 9 }, (_, index) => index + 1),
    )
    expect(seen.map(([, wait]) => wait)).toEqual([
      60_000,
      120_000,
      240_000,
      480_000,
      960_000,
      1_920_000,
      ...Array.from({ length: PULL_FAILURE_LIMIT + 3 }, () => PULL_BACKOFF_CAP_MS),
    ])
    expect(seen.map(([, , down]) => down)).toEqual([
      ...Array.from({ length: PULL_FAILURE_LIMIT - 1 }, () => null),
      ...Array.from({ length: 10 }, () => NOW),
    ])
    expect(current.cursor).toBe('c1')
  })
})

describe('the answer of a pull, read as data', () => {
  const event = {
    id: 'e1',
    type: 'changed',
    subject: null,
    at: '2026-12-01T05:59:00.000Z',
    title: 'it changed',
    body: '',
    locator: null,
  }
  it('is taken whole when every event holds', () => {
    expect(readPullAnswer({ events: [event], cursor: 'c2' })).toEqual({
      events: [event],
      cursor: 'c2',
    })
    expect(readPullAnswer({ events: [], cursor: null })).toEqual({ events: [], cursor: null })
  })

  it('is not taken at all when one event or the cursor does not', () => {
    const wrong: unknown[] = [
      null,
      'events',
      { events: [event] },
      { events: [event], cursor: '' },
      { events: {}, cursor: null },
      { events: [{ ...event, id: '' }], cursor: null },
      { events: [{ ...event, id: 'x'.repeat(201) }], cursor: null },
      { events: [{ ...event, at: '2026-12-01' }], cursor: null },
      { events: [{ ...event, subject: '' }], cursor: null },
      { events: [{ ...event, locator: { kind: 'x' } }], cursor: null },
      { events: [event, { ...event, title: 3 }], cursor: null },
    ]
    expect(wrong.map(readPullAnswer)).toEqual(wrong.map(() => null))
  })
})
