import type { Context } from '@deepseek-ai/cordis'
import type { ScheduleFeature, ScheduleProgram } from '@omne-harness/schedule-contract'
import {
  placeScheduleFeature,
  scheduleProgramsKey,
  type ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { runTimeOf } from '../entry/time.ts'
import { defineRow } from '../row.ts'

export const LAB_PROGRAMS_ROW = { id: 'lab-programs', plugin: 'labPrograms', config: {} } as const

function inputOf(input: unknown): Readonly<{ seconds: number; result: boolean }> {
  const value = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >
  const seconds =
    typeof value['seconds'] === 'number' && value['seconds'] >= 0 ? value['seconds'] : 0
  return { seconds, result: value['result'] !== false }
}

/** Sleeps the given seconds on the run's time, then says whether it left a result; a stop ends it at once. */
function sleepProgram(ctx: Context): ScheduleProgram {
  return {
    name: 'lab.sleep',
    run: (input, { signal }) =>
      new Promise((resolve, reject) => {
        const { seconds, result } = inputOf(input)
        const cancel = runTimeOf(ctx).after(seconds * 1000, () => resolve({ result }))
        signal.addEventListener('abort', () => {
          cancel()
          reject(new Error('stopped'))
        })
      }),
  }
}

/** A system feature a person or an agent can subscribe to in the lab: every five minutes it sleeps the seconds given. */
const LAB_FEATURE = {
  name: 'lab.tick',
  version: 1,
  title: '实验：定时睡一会儿',
  description: '每五分钟跑一次 lab.sleep，睡参数给的秒数。只在实验装配里有。',
  controllable: true,
  parameters: { seconds: { kind: 'number', title: '睡几秒', default: 1 } },
  staggerWindowMs: 60_000,
  policyVersion: 'lab-1',
  template: parameters =>
    ({
      recurrence: {
        kind: 'cron',
        expression: '*/5 * * * *',
        begin: '2026-01-01T00:00:00',
        until: null,
      },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
      calendarOverlay: null,
      purpose: {
        kind: 'execution',
        work: {
          kind: 'program',
          programRef: 'lab.sleep',
          input: { seconds: parameters['seconds'] },
        },
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'parallel',
        misfire: null,
      },
    }) as unknown as ReturnType<ScheduleFeature['template']>,
} satisfies ScheduleFeature

/** Only in the lab assembly: a program the schedules made there can run, and a system feature that runs it. The release registers none. */
export const labProgramsRow = defineRow({
  row: LAB_PROGRAMS_ROW.id,
  implementation: 'contract-double',
  manifest: { provides: [], injects: [scheduleProgramsKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    inject: [scheduleProgramsKey],
    apply(ctx: Context) {
      const programs = ctx.get(scheduleProgramsKey) as ScheduleProgramsService
      programs.register(sleepProgram(ctx))
      placeScheduleFeature(ctx, LAB_FEATURE)
    },
  },
})
