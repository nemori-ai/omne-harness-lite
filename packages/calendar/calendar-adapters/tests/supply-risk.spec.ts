import { describe, expect, it } from 'vitest'
import { calendarHealthSchema, type CalendarHealth } from '@omne-harness/calendar-contract'
import { standingItemsSchema } from '@omne-harness/notification-contract'
import {
  calendarSupplyRiskBlock,
  calendarSupplySource,
  standingItemsOfRisks,
  supplyRisksOf,
} from '../src/index.ts'

function health(overrides: Partial<CalendarHealth> = {}): CalendarHealth {
  return calendarHealthSchema.parse({
    calendarId: 'jp-legal-holidays',
    observedAt: '2027-03-08T00:00:00.000Z',
    queryAvailability: 'available',
    supply: 'ok',
    horizon: 'ok',
    horizonSince:
      overrides.horizon === 'warning' || overrides.horizon === 'critical'
        ? '2027-03-05T15:00:00.000Z'
        : null,
    coverageStart: '1955-01-01',
    coverageEnd: '2027-12-31',
    knowledgeAsOf: null,
    remainingCoverageDays: 298,
    consecutiveFailures: 0,
    failingSince: overrides.supply === 'failed' ? '2027-03-01T06:00:00.000Z' : null,
    lastSuccess: null,
    pendingRuns: 0,
    sources: [],
    reasons: [],
    ...overrides,
  })
}

const kinds = (items: ReturnType<typeof supplyRisksOf>) => items.map(item => item.kind)

describe('supply risks of the calendar health (the totalisation table of design-detail A5)', () => {
  it('has no risk for an ok horizon with an ok or pending supply', () => {
    expect(supplyRisksOf([health(), health({ supply: 'pending' })])).toEqual([])
  })
  it('opens one coverage risk for a warning or critical horizon', () => {
    expect(kinds(supplyRisksOf([health({ horizon: 'warning' })]))).toEqual(['coverage-warning'])
    expect(kinds(supplyRisksOf([health({ horizon: 'critical' })]))).toEqual(['coverage-critical'])
  })
  it('does not count an unknown horizon or an unknown supply as an open risk', () => {
    expect(supplyRisksOf([health({ horizon: 'unknown', supply: 'unknown' })])).toEqual([])
  })
  it('adds a supply risk when supply failed, beside any coverage risk', () => {
    expect(
      kinds(
        supplyRisksOf([health({ horizon: 'critical', supply: 'failed', consecutiveFailures: 3 })]),
      ),
    ).toEqual(['coverage-critical', 'supply-failing'])
  })
})

describe('the supply risk block', () => {
  it('reads unknown, not empty, when health cannot be read', async () => {
    const block = calendarSupplyRiskBlock(async () => null)
    expect(await block.supply({ tenant: {} } as never)).toEqual({ kind: 'unknown' })
  })
  it('reads the risks as its value, in the shape of the standing items Notification reads', async () => {
    const block = calendarSupplyRiskBlock(async () => [health({ horizon: 'warning' })])
    const read = await block.supply({ tenant: {} } as never)
    expect(read).toMatchObject({
      kind: 'value',
      value: [
        { id: 'calendar.supply/jp-legal-holidays/coverage-warning', type: 'coverage-warning' },
      ],
    })
  })
})

describe('the title a person reads', () => {
  const titles = (items: readonly CalendarHealth[]) =>
    standingItemsOfRisks(supplyRisksOf(items)).map(item => item.title)
  it('names the calendar the way a person knows it, says what happened and what still works', () => {
    expect(titles([health({ supply: 'failed', consecutiveFailures: 0 })])).toEqual([
      '日本法定节假日：取不到官方的新安排，已有的日期照常能算',
    ])
    expect(titles([health({ supply: 'failed', consecutiveFailures: 1 })])).toEqual([
      '日本法定节假日：取不到官方的新安排，已有的日期照常能算',
    ])
    expect(titles([health({ supply: 'failed', consecutiveFailures: 3 })])).toEqual([
      '日本法定节假日：取不到官方的新安排（已连续 3 次），已有的日期照常能算',
    ])
  })
  it('says the official schedule was had and cannot be used yet, not that it cannot be had, when it was not adopted', () => {
    const unadopted = { supply: 'failed', lacks: 'adoption' } as const
    for (const consecutiveFailures of [1, 3])
      expect(titles([health({ ...unadopted, consecutiveFailures })])).toEqual([
        '日本法定节假日：这次取到了官方的安排，但还不能采用；已有的日期照常能算',
      ])
  })
  it('says another source cannot be had, not the official one, when only that one fails', () => {
    expect(titles([health({ supply: 'failed', lacks: 'other-source' })])).toEqual([
      '日本法定节假日：官方的来源连得上，另有来源取不到；已有的日期照常能算',
    ])
  })
  it('says the coverage left in days, and what goes wrong once it runs out', () => {
    expect(
      titles([
        health({ horizon: 'warning', remainingCoverageDays: 29 }),
        health({
          calendarId: 'cn-legal-holidays' as never,
          horizon: 'critical',
          remainingCoverageDays: 5,
        }),
        health({
          calendarId: 'us-federal-holidays' as never,
          horizon: 'critical',
          remainingCoverageDays: 0,
        }),
      ]),
    ).toEqual([
      '日本法定节假日：数据覆盖到 2027-12-31，还剩 29 天',
      '中国法定节假日：数据快用完了（覆盖到 2027-12-31，还剩 5 天），之后按它算的日期会答不出',
      '美国联邦假日：数据已经用完（覆盖到 2027-12-31），按它算的日期会答不出',
    ])
  })
  it('never shows the identifier, a zero count or an unknown value', () => {
    const [unshipped] = titles([
      health({
        calendarId: 'kr-holidays' as never,
        horizon: 'warning',
        coverageEnd: null,
        remainingCoverageDays: null,
      }),
    ])
    expect(unshipped).toBe('一份日历：数据快到头了')
  })
})

describe('the translation into standing items', () => {
  it('keeps one identity per calendar and cause, so a repeated read reminds once', () => {
    const first = standingItemsOfRisks(supplyRisksOf([health({ horizon: 'warning' })]))
    const later = standingItemsOfRisks(
      supplyRisksOf([
        health({
          horizon: 'warning',
          observedAt: '2027-03-09T00:00:00.000Z' as CalendarHealth['observedAt'],
        }),
      ]),
    )
    expect(first.map(item => item.id)).toEqual([
      'calendar.supply/jp-legal-holidays/coverage-warning',
    ])
    expect(later.map(item => item.id)).toEqual(first.map(item => item.id))
  })
  it('says since when a risk is open, which reading it later does not move', () => {
    const [first, later] = ['2027-03-08T00:00:00.000Z', '2027-03-08T01:00:00.000Z'].map(at =>
      supplyRisksOf([
        health({
          horizon: 'warning',
          supply: 'failed',
          observedAt: at as CalendarHealth['observedAt'],
        }),
      ]).map(risk => risk.since),
    )
    expect(first).toEqual(['2027-03-05T15:00:00.000Z', '2027-03-01T06:00:00.000Z'])
    expect(later).toEqual(first)
  })
  it('gives a critical horizon a new identity, so it reminds again', () => {
    const [warned] = standingItemsOfRisks(supplyRisksOf([health({ horizon: 'warning' })]))
    const [critical] = standingItemsOfRisks(supplyRisksOf([health({ horizon: 'critical' })]))
    expect(critical?.id).not.toBe(warned?.id)
  })
  it('produces items in the shape Notification reads, from the declared source and types', () => {
    const items = standingItemsOfRisks(
      supplyRisksOf([health({ horizon: 'critical', supply: 'failed' })]),
    )
    expect(standingItemsSchema.safeParse(items).success).toBe(true)
    const declared = calendarSupplySource.types.map(type => type.name)
    for (const item of items) {
      expect(item.source).toBe(calendarSupplySource.name)
      expect(declared).toContain(item.type)
    }
  })
  it('declares every risk type as standing on the risk block; only a critical horizon is strong for a person', () => {
    expect(
      calendarSupplySource.types.map(type => [type.name, type.kind, type.defaults.person]),
    ).toEqual([
      ['coverage-warning', { kind: 'standing', binding: 'calendar.supply-risk' }, 'weak'],
      ['coverage-critical', { kind: 'standing', binding: 'calendar.supply-risk' }, 'strong'],
      ['supply-failing', { kind: 'standing', binding: 'calendar.supply-risk' }, 'weak'],
    ])
  })
})
