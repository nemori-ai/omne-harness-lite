import {
  newSessionOf,
  ScheduleDefinitionSchema,
  withCarried,
  type ScheduleCommand,
  type ScheduleDefinition,
  type ScheduleWork,
} from '@omne-harness/schedule-contract'
import type { ManagementRequest, ScheduleRecord } from './types.ts'

export function patchScheduleDefinition(
  definition: ScheduleDefinition,
  patch: Extract<ScheduleCommand, { action: 'update' }>['patch'],
): ScheduleDefinition | null {
  const purpose = definition.purpose
  switch (patch.kind) {
    case 'label':
      return { ...definition, label: patch.label }
    case 'executionText':
      if (purpose.kind !== 'execution' || purpose.work.kind !== 'agent') return null
      return {
        ...definition,
        label: patch.label ?? definition.label,
        purpose: {
          ...purpose,
          work: withCarried(
            { ...purpose.work, instruction: patch.instruction },
            patch.carried ?? newSessionOf(purpose.work)?.carried ?? [],
          ),
        },
      }
    case 'reminderContent':
      if (purpose.kind !== 'reminder') return null
      return {
        ...definition,
        label: patch.label ?? definition.label,
        purpose: { ...purpose, content: patch.content },
      }
  }
}

export function requestedDefinition(
  request: ManagementRequest,
  current: ScheduleRecord | null,
): ScheduleDefinition | null {
  if (request.kind === 'create') return request.input.definition
  switch (request.input.action) {
    case 'replace':
      return request.input.successor
    case 'reviseDraft':
      return request.input.definition
    case 'promote':
      return current?.view.definition ?? null
    default:
      return null
  }
}

/** The work a request saves, changes or lets run again; null when it carries none, or the request only quiets it. */
export function workLetRun(
  request: ManagementRequest,
  current: ScheduleRecord | null,
): ScheduleWork | null {
  const resumed = request.kind === 'execute' && ['update', 'resume'].includes(request.input.action)
  const definition = resumed ? current?.view.definition : requestedDefinition(request, current)
  return definition?.purpose.kind === 'execution' ? definition.purpose.work : null
}

/** The work a request would leave to be carried out, when the request writes or activates one. */
export function requestedWork(
  request: ManagementRequest,
  current: ScheduleRecord | null,
): ScheduleWork | null {
  const edited =
    request.kind === 'execute' &&
    request.input.action === 'update' &&
    request.input.patch.kind === 'executionText' &&
    current !== null
      ? patchScheduleDefinition(current.view.definition, request.input.patch)
      : null
  const purpose = (edited ?? requestedDefinition(request, current))?.purpose
  return purpose?.kind === 'execution' ? purpose.work : null
}

export function timeIntent(definition: ScheduleDefinition) {
  return {
    recurrence: definition.recurrence,
    limits: definition.limits,
    binding: definition.binding,
    calendarOverlay: definition.calendarOverlay,
  }
}

export function validPatchedDefinition(definition: ScheduleDefinition) {
  return ScheduleDefinitionSchema.safeParse(definition)
}
