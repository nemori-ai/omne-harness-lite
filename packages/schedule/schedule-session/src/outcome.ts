import type { AimEnd, ScheduleExecutorInspection } from '@omne-harness/schedule-contract'

type Ended = Extract<ScheduleExecutorInspection, { kind: 'ended' }>

/** The end of a Job by the end of its aim. An aim that ended well is itself the result. */
export const endOf = ({ report, reason }: AimEnd): Ended => ({
  kind: 'ended',
  report,
  result: report === 'succeeded',
  reason,
})
