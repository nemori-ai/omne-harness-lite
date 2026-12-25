import type {
  ScheduleCarrierNeed,
  ScheduleDeliveryPlan,
  ScheduleDeliveryResult,
  ScheduleInstant,
  ScheduleExecutorAcceptance,
  ScheduleJobExecutor,
  ScheduleOwner,
  SchedulePurpose,
  ScheduleWork,
  ScheduleWorkPath,
} from '@omne-harness/schedule-contract'

export function workPathOf(work: ScheduleWork): ScheduleWorkPath {
  return work.kind === 'program' ? 'program' : `agent.${work.session.mode}`
}

function workNeeds(work: ScheduleWork): ScheduleCarrierNeed[] {
  const executor = { kind: 'executor', ref: workPathOf(work) } as const
  if (work.kind === 'program') return [executor, { kind: 'program', ref: work.programRef }]
  return [executor, { kind: 'aims', ref: null }, ...deliveriesOf(work).map(plan => plan.carrier)]
}

/** The deliveries a work selects, in the order they are told: a publication, a return to the master session, an archive; program work delivers none. */
export function deliveriesOf(work: ScheduleWork): readonly ScheduleDeliveryPlan[] {
  if (work.kind === 'program') return []
  const { publication, archive } = work.resultPolicy
  const plan = (
    item: ScheduleDeliveryPlan['item'],
    ref: string | null,
    target: string | null,
  ): ScheduleDeliveryPlan => ({ item, carrier: { kind: item, ref }, target })
  return [
    ...(publication.kind === 'none'
      ? []
      : [
          plan(
            'publication',
            publication.kind === 'provider' ? publication.providerRef : null,
            null,
          ),
        ]),
    ...(work.returnTo === null ? [] : [plan('return', null, work.returnTo.targetRef)]),
    ...(archive.kind === 'none' ? [] : [plan('archive', archive.providerRef, archive.targetRef)]),
  ]
}

/** The identity of one Job's result: in a series, the series and the time its period was due, so no period overwrites another; else the Job. */
export function deliveryResultOf(
  work: ScheduleWork,
  jobId: string,
  scheduledAt: ScheduleInstant | null,
): ScheduleDeliveryResult {
  const seriesId = work.kind === 'agent' ? work.resultPolicy.resultSeriesId : null
  if (seriesId === null || scheduledAt === null) return { ref: jobId, seriesId, scheduledAt }
  return { ref: `${seriesId}:${scheduledAt}`, seriesId, scheduledAt }
}

/** Every carrier a purpose selects; the work is accepted only when each of them is here. The events of a Job wait for theirs. */
export function carriersOf(purpose: SchedulePurpose): readonly ScheduleCarrierNeed[] {
  if (purpose.kind === 'reminder') return [{ kind: 'notification', ref: null }]
  return workNeeds(purpose.work)
}

/** Whether the executor of the work's path takes it as written. No executor, or one that does not judge, takes it: dispatch answers for a missing carrier. */
export async function workAcceptance(
  executor: ScheduleJobExecutor | undefined,
  work: ScheduleWork,
  owner: ScheduleOwner,
): Promise<ScheduleExecutorAcceptance> {
  try {
    return (await executor?.accepts?.(work, owner)) ?? { kind: 'accepted' }
  } catch {
    return { kind: 'unknown', reason: 'the executor failed to judge the work' }
  }
}

/** How a missing carrier is named in the reason a schedule is blocked. */
export const needText = (need: ScheduleCarrierNeed): string =>
  need.ref === null ? need.kind : `${need.kind}:${need.ref}`
