import type { ScheduleDefinition } from './definition.ts'
import type { ScheduleInstant } from './values.ts'
import type { ScheduleView } from './views.ts'

/** The target a schedule archives each period into; null when it archives nowhere. */
export function scheduleArchiveTarget(definition: ScheduleDefinition): string | null {
  const { purpose } = definition
  if (purpose.kind !== 'execution' || purpose.work.kind !== 'agent') return null
  const { archive } = purpose.work.resultPolicy
  return archive.kind === 'provider' ? archive.targetRef : null
}

export type ScheduleArchiveStanding =
  | Readonly<{ kind: 'not-needed' }>
  | Readonly<{ kind: 'awaiting'; targetRef: string }>
  | Readonly<{ kind: 'confirmed'; targetRef: string; by: string; at: ScheduleInstant }>

/** Whether an archive into `targetRef` under this schedule waits for its owner. Only a schedule an agent made waits: no Agent action makes an archive, so a person decides, once, for that very target. */
export function archiveStandingFor(
  view: Pick<ScheduleView, 'author' | 'archiveConfirmation'>,
  targetRef: string | null,
): ScheduleArchiveStanding {
  if (targetRef === null || view.author.kind !== 'agent') return { kind: 'not-needed' }
  const confirmed = view.archiveConfirmation
  return confirmed?.targetRef === targetRef
    ? { kind: 'confirmed', ...confirmed }
    : { kind: 'awaiting', targetRef }
}

/** The same of the target the schedule archives into now. */
export const archiveStandingOf = (view: ScheduleView): ScheduleArchiveStanding =>
  archiveStandingFor(view, scheduleArchiveTarget(view.definition))
