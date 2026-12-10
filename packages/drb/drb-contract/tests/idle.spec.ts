import { describe, expect, it } from 'vitest'
import {
  decideIdle,
  holdersOf,
  idleDue,
  outersOf,
  sleepPolicySchema,
  touchedAt,
  type IdleFacts,
  type Instant,
} from '../src/index.ts'
import { drb, id, inner, tenantOf } from './world.ts'

const NOW = '2026-11-30T10:00:00.000Z' as Instant
const minutesAgo = (n: number) => new Date(Date.parse(NOW) - n * 60_000).toISOString() as Instant
const IDLE = sleepPolicySchema.parse({ kind: 'idle', afterMinutes: 10 })
const NEVER = sleepPolicySchema.parse({ kind: 'never', reason: 'kept warm' })

// The columns of the table: who uses it and since when it is idle.
const USERS = {
  'one busy': { users: [minutesAgo(30), null], touched: minutesAgo(30) },
  'all idle, the latest for N': { users: [minutesAgo(30), minutesAgo(10)], touched: NOW },
  'all idle, the latest under N': {
    users: [minutesAgo(30), minutesAgo(9)],
    touched: minutesAgo(30),
  },
  'none, last record N ago': { users: [], touched: minutesAgo(10) },
  'none, last record under N ago': { users: [], touched: minutesAgo(9) },
} as const
type Column = keyof typeof USERS
const COLUMNS = Object.keys(USERS) as Column[]

const ROWS = {
  'idle, awake': ['stay', 'sleep', 'stay', 'sleep', 'stay'],
  'idle, sleeping': ['wake', 'stay', 'wake', 'stay', 'wake'],
  'never, awake': ['stay', 'stay', 'stay', 'stay', 'stay'],
  'never, sleeping': ['wake', 'wake', 'wake', 'wake', 'wake'],
} as const
const factsOf = (row: keyof typeof ROWS, column: Column): IdleFacts => ({
  policy: row.startsWith('idle') ? IDLE : NEVER,
  sleeping: row.endsWith('sleeping'),
  ...USERS[column],
  now: NOW,
})

describe('one step of the idle check, cell by cell', () => {
  for (const [row, steps] of Object.entries(ROWS) as [keyof typeof ROWS, readonly string[]][])
    for (const [index, column] of COLUMNS.entries())
      it(`${row} × ${column}: ${String(steps[index])}`, () => {
        expect(decideIdle(factsOf(row, column))).toEqual(steps[index])
      })

  it('reads the instants, not the order the users came in', () => {
    const facts = factsOf('idle, awake', 'all idle, the latest under N')
    expect(decideIdle({ ...facts, users: [...facts.users].reverse() })).toEqual('stay')
  })
})

describe('a sleeping DRB does not hear what flows up', () => {
  const asleep = { state: 'open', sleep: 'sleeping' } as const
  const tenant = tenantOf(
    drb('b'),
    drb('c', [inner('b')], asleep),
    drb('d', [inner('b')]),
    drb('a', [inner('c')]),
    drb('f', [inner('d')]),
  )

  it('holds no event for a holder asleep, and does not pass through it to the ones above', () => {
    expect(holdersOf(tenant, id('b'))).toEqual([id('d')])
    expect(outersOf(tenant, id('b'))).toEqual([id('d'), id('f')])
  })
})

describe('when a DRB was last touched', () => {
  const entry = (seq: number, kind: 'created' | 'adjusted' | 'slept' | 'woke', at: Instant) => ({
    drb: id('a'),
    seq,
    at,
    by: { kind: 'system', component: 'drb' } as const,
    what: { kind, revision: 1 },
  })

  it('skips sleeping and waking, and knows nothing from no record', () => {
    const records = [
      entry(1, 'created', minutesAgo(30)),
      entry(2, 'slept', minutesAgo(20)),
      entry(3, 'woke', minutesAgo(5)),
    ]
    expect(touchedAt(records)).toEqual(minutesAgo(30))
    expect(touchedAt([])).toBeNull()
  })

  it('is the latest time, also when a later entry was written with an earlier one', () => {
    const records = [
      entry(1, 'created', minutesAgo(30)),
      entry(2, 'adjusted', minutesAgo(10)),
      entry(3, 'adjusted', minutesAgo(20)),
      entry(4, 'woke', minutesAgo(5)),
    ]
    expect(touchedAt(records)).toEqual(minutesAgo(10))
  })
})

describe('idleDue: the earliest instant time alone can ask an awake DRB to sleep', () => {
  const at = (minute: number): Instant =>
    `2026-11-30T10:${String(minute).padStart(2, '0')}:00.000Z` as Instant
  const facts = (over: Partial<IdleFacts>): IdleFacts => ({
    policy: { kind: 'idle', afterMinutes: 5 },
    sleeping: false,
    users: [],
    touched: at(0),
    now: at(2),
    ...over,
  })
  it('is its minutes after the last touch when nobody uses it', () => {
    expect(idleDue(facts({}))).toBe(at(5))
  })
  it('is its minutes after the last of its users fell idle', () => {
    expect(idleDue(facts({ users: [at(1), at(3)] }))).toBe(at(8))
  })
  it('is its minutes after now while a user is busy: it cannot be asked to sleep sooner', () => {
    expect(idleDue(facts({ users: [at(1), null] }))).toBe(at(7))
  })
  it('is none for one that sleeps, and for one whose policy never sleeps', () => {
    expect(idleDue(facts({ sleeping: true }))).toBeNull()
    expect(idleDue(facts({ policy: { kind: 'never', reason: '' } }))).toBeNull()
  })
  it('never comes before the instant the idle table first answers sleep', () => {
    const cases: readonly (readonly (Instant | null)[])[] = [[], [at(1)], [at(4), at(9)], [null]]
    for (const users of cases) {
      const base = facts({ users })
      const due = idleDue(base)
      const before = new Date(Date.parse(due ?? '') - 1).toISOString() as Instant
      if (!users.includes(null)) {
        expect(decideIdle({ ...base, now: before })).toBe('stay')
        expect(decideIdle({ ...base, now: due as Instant })).toBe('sleep')
      } else expect(Date.parse(due ?? '')).toBe(Date.parse(base.now) + 5 * 60_000)
    }
  })
})
