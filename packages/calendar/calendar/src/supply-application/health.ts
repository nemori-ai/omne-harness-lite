import { Temporal } from '@js-temporal/polyfill'
import {
  calendarHealthInputSchema,
  instantSchema,
  type CalendarCallContext,
  type CalendarHealthInput,
  type CalendarHealth,
  type CalendarQueryResult,
  type CalendarSnapshot,
  type Instant,
} from '@omne-harness/calendar-contract'
import { classifyCalendarSupplyHorizon } from '../supply/index.ts'
import type { CalendarJournalHealth, CalendarSupplyDependencies } from './ports.ts'
import type { CalendarReadResult } from '../persistence.ts'
import type { CalendarSupplyPolicy } from '../supply/types.ts'
import { authorize, authorityFailed, supplyError } from './access.ts'
import { describeFinding } from './candidate.ts'
import { unreadSource } from './materials.ts'
import { CALENDAR_SUPPLY_POLICY_VERSION, fixedPolicy } from './probes.ts'

/** The start, in the zone of the calendar, of the day `days` after the one of an instant. */
const dayStart = (policy: CalendarSupplyPolicy, at: Instant, days: number): Instant =>
  instantSchema.parse(
    Temporal.Instant.from(at)
      .toZonedDateTimeISO(policy.timezone)
      .toPlainDate()
      .add({ days })
      .toZonedDateTime(policy.timezone)
      .toInstant()
      .toString({ fractionalSecondDigits: 3 }),
  )

/** When the coverage horizon one health reports next changes class as days pass; null: it does not, or it cannot be told. */
export function calendarHorizonChangeAt(
  health: Pick<CalendarHealth, 'calendarId' | 'observedAt' | 'remainingCoverageDays'>,
): Instant | null {
  const policy = fixedPolicy(health.calendarId, CALENDAR_SUPPLY_POLICY_VERSION)
  const remaining = health.remainingCoverageDays
  if (!policy || remaining === null) return null
  const classOf = (remainingCoverageDays: number) =>
    classifyCalendarSupplyHorizon({ policy, remainingCoverageDays })
  const today = classOf(remaining)
  for (let days = 1; days <= remaining - policy.horizon.criticalFloorDays + 1; days++)
    if (classOf(remaining - days) !== today) return dayStart(policy, health.observedAt, days)
  return null
}

/** The class of the coverage one version has left, and since when a class that is a risk holds: the day the line was crossed, or the making of a version made after that. */
function horizonOf(
  policy: CalendarSupplyPolicy,
  remaining: number,
  at: Instant,
  synthesizedAt: Instant,
): Pick<CalendarHealth, 'horizon' | 'horizonSince'> {
  const classOf = (remainingCoverageDays: number) =>
    classifyCalendarSupplyHorizon({ policy, remainingCoverageDays })
  const horizon = classOf(remaining)
  if (horizon === 'ok' || horizon === 'unknown') return { horizon, horizonSince: null }
  let days = 0
  while (classOf(remaining + days + 1) === horizon) days++
  const crossedAt = dayStart(policy, at, -days)
  return { horizon, horizonSince: crossedAt > synthesizedAt ? crossedAt : synthesizedAt }
}

/** The first failure of what still fails now, the supply runs or a source; null: nothing fails. */
function failingSinceOf(state: CalendarJournalHealth): Instant | null {
  const starts = [state.failingSince, ...state.sources.map(source => source.failingSince)]
  return starts.filter(start => start !== null).toSorted()[0] ?? null
}

/** What a failing supply lacks when it is not the official schedule: that one came and was read, or can be had. */
function lackOf(
  state: CalendarJournalHealth,
  policy: CalendarSupplyPolicy,
): Pick<CalendarHealth, 'lacks'> {
  const official = policy.sources
    .filter(source => source.provenanceClass === 'firstPartyAuthority')
    .map(source => source.sourceId)
  const reached = (id: string) =>
    state.sources.some(source => source.sourceId === id && source.failingSince === null)
  const failing = state.sources.some(source => source.failingSince !== null)
  if (state.failingSince === null)
    return failing && official.every(reached) ? { lacks: 'other-source' } : {}
  const { came = [], reasons = [] } = state.lastFailed ?? {}
  const read = (id: string) =>
    came.includes(id) && !reasons.includes(describeFinding(unreadSource(id)))
  const blocked = state.sources.some(
    source => source.failingSince !== null && official.includes(source.sourceId),
  )
  return official.every(read) && !blocked ? { lacks: 'adoption' } : {}
}

function supplyStanding(
  state: CalendarJournalHealth | null,
  knownSources: boolean,
): CalendarHealth['supply'] {
  if (!state) return 'unknown'
  if (failingSinceOf(state) !== null) return 'failed'
  if (state.pendingRuns.length) return 'pending'
  return knownSources && state.lastSuccess ? 'ok' : 'unknown'
}

function coverageHealth(
  current: CalendarReadResult<CalendarSnapshot | null>,
  policy: CalendarSupplyPolicy | undefined,
  at: Instant,
) {
  const snapshot = current.kind === 'ok' ? current.value : null
  const queryAvailability: CalendarHealth['queryAvailability'] =
    current.kind !== 'ok' ? 'unavailable' : snapshot ? 'available' : 'missing'
  const remainingCoverageDays =
    snapshot && policy
      ? Temporal.PlainDate.from(snapshot.coverageEnd).since(
          Temporal.Instant.from(at).toZonedDateTimeISO(policy.timezone).toPlainDate(),
        ).days
      : null
  return {
    queryAvailability,
    reasons: current.kind === 'ok' ? [] : [`Snapshot ${current.kind}`],
    coverageStart: snapshot?.coverageStart ?? null,
    coverageEnd: snapshot?.coverageEnd ?? null,
    knowledgeAsOf: snapshot?.knowledgeAsOf ?? null,
    remainingCoverageDays,
    ...(policy && snapshot && remainingCoverageDays !== null
      ? horizonOf(policy, remainingCoverageDays, at, snapshot.synthesizedAt)
      : { horizon: 'unknown' as const, horizonSince: null }),
  }
}

function journalHealth(
  state: CalendarJournalHealth | null,
  policy: CalendarSupplyPolicy | undefined,
) {
  const knownSources = Boolean(
    policy &&
    state &&
    policy.sources.every(source => state.sources.some(item => item.sourceId === source.sourceId)),
  )
  return {
    supply: supplyStanding(state, knownSources),
    consecutiveFailures: state?.consecutiveFailures ?? 0,
    failingSince: state && failingSinceOf(state),
    ...(state && policy && lackOf(state, policy)),
    lastSuccess: state?.lastSuccess ?? null,
    pendingRuns: state?.pendingRuns.length ?? 0,
    sources: state?.sources ?? [],
    reasons: knownSources ? [] : ['Some source observations are unknown'],
  }
}

export async function supplyHealth(
  deps: CalendarSupplyDependencies,
  context: CalendarCallContext,
  input: CalendarHealthInput,
  at: Instant,
): Promise<CalendarQueryResult<CalendarHealth>> {
  if (!calendarHealthInputSchema.safeParse(input).success)
    return supplyError(context, 'invalid_input', 'Invalid health query')
  const guards = await authorize(deps, context, 'health', input.calendarId)
  if (authorityFailed(guards)) return { kind: 'error', error: guards }
  if (context.owner.kind !== 'system')
    return supplyError(context, 'forbidden', 'Supply requires system owner')
  const policy = fixedPolicy(input.calendarId, input.policyVersion)
  const [current, journal] = await Promise.all([
    deps.repository.getSnapshot({ calendarId: input.calendarId, version: { kind: 'current' } }),
    deps.journal.health({
      systemScopeRef: context.owner.systemScopeRef,
      calendarId: input.calendarId,
    }),
  ])
  const coverage = coverageHealth(current, policy, at)
  const state = journal.kind === 'ok' ? journal.value : null
  const standing = journalHealth(state, policy)
  return {
    kind: 'ok',
    value: {
      calendarId: input.calendarId,
      observedAt: at,
      ...coverage,
      ...standing,
      reasons: [
        ...(!policy ? ['Unknown fixed policy'] : []),
        ...(journal.kind === 'ok' ? [] : [`Supply journal ${journal.kind}`]),
        ...coverage.reasons,
        ...standing.reasons,
      ],
    },
  }
}
