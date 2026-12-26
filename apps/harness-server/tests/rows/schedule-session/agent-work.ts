import type { Context } from '@deepseek-ai/cordis'
import {
  scheduleCarriersKey,
  type ScheduleCarriersService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { defineRow } from '../../../src/row.ts'
import type { AddedRow } from '../../support/release-tree.ts'
import { DRAFT } from '../goal/journey.ts'

/** A carrier of deliverables, so that agent work with a result policy is not blocked for lack of one. */
export const PUBLICATION: AddedRow = {
  id: 'probe-publication',
  plugin: 'probePublication',
  config: {},
  definition: defineRow({
    row: 'probe-publication',
    implementation: 'contract-double',
    manifest: { provides: [], injects: [scheduleCarriersKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      inject: [scheduleCarriersKey],
      apply(ctx: Context) {
        const carriers = ctx.get(scheduleCarriersKey) as ScheduleCarriersService
        carriers.register({ kind: 'publication', ref: 'probe' })
      },
    },
  }),
}

export const IN_ITS_OWN = {
  mode: 'new',
  agentDefinitionRef: 'general-purpose',
  modes: {
    permission: 'bypass-permissions',
    environmentAdoptionRef: 'release',
    collaboration: 'auto-drive',
  },
  workspace: null,
}
export const workOf = (instruction: unknown = DRAFT, session: unknown = IN_ITS_OWN) => ({
  kind: 'agent',
  instruction,
  session,
  materials: [],
  returnTo: null,
  resultPolicy: {
    audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
    publication: { kind: 'provider', providerRef: 'probe' },
    resultSeriesId: null,
    attention: 'silent',
    archive: { kind: 'none' },
  },
})

export const everyMinute = (instruction: unknown = DRAFT) => ({
  label: '每分钟写一条改动说明',
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: 1, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'execution',
    work: workOf(instruction),
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  },
})

/** The time of a run: fast enough that the first due minute comes within seconds. */
export function fastTime() {
  const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
  time.run({ speed: 30 })
  return { source: time.source, protocol: 'simulated-clock' } as const
}
