import { calendarTitleOf } from '@omne-harness/calendar'
import type { CalendarHealth } from '@omne-harness/calendar-contract'
import {
  eventTypeNameSchema,
  sourceNameSchema,
  standingItemsSchema,
  type EventTypeDeclaration,
  type SourceDeclaration,
  type StandingItem,
} from '@omne-harness/notification-contract'
import type { StaticBlock, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'

export const CALENDAR_SUPPLY_RISK_KEY = 'calendar.supply-risk'

export type CalendarRiskKind = 'coverage-warning' | 'coverage-critical' | 'supply-failing'
export type CalendarSupplyRisk = Readonly<{
  calendarId: string
  kind: CalendarRiskKind
  since: string
  detail: string
}>

declare module '@omne-harness/runtime-context-contract' {
  interface ContextBlocks {
    'calendar.supply-risk': readonly StandingItem[]
  }
}

const KINDS: readonly CalendarRiskKind[] = [
  'coverage-warning',
  'coverage-critical',
  'supply-failing',
]

const nameOf = (calendarId: string): string => calendarTitleOf(calendarId) ?? '一份日历'

function coverageText(item: CalendarHealth): string {
  const end = item.coverageEnd === null ? '' : `覆盖到 ${item.coverageEnd}`
  const left = item.remainingCoverageDays
  if (left === 0) return `数据已经用完${end === '' ? '' : `（${end}）`}，按它算的日期会答不出`
  const days = left === null ? '' : `还剩 ${left} 天`
  const span = [end, days].filter(part => part !== '').join('，')
  return item.horizon === 'critical'
    ? `数据快用完了${span === '' ? '' : `（${span}）`}，之后按它算的日期会答不出`
    : `数据${span === '' ? '快到头了' : span}`
}

function failingText(item: CalendarHealth): string {
  if (item.lacks === 'adoption') return '这次取到了官方的安排，但还不能采用；已有的日期照常能算'
  if (item.lacks === 'other-source') return '官方的来源连得上，另有来源取不到；已有的日期照常能算'
  const times = item.consecutiveFailures > 1 ? `（已连续 ${item.consecutiveFailures} 次）` : ''
  return `取不到官方的新安排${times}，已有的日期照常能算`
}

/** The risks open now: a warning or critical horizon, and a failing supply. Unknown is not a risk. */
export function supplyRisksOf(health: readonly CalendarHealth[]): readonly CalendarSupplyRisk[] {
  return health.flatMap(item => {
    const risks: CalendarSupplyRisk[] = []
    if (item.horizonSince !== null)
      risks.push({
        calendarId: item.calendarId,
        kind: item.horizon === 'critical' ? 'coverage-critical' : 'coverage-warning',
        since: item.horizonSince,
        detail: coverageText(item),
      })
    if (item.failingSince !== null)
      risks.push({
        calendarId: item.calendarId,
        kind: 'supply-failing',
        since: item.failingSince,
        detail: failingText(item),
      })
    return risks
  })
}

export const calendarSupplyRiskDescriptor = Object.freeze({
  key: CALENDAR_SUPPLY_RISK_KEY,
  kind: 'supplied',
  // The same schema as Notification's need: a block bound without translation must have the need's shape.
  schema: standingItemsSchema,
  consumers: ['coordinator'],
  required: true,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'per-read',
  recovery: 'reread',
} satisfies SuppliedBlockDescriptor<typeof CALENDAR_SUPPLY_RISK_KEY, readonly StandingItem[]>)

// Health is system-wide, so every tenant reads the same risks; null from `read`: not known now.
export function calendarSupplyRiskBlock(
  read: () => Promise<readonly CalendarHealth[] | null>,
): StaticBlock {
  return Object.freeze({
    declaration: calendarSupplyRiskDescriptor,
    supply: async () => {
      const health = await read()
      return health === null
        ? ({ kind: 'unknown' } as const)
        : ({ kind: 'value', value: standingItemsOfRisks(supplyRisksOf(health)) } as const)
    },
  })
}

const SOURCE = sourceNameSchema.parse('calendar.supply')
const LABELS: Record<CalendarRiskKind, Readonly<{ label: string; description: string }>> = {
  'coverage-warning': {
    label: '日历覆盖快用完了',
    description: '一份日历的数据覆盖到了警告线：再过一段时间，按它算工作日会答依据不足。',
  },
  'coverage-critical': {
    label: '日历覆盖即将耗尽',
    description: '一份日历的数据覆盖到了严重线：按它算的日期很快会答依据不足，发行也会被拦下。',
  },
  'supply-failing': {
    label: '日历供应失败',
    description: '一份日历跟进官方来源时连续失败：旧数据照常可查，新的修订进不来。',
  },
}

function riskType(kind: CalendarRiskKind): EventTypeDeclaration {
  return {
    name: eventTypeNameSchema.parse(kind),
    ...LABELS[kind],
    kind: { kind: 'standing', binding: CALENDAR_SUPPLY_RISK_KEY },
    subject: { presence: 'required', hint: '哪一份日历' },
    subscribable: ['person', 'agent'],
    nameable: [],
    defaults: { person: kind === 'coverage-critical' ? 'strong' : 'weak', agent: 'off' },
    external: false,
  }
}

/** The calendar as a source of notification: three standing types, all bound to the risk block. */
export const calendarSupplySource: SourceDeclaration = Object.freeze({
  name: SOURCE,
  label: '日历供应',
  types: KINDS.map(riskType),
})

export function standingItemsOfRisks(
  risks: readonly CalendarSupplyRisk[],
): readonly StandingItem[] {
  return standingItemsSchema.parse(
    risks.map(risk => ({
      id: `${SOURCE}/${risk.calendarId}/${risk.kind}`,
      source: SOURCE,
      type: risk.kind,
      subject: risk.calendarId,
      title: `${nameOf(risk.calendarId)}：${risk.detail}`.slice(0, 200),
      locator: { kind: 'calendar', ref: risk.calendarId },
      since: risk.since,
    })),
  )
}
