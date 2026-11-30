import { describe, expect, it } from 'vitest'
import {
  deadlineOf,
  effectiveStrategy,
  tieredDefaults,
  tieredKind,
  type Instant,
  type PendingNotification,
  type RecipientSituation,
  type TieredParams,
} from '@omne-harness/notification-contract'

const t = (text: string) => text as Instant
const none = { name: 'beat', schedule: { kind: 'none' }, boundMs: 86_400_000 } as const
const every30 = {
  name: 'beat',
  schedule: { kind: 'every', minutes: 30 },
  boundMs: 1_800_000,
} as const

function params(over: Partial<TieredParams> = {}): TieredParams {
  return { ...tieredDefaults(null), batches: [none], ...over }
}

function entry(id: string, over: Partial<PendingNotification> = {}): PendingNotification {
  return {
    id,
    level: 'weak',
    source: 'demo.things',
    type: 'changed',
    attributes: {},
    acceptedAt: t('2026-11-30T06:10:00.000Z'),
    batch: 'beat',
    replaceKey: null,
    named: false,
    subscribed: null,
    remindedAt: null,
    ...over,
  }
}

const idle: RecipientSituation = { kind: 'person', focus: false }

function plan(
  now: string,
  pending: readonly PendingNotification[],
  given: TieredParams,
  more: Partial<{
    situation: RecipientSituation
    zone: string | null
    recentUnits: readonly Instant[]
  }> = {},
) {
  return tieredKind.plan({
    now: t(now),
    pending,
    situation: more.situation ?? idle,
    lastUnitAt: null,
    params: given,
    zone: more.zone === undefined ? 'UTC' : more.zone,
    recentUnits: more.recentUnits ?? [],
  })
}

const strong = (id: string, over: Partial<PendingNotification> = {}) =>
  entry(id, { level: 'strong', ...over })
const nightly = (types: readonly string[]): TieredParams['quiet'] => [
  {
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: '22:00',
    to: '08:00',
    breakthrough: { named: false, types: types.map(type => ({ source: 'demo.things', type })) },
  },
]

describe('the rules of notification.tiered, row by row', () => {
  it('row 1: inside a quiet stretch, holds what does not break through, and asks again at its end', () => {
    const held = entry('w', { acceptedAt: t('2026-11-30T22:30:00.000Z') })
    expect(plan('2026-11-30T23:00:00.000Z', [held], params({ quiet: nightly([]) }))).toEqual({
      remind: [],
      askAgainAt: '2026-12-01T08:00:00.000Z',
    })
  })

  it('row 2: holds a strong one while the entrusted agent runs a turn, and not otherwise', () => {
    const given = params({ holdWhenBusy: true })
    const running = (value: boolean | 'unknown') => ({
      situation: { kind: 'agent', running: value } as const,
    })
    expect(plan('2026-11-30T06:31:00.000Z', [strong('s')], given, running(true))).toEqual({
      remind: [],
      askAgainAt: null,
    })
    for (const value of [false, 'unknown'] as const)
      expect(plan('2026-11-30T06:31:00.000Z', [strong('s')], given, running(value))).toEqual({
        remind: ['s'],
        askAgainAt: null,
      })
  })

  it('row 2: holds a strong one while the person has focus on, only when it holds when busy', () => {
    const focus = (on: boolean) => ({ situation: { kind: 'person', focus: on } as const })
    const now = '2026-11-30T06:31:00.000Z'
    const held = params({ holdWhenBusy: true })
    expect(plan(now, [strong('s')], held, focus(true))).toEqual({ remind: [], askAgainAt: null })
    expect(plan(now, [strong('s')], held, focus(false))).toEqual({
      remind: ['s'],
      askAgainAt: null,
    })
    const free = params({ holdWhenBusy: false })
    expect(plan(now, [strong('s')], free, focus(true))).toEqual({ remind: ['s'], askAgainAt: null })
  })

  it('row 3: reminds a strong one never in a unit at once', () => {
    expect(plan('2026-11-30T06:31:00.000Z', [strong('s')], params())).toEqual({
      remind: ['s'],
      askAgainAt: null,
    })
  })

  it('row 4: reminds at a reminder instant what was in the inbox then and not taken since', () => {
    const given = params({ batches: [every30] })
    const now = '2026-11-30T06:31:00.000Z'
    const next = '2026-11-30T07:00:00.000Z'
    expect(plan(now, [entry('in-time')], given)).toEqual({ remind: ['in-time'], askAgainAt: next })
    expect(
      plan(now, [entry('late', { acceptedAt: t('2026-11-30T06:30:30.000Z') })], given),
    ).toEqual({
      remind: [],
      askAgainAt: next,
    })
    const taken = entry('taken', { remindedAt: t('2026-11-30T06:30:00.000Z') })
    expect(plan(now, [taken], given)).toEqual({ remind: [], askAgainAt: next })
    const before = entry('before', { remindedAt: t('2026-11-30T06:00:00.000Z') })
    expect(plan(now, [before], given)).toEqual({ remind: ['before'], askAgainAt: next })
    expect(plan(now, [before], { ...given, remind: null })).toEqual({
      remind: [],
      askAgainAt: next,
    })
    expect(plan(now, [before], { ...given, remind: { afterMs: 3_600_000 } })).toEqual({
      remind: [],
      askAgainAt: next,
    })
  })

  it('row 5: the rate and the debounce hold the whole set, and say when to ask again', () => {
    const rate = params({ rate: { windowMs: 600_000, max: 1 } })
    expect(
      plan('2026-11-30T06:31:00.000Z', [strong('s')], rate, {
        recentUnits: [t('2026-11-30T06:25:00.000Z')],
      }),
    ).toEqual({ remind: [], askAgainAt: '2026-11-30T06:35:00.000Z' })
    expect(
      plan('2026-11-30T06:31:00.000Z', [strong('s')], rate, {
        recentUnits: [t('2026-11-30T06:20:00.000Z')],
      }),
    ).toEqual({ remind: ['s'], askAgainAt: null })
    const settling = strong('s', { acceptedAt: t('2026-11-30T06:30:30.000Z') })
    expect(plan('2026-11-30T06:31:00.000Z', [settling], params({ debounceMs: 60_000 }))).toEqual({
      remind: [],
      askAgainAt: '2026-11-30T06:31:30.000Z',
    })
  })

  it('row 6: with nothing to wait for, asks again at no time', () => {
    expect(plan('2026-11-30T06:31:00.000Z', [], params())).toEqual({ remind: [], askAgainAt: null })
  })
})

describe('the strategy in effect for a recipient', () => {
  it('is the default of the beat until one is chosen, and keeps the revision and the switch time of the record', () => {
    expect(effectiveStrategy(null, 30)).toEqual({
      kind: 'notification.tiered',
      params: tieredDefaults(30),
      revision: 0,
      since: '1970-01-01T00:00:00.000Z',
    })
    const since = t('2026-12-01T00:00:00.000Z')
    expect(effectiveStrategy({ chosen: null, revision: 3, since }, null)).toEqual({
      kind: 'notification.tiered',
      params: tieredDefaults(null),
      revision: 3,
      since,
    })
    const chosen = { kind: 'demo.kind', params: { a: 1 } }
    expect(effectiveStrategy({ chosen, revision: 1, since }, 30)).toEqual({
      ...chosen,
      revision: 1,
      since,
    })
  })
})

describe('under a wake ceiling', () => {
  const HOUR = 3_600_000
  const twiceADay = {
    name: 'daily',
    schedule: { kind: 'weekly', weekdays: [0, 1, 2, 3, 4, 5, 6], times: ['09:00', '18:00'] },
    boundMs: 86_400_000,
  } as const
  const toBatch = (over: Partial<TieredParams>) =>
    params({ strong: { kind: 'batch', batch: 'beat' }, ...over })

  it('the default stretches the bound of its beat to the window, and a chosen strategy is left as it is', () => {
    const wide = { windowMs: 2 * HOUR, max: 1 }
    expect(effectiveStrategy(null, 30, wide).params).toEqual({
      ...tieredDefaults(30),
      batches: [{ name: 'beat', schedule: { kind: 'every', minutes: 30 }, boundMs: 2 * HOUR }],
    })
    expect(effectiveStrategy(null, 30, { windowMs: 600_000, max: 1 }).params).toEqual(
      tieredDefaults(30),
    )
    const chosen = { kind: 'notification.tiered', params: tieredDefaults(5) }
    const since = t('2026-12-01T00:00:00.000Z')
    expect(effectiveStrategy({ chosen, revision: 2, since }, 30, wide).params).toEqual(
      tieredDefaults(5),
    )
  })

  it('counts the most units its params can ask for in one window', () => {
    const most = (given: unknown, windowMs: number) => tieredKind.wakesWithin?.(given, windowMs)
    expect(most(tieredDefaults(30), HOUR)).toBe(Infinity)
    expect(most(toBatch({ batches: [every30] }), HOUR)).toBe(2)
    expect(most(toBatch({ batches: [every30] }), 600_000)).toBe(1)
    expect(most(toBatch({}), HOUR)).toBe(0)
    const rated = params({ rate: { windowMs: HOUR, max: 1 } })
    expect([HOUR / 2, HOUR, 2 * HOUR].map(window => most(rated, window))).toEqual([1, 1, 2])
    const daily = toBatch({ batches: [none, twiceADay] })
    expect([HOUR, 10 * HOUR, 24 * HOUR, 34 * HOUR].map(window => most(daily, window))).toEqual([
      1, 2, 2, 4,
    ])
    expect(most(toBatch({ quiet: nightly([]) }), HOUR)).toBe(1)
    expect(most(toBatch({ batches: [every30], rate: { windowMs: HOUR, max: 5 } }), HOUR)).toBe(2)
    expect(most({ not: 'params' }, HOUR)).toBe(Infinity)
  })
})

describe('whether the kind counts the wall clock of the recipient', () => {
  it('does for a weekly batch or a quiet stretch, and not for the defaults', () => {
    const weeklyBatch = {
      name: 'weekly',
      schedule: { kind: 'weekly', weekdays: [1], times: ['09:00'] },
      boundMs: 86_400_000,
    } as const
    expect(tieredKind.usesZone?.(tieredDefaults(30))).toBe(false)
    expect(tieredKind.usesZone?.(params({ batches: [none, weeklyBatch] }))).toBe(true)
    expect(tieredKind.usesZone?.(params({ quiet: nightly([]) }))).toBe(true)
    expect(tieredKind.usesZone?.({ not: 'params' })).toBe(false)
  })
})

describe('the product scenes, as the kind answers them', () => {
  const weekly = {
    name: 'weekly',
    schedule: { kind: 'weekly', weekdays: [1], times: ['09:00'] },
    boundMs: 8 * 86_400_000,
  } as const
  const digest = params({
    batches: [none, weekly],
    assign: [{ source: '行业动态', type: null, scope: null, batch: 'weekly' }],
  })
  const news = entry('news', { source: '行业动态', acceptedAt: t('2026-12-02T10:00:00.000Z') })

  it('scene 9: industry news arriving on Wednesday waits for Monday 09:00', () => {
    expect(plan('2026-12-02T12:00:00.000Z', [news], digest)).toEqual({
      remind: [],
      askAgainAt: '2026-12-07T09:00:00.000Z',
    })
    expect(plan('2026-12-07T09:00:00.000Z', [news], digest)).toEqual({
      remind: ['news'],
      askAgainAt: '2026-12-14T09:00:00.000Z',
    })
    expect(tieredKind.batchOf(digest, news)).toBe('weekly')
    expect(tieredKind.batches(digest)).toEqual([
      { name: 'beat', boundMs: 86_400_000 },
      { name: 'weekly', boundMs: 8 * 86_400_000 },
    ])
    const since = { since: t('1970-01-01T00:00:00.000Z') }
    const oneDay = [{ name: 'weekly', boundMs: 86_400_000 }]
    expect(deadlineOf({ ...news, batch: 'weekly' }, since, oneDay)).toBe('2026-12-03T10:00:00.000Z')
  })

  it('what is assigned to a batch goes with that batch even when it is strong; the rest of the strong go at once', () => {
    const urgent: PendingNotification = { ...news, id: 'urgent', level: 'strong' }
    const other = strong('other', { acceptedAt: t('2026-12-02T10:00:00.000Z') })
    expect(plan('2026-12-02T12:00:00.000Z', [urgent, other], digest)).toEqual({
      remind: ['other'],
      askAgainAt: '2026-12-07T09:00:00.000Z',
    })
    expect(plan('2026-12-07T09:00:00.000Z', [urgent], digest).remind).toEqual(['urgent'])
    expect(tieredKind.batchOf(digest, urgent)).toBe('weekly')
    const strongToBeat = { ...digest, strong: { kind: 'batch', batch: 'beat' } } as const
    expect(tieredKind.batchOf(strongToBeat, urgent)).toBe('weekly')
    expect(tieredKind.batchOf(strongToBeat, other)).toBe('beat')
  })

  it('an event type is its source and its name: the same name under another source neither breaks through nor is assigned', () => {
    const given = params({ quiet: nightly(['job-failed']) })
    const at = t('2026-11-30T23:20:00.000Z')
    const ours = strong('ours', { type: 'job-failed', acceptedAt: at })
    const theirs = strong('theirs', { source: 'other.jobs', type: 'job-failed', acceptedAt: at })
    expect(plan('2026-11-30T23:30:00.000Z', [ours, theirs], given).remind).toEqual(['ours'])
    const byType = params({
      batches: [none, weekly],
      assign: [{ source: 'demo.things', type: 'job-failed', scope: null, batch: 'weekly' }],
    })
    expect(
      [ours, theirs, entry('same-source')].map(each => tieredKind.batchOf(byType, each)),
    ).toEqual(['weekly', 'beat', 'beat'])
  })

  it('a rule with a scope takes only what the subscription of that scope brought', () => {
    const acme = { kind: 'subject', equals: 'acme' } as const
    const bySubscription = params({
      batches: [none, weekly],
      assign: [{ source: 'demo.things', type: 'changed', scope: acme, batch: 'weekly' }],
    })
    const brought = [
      entry('acme', { subscribed: acme }),
      entry('other', { subscribed: { kind: 'subject', equals: 'other' } }),
      entry('all', { subscribed: { kind: 'all' } }),
      entry('by-default'),
    ]
    expect(brought.map(each => tieredKind.batchOf(bySubscription, each))).toEqual([
      'weekly',
      'beat',
      'beat',
      'beat',
    ])
  })

  it('scene 10: at night a failed job breaks through at once, and the weak one waits for 08:00', () => {
    const given = params({ quiet: nightly(['job-failed']) })
    const weak = entry('weak', { acceptedAt: t('2026-11-30T23:10:00.000Z') })
    const failed = strong('failed', {
      type: 'job-failed',
      acceptedAt: t('2026-11-30T23:20:00.000Z'),
    })
    expect(plan('2026-11-30T23:30:00.000Z', [weak, failed], given)).toEqual({
      remind: ['failed'],
      askAgainAt: '2026-12-01T08:00:00.000Z',
    })
    expect(plan('2026-12-01T08:00:00.000Z', [weak], given)).toEqual({
      remind: ['weak'],
      askAgainAt: null,
    })
  })

  it('in a quiet stretch a breakthrough goes the way strong ones do, whatever its level; outside it goes by its level', () => {
    const given = params({ quiet: nightly(['job-failed']) })
    const failed = entry('failed', {
      type: 'job-failed',
      acceptedAt: t('2026-11-30T23:20:00.000Z'),
    })
    expect(plan('2026-11-30T23:30:00.000Z', [failed], given).remind).toEqual(['failed'])
    const byDay = entry('by-day', { type: 'job-failed', acceptedAt: t('2026-11-30T12:20:00.000Z') })
    expect(plan('2026-11-30T12:30:00.000Z', [byDay], given).remind).toEqual([])
  })

  it('scene 12: a busy agent gets no strong one until it is idle', () => {
    const given = params({ holdWhenBusy: true })
    const agent = (running: boolean) => ({ situation: { kind: 'agent', running } as const })
    expect(plan('2026-11-30T06:31:00.000Z', [strong('s')], given, agent(true)).remind).toEqual([])
    expect(plan('2026-11-30T06:31:00.000Z', [strong('s')], given, agent(false)).remind).toEqual([
      's',
    ])
  })
})

describe('reminder instants in the zone of the recipient', () => {
  const monday = params({
    batches: [
      {
        name: 'beat',
        schedule: { kind: 'weekly', weekdays: [1], times: ['09:00'] },
        boundMs: 8 * 86_400_000,
      },
    ],
  })
  const early = entry('e', { acceptedAt: t('2026-03-01T00:00:00.000Z') })

  it('takes Monday 09:00 in Shanghai as Monday 01:00 UTC', () => {
    expect(plan('2026-11-30T01:00:00.000Z', [early], monday, { zone: 'Asia/Shanghai' })).toEqual({
      remind: ['e'],
      askAgainAt: '2026-12-07T01:00:00.000Z',
    })
  })

  it('without a known zone: the default answers as in UTC, a weekly batch has no time, a quiet stretch holds all', () => {
    const unknown = { zone: null }
    const defaults = tieredDefaults(30)
    for (const now of ['2026-11-30T06:10:00.000Z', '2026-11-30T06:31:00.000Z'])
      for (const pending of [[strong('s')], [entry('w')], [strong('s'), entry('w')]])
        expect(plan(now, pending, defaults, unknown)).toEqual(plan(now, pending, defaults))
    expect(plan('2026-11-30T01:00:00.000Z', [early], monday, unknown)).toEqual({
      remind: [],
      askAgainAt: null,
    })
    const quiet = params({ quiet: nightly([]) })
    expect(plan('2026-11-30T12:00:00.000Z', [strong('s')], quiet, unknown)).toEqual({
      remind: [],
      askAgainAt: '2026-11-30T12:01:00.000Z',
    })
  })

  it('keeps 09:00 on the wall clock across the spring and the autumn switch', () => {
    const zone = { zone: 'America/New_York' }
    expect(plan('2027-03-08T14:00:00.000Z', [early], monday, zone)).toEqual({
      remind: ['e'],
      askAgainAt: '2027-03-15T13:00:00.000Z',
    })
    expect(plan('2026-10-26T13:00:00.000Z', [early], monday, zone)).toEqual({
      remind: ['e'],
      askAgainAt: '2026-11-02T14:00:00.000Z',
    })
  })
})

describe('validating the params of notification.tiered', () => {
  it('refuses a batch it names that is not there, and two batches of one name', () => {
    expect(
      tieredKind.validate(params({ strong: { kind: 'batch', batch: 'later' } }), null),
    ).toEqual({
      kind: 'refused',
      reason: 'no batch named later',
    })
    expect(
      tieredKind.validate(
        params({ assign: [{ source: 's', type: 'x', scope: null, batch: 'gone' }] }),
        null,
      ),
    ).toEqual({ kind: 'refused', reason: 'no batch named gone' })
    expect(tieredKind.validate(params({ batches: [none, none] }), null)).toEqual({
      kind: 'refused',
      reason: 'two batches have one name',
    })
    expect(tieredKind.validate(params({ batches: [none, every30] }), null)).toEqual({
      kind: 'refused',
      reason: 'two batches have one name',
    })
  })
})
