import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { calendarTitleOf } from '@omne-harness/calendar'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { ScheduleInstantSchema } from '@omne-harness/schedule-contract'
import {
  scheduleCommandsKey,
  scheduleJobsKey,
  scheduleQueriesKey,
} from '@omne-harness/schedule-cordis-contract/cordis'
import type { ScheduleFaces, SchedulePrincipals } from '@omne-harness/schedule-access'
import { createScheduleAccessPlugin } from '@omne-harness/schedule-access/cordis'
import { instantTextOf } from '../../entry/time.ts'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { defineRow } from '../../row.ts'
import { personContext } from '../calendar-access/index.ts'
import { scheduleSessionSide } from '../schedule/session-side.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'

function principalsOf(ctx: Context): SchedulePrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
    contextOf: (principal, tenant, requestId) =>
      personContext(principal as unknown as ActingForTenantPrincipal, tenant, requestId),
  }
}

function facesOf(ctx: Context): ScheduleFaces | undefined {
  const commands = ctx.get(scheduleCommandsKey)
  const queries = ctx.get(scheduleQueriesKey)
  const jobs = ctx.get(scheduleJobsKey)
  return commands === undefined || queries === undefined || jobs === undefined
    ? undefined
    : { commands, queries, jobs }
}

/** Built when the row applies, so its clock is the time of this run. */
const pluginOf = (ctx: Context) =>
  createScheduleAccessPlugin({
    principals: principalsOf,
    faces: facesOf,
    requestId: randomUUID,
    clock: { now: () => ScheduleInstantSchema.parse(instantTextOf(ctx, 'schedule-access')) },
    newSessionDefaults: scope => async tenant => {
      const definition = scope.get(definitionMappingsKey)?.defaultDefinition
      return definition === undefined
        ? undefined
        : scheduleSessionSide(scope).ofDefinition?.(tenant, definition)
    },
    calendarTitleOf,
  })

export const scheduleAccessRow = defineRow({
  row: 'schedule-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'schedule-access',
    inject: [accessRegistryKey, principalIssuerKey],
    apply: (ctx: Context) => pluginOf(ctx).apply(ctx, undefined),
  },
})
