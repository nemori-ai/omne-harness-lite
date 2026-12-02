// @module-tag slow
// C804, the schedule side: a feature of the deployment no one can control is laid out by the release as one schedule of
// the system, kept across a restart, run when it is due; a tenant can neither subscribe to it nor see it.
import type { Context } from '@deepseek-ai/cordis'
import {
  ScheduleCallContextSchema,
  type ScheduleFeature,
  type ScheduleQueries,
} from '@omne-harness/schedule-contract'
import {
  placeScheduleFeature,
  scheduleProgramsKey,
  scheduleQueriesKey,
  type ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { SYSTEM_SCHEDULE_OWNER } from '../../../src/rows/schedule/index.ts'
import { originOf, protocolTransport, savedCredentials } from '../../support/protocol-clients.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const FEATURE: ScheduleFeature = {
  name: 'test.sweep',
  version: 1,
  title: '测试机械任务',
  description: '每五分钟跑一次清扫程序；由系统安排。',
  controllable: false,
  parameters: {},
  staggerWindowMs: 60_000,
  policyVersion: 'p1',
  template: () =>
    ({
      recurrence: {
        kind: 'cron',
        expression: '*/5 * * * *',
        begin: '2027-01-01T00:00:00',
        until: null,
      },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
      calendarOverlay: null,
      purpose: {
        kind: 'execution',
        work: { kind: 'program', programRef: 'sweep', input: {} },
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'parallel',
        misfire: null,
      },
    }) as unknown as ReturnType<ScheduleFeature['template']>,
}

/** Puts the feature and its program in the deployment's layer, as a platform row would. */
function sweepRow(ran: string[]): AddedRow {
  return {
    id: 'test-sweep',
    plugin: 'testSweep',
    config: {},
    definition: defineRow({
      row: 'test-sweep',
      implementation: 'contract-double',
      manifest: { provides: [], injects: [scheduleProgramsKey], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        inject: [scheduleProgramsKey],
        apply(ctx: Context) {
          const programs = ctx.get(scheduleProgramsKey) as ScheduleProgramsService
          programs.register({
            name: 'sweep',
            run: async (_input, { jobId }) => {
              ran.push(jobId)
              return { result: true }
            },
          })
          placeScheduleFeature(ctx, FEATURE)
        },
      },
    }),
  }
}

const SYSTEM = ScheduleCallContextSchema.parse({
  principalRef: 'harness-server.schedule',
  owner: SYSTEM_SCHEDULE_OWNER,
  actor: { kind: 'system', actorRef: 'harness-server.schedule' },
  authContextRef: 'harness-server.schedule',
  requestId: 'test-read',
  originatingSessionRef: null,
})

async function systemSchedules(tree: ReleaseTree) {
  const queries = tree.scope.get(scheduleQueriesKey) as ScheduleQueries
  const listed = await queries.list(SYSTEM, {
    agentRef: null,
    control: null,
    standing: null,
    createdBy: null,
    targetDeviceRef: null,
    calendarId: null,
    purpose: null,
    cursor: null,
    limit: 50,
  })
  if (listed.kind !== 'ok') throw new Error(JSON.stringify(listed))
  return listed.value.items
}
const featureOf = (view: Awaited<ReturnType<typeof systemSchedules>>[number]) =>
  view.subscription?.feature ?? ''
const shapeOf = (all: Awaited<ReturnType<typeof systemSchedules>>) =>
  [...all]
    .sort((a, b) => featureOf(a).localeCompare(featureOf(b)))
    .map(view => ({
      owner: view.owner,
      author: view.author,
      feature: view.subscription?.feature,
      version: view.subscription?.featureVersion,
      control: view.control,
    }))

type Answer = Readonly<{ outcome: string; body?: unknown }>
const tenantClient = (tree: ReleaseTree) =>
  createClient(
    scheduleProtocol,
    protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
  )

describe('the system schedule application on the release tree', () => {
  it(
    'a feature no one can control is laid out once as a schedule of the system, kept across a restart, runs when due, and stays out of reach of a tenant',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const ran: string[] = []
      const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
      time.run({ speed: 1 })
      // The release lays out DRB's idle check and settle retry too: every feature no one controls, one schedule each.
      const expected = [
        {
          owner: SYSTEM_SCHEDULE_OWNER,
          author: { kind: 'system', principalRef: 'harness-server.schedule' },
          feature: 'drb.idle-check',
          version: 1,
          control: 'active',
        },
        {
          owner: SYSTEM_SCHEDULE_OWNER,
          author: { kind: 'system', principalRef: 'harness-server.schedule' },
          feature: 'drb.settle',
          version: 1,
          control: 'active',
        },
        {
          owner: SYSTEM_SCHEDULE_OWNER,
          author: { kind: 'system', principalRef: 'harness-server.schedule' },
          feature: 'test.sweep',
          version: 1,
          control: 'active',
        },
      ]
      let first = ''
      const exitCodes = await onReleaseTreeRuns(
        {
          script: toolCallsThenText(() => []),
          time: { source: time.source, protocol: 'simulated-clock' },
          addedRows: [sweepRow(ran)],
          rowConfig: { schedule: { dispatch: { intervalMs: 2_000, gapMs: 600_000 } } },
        },
        [
          async tree => {
            const laid = await pollUntil(
              'the system schedule laid out',
              () => systemSchedules(tree),
              all => all.length >= expected.length,
            )
            expect(shapeOf(laid)).toEqual(expected)
            first = laid
              .map(view => view.scheduleId)
              .sort()
              .join(',')
          },
          async tree => {
            await new Promise(resolve => setTimeout(resolve, 3_000))
            const kept = await systemSchedules(tree)
            expect([
              shapeOf(kept),
              kept
                .map(view => view.scheduleId)
                .sort()
                .join(','),
            ]).toEqual([expected, first])

            const next = kept.find(view => featureOf(view) === 'test.sweep')!.nextOccurrence!
            time.setWall(Date.parse(next.dueAt ?? next.scheduledAt))
            await pollUntil(
              'the program to run',
              () => [...ran],
              all => all.length > 0,
            )
            await new Promise(resolve => setTimeout(resolve, 6_000))
            expect(ran.length).toBe(1)

            const client = tenantClient(tree)
            const tenant = tree.registrar().tenant
            const subscribed = (await client['subscribe-feature']({
              tenant,
              subscribeId: 'tenant-1',
              feature: 'test.sweep',
              parameters: { kind: 'object', entries: [] },
            } as never)) as Answer
            const listed = (await client['list-schedules']({
              tenant,
              control: null,
              terminal: true,
              cursor: null,
              limit: 50,
            } as never)) as Answer
            expect({ subscribed, listed: (listed.body as { items: unknown[] }).items }).toEqual({
              subscribed: { outcome: 'unsupported', body: { code: 'not_controllable' } },
              listed: [],
            })
          },
        ],
      )
      expect(exitCodes).toEqual([0, 0])
    },
  )
})
