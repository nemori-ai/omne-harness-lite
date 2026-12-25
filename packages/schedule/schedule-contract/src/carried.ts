import type { ScheduleCommand } from './commands.ts'
import type { ScheduleDefinition } from './definition.ts'
import type { ScheduleWork } from './work.ts'

type NewSession = Extract<Extract<ScheduleWork, { kind: 'agent' }>['session'], { mode: 'new' }>
export const newSessionOf = (work: ScheduleWork | null): NewSession | null =>
  work?.kind === 'agent' && work.session.mode === 'new' ? work.session : null

/** The work with these marks for its new session, and with none its caller wrote: schedules keep them and hand them on, and read nothing into them. */
export function withCarried(work: ScheduleWork, marks: readonly string[]): ScheduleWork {
  const session = newSessionOf(work)
  if (session === null || work.kind !== 'agent') return work
  const { carried: _written, ...plan } = session
  const carried = [...new Set(marks)]
  return { ...work, session: { ...plan, ...(carried.length === 0 ? {} : { carried }) } }
}

/** A definition whose work carries these marks. */
export const definitionCarrying = (
  definition: ScheduleDefinition,
  marks: readonly string[],
): ScheduleDefinition =>
  definition.purpose.kind === 'execution'
    ? {
        ...definition,
        purpose: { ...definition.purpose, work: withCarried(definition.purpose.work, marks) },
      }
    : definition

/** A command without the marks: they are worked out when it is taken, so what was asked is the same whatever they are. */
export function commandAsAsked(command: ScheduleCommand): ScheduleCommand {
  if (command.action === 'replace')
    return { ...command, successor: definitionCarrying(command.successor, []) }
  if (command.action === 'reviseDraft')
    return { ...command, definition: definitionCarrying(command.definition, []) }
  if (command.action !== 'update' || command.patch.kind !== 'executionText') return command
  const { carried: _set, ...patch } = command.patch
  return { ...command, patch }
}
