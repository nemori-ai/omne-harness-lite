// @module-tag slow
import { readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { scheduleProgramsKey } from '@omne-harness/schedule-cordis-contract/cordis'
import type { ScheduleProgramsService } from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { bodyOf, type CliRun } from '../../r9/support.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERSON = { kind: 'person' } as const
const once = {
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: 1, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
}
const FAILING = {
  ...once,
  label: '每周报表',
  purpose: {
    kind: 'execution',
    work: { kind: 'program', programRef: 'probe', input: {} },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'parallel',
    misfire: null,
  },
}
const REMINDER = {
  ...once,
  label: '交月报',
  purpose: {
    kind: 'reminder',
    content: { title: '月报', body: '交本月的月报' },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
}

/** A program that runs and leaves no final result: its Job concludes as failed. */
const PROBE: AddedRow = {
  id: 'probe-program',
  plugin: 'probeProgram',
  config: {},
  definition: defineRow({
    row: 'probe-program',
    implementation: 'contract-double',
    manifest: { provides: [], injects: [scheduleProgramsKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      inject: [scheduleProgramsKey],
      apply(ctx: Context) {
        const programs = ctx.get(scheduleProgramsKey) as ScheduleProgramsService
        programs.register({ name: 'probe', run: async () => ({ result: false }) })
      },
    },
  }),
}

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

/** The system's schedule store has the same tables; these tests read the tenant's. */
const SYSTEM_SCHEDULE_FILE = `${Buffer.from('system.schedule').toString('hex')}.sqlite`

function rows(storageRoot: string, sql: string): Record<string, unknown>[] {
  const domains = join(storageRoot, 'domains')
  const tenants = (name: string) => name.endsWith('.sqlite') && name !== SYSTEM_SCHEDULE_FILE
  for (const file of readdirSync(domains).filter(tenants)) {
    const db = new DatabaseSync(join(domains, file), { readOnly: true, timeout: 5000 })
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sc_watch'").get()
      if (has !== undefined) return db.prepare(sql).all() as Record<string, unknown>[]
    } finally {
      db.close()
    }
  }
  return []
}

const notices = (tree: ReleaseTree) =>
  rows(tree.storageRoot, 'SELECT event, state FROM sc_job_notices ORDER BY event').map(row => [
    row['event'],
    row['state'],
  ])

const jobs = (tree: ReleaseTree, schedule: string) =>
  rows(tree.storageRoot, `SELECT state, job FROM sc_jobs WHERE schedule_id = '${schedule}'`).map(
    row => [row['state'], JSON.parse(String(row['job'])).summary.body] as const,
  )

async function create(tree: ReleaseTree, definition: unknown, id: string): Promise<string> {
  const file = join(dirname(tree.home), `${id}.json`)
  writeFileSync(file, JSON.stringify(definition))
  const made = await tree.cli(['schedule', 'create', '--definition-file', file, '--create-id', id])
  return String(succeeded(made)['schedule'])
}

/** What the owner's inbox holds from the schedule sources, oldest first. */
async function inbox(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const asOwner = {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
  const inboxOf = tree.scope.get(notificationInboxKey)
  const page = await inboxOf?.list(asOwner, {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  const seen = []
  for (const entry of page.value.entries) {
    if (!entry.source.startsWith('schedule.')) continue
    const read = await inboxOf?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    const view = read?.kind === 'done' ? read.value : null
    seen.push({
      source: entry.source,
      type: entry.type,
      title: entry.title,
      level: entry.level,
      cause: entry.cause,
      subject: view?.subject ?? null,
      body: view?.body ?? null,
      locator: view?.locator ?? null,
    })
  }
  return seen
}

const options = () => {
  const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
  time.run({ speed: 60 })
  return {
    script: toolCallsThenText(() => []),
    time: { source: time.source, protocol: 'simulated-clock' as const },
    addedRows: [PROBE],
    rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
  }
}

describe('schedule as a source of notification, on the release tree', () => {
  it(
    'a Job that fails tells its events once: the owner gets the failure and the Job stays failed',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCodes = await onReleaseTreeRuns(options(), [
        async tree => {
          const schedule = await create(tree, FAILING, 'f-1')
          await pollUntil(
            'both events handed over',
            () => notices(tree),
            seen => seen.length === 2 && seen.every(([, state]) => state === 'handed'),
          )
          expect(notices(tree)).toEqual([
            ['failed', 'handed'],
            ['started', 'handed'],
          ])
          const [job] = jobs(tree, schedule)
          expect(job?.[0]).toBe('concluded')
          expect(job?.[1]).toMatchObject({ kind: 'execution', outcome: 'failed' })
          const jobId = String(
            rows(tree.storageRoot, 'SELECT job_id FROM sc_jobs')[0]?.['job_id'] ?? '',
          )
          expect(await inbox(tree)).toEqual([
            {
              source: 'schedule.jobs',
              type: 'failed',
              title: '每周报表 失败了',
              level: 'strong',
              cause: { kind: 'type-default' },
              subject: schedule,
              body: 'no-final-result',
              locator: { kind: 'job', ref: jobId },
            },
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'a reminder that comes due is in the inbox of the owner, named, and its Job concludes as delivered',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCodes = await onReleaseTreeRuns(options(), [
        async tree => {
          const schedule = await create(tree, REMINDER, 'r-1')
          await pollUntil(
            'the reminder handed over',
            () => notices(tree),
            seen => seen.some(([, state]) => state === 'handed'),
          )
          expect(notices(tree)).toEqual([['due', 'handed']])
          const [job] = jobs(tree, schedule)
          expect(job?.[0]).toBe('concluded')
          expect(job?.[1]).toMatchObject({
            kind: 'notification',
            primaryOutcome: 'durableAvailable',
          })
          const jobId = String(
            rows(tree.storageRoot, 'SELECT job_id FROM sc_jobs')[0]?.['job_id'] ?? '',
          )
          expect(await inbox(tree)).toEqual([
            {
              source: 'schedule.reminders',
              type: 'due',
              title: '月报',
              level: 'strong',
              cause: { kind: 'named' },
              subject: schedule,
              body: '交本月的月报',
              locator: { kind: 'job', ref: jobId },
            },
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'without the row the events of a Job wait and its outcome stands; with the row back they are handed over',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      let schedule = ''
      const exitCodes = await onReleaseTreeRuns(
        { ...options(), withoutRows: run => (run === 0 ? ['schedule-notification'] : []) },
        [
          async tree => {
            schedule = await create(tree, FAILING, 'w-1')
            const [job] = await pollUntil(
              'the Job concluded',
              () => jobs(tree, schedule),
              seen => seen[0]?.[0] === 'concluded',
            )
            expect(job?.[1]).toMatchObject({ kind: 'execution', outcome: 'failed' })
            expect(notices(tree)).toEqual([
              ['failed', 'pending'],
              ['started', 'pending'],
            ])
            expect(await inbox(tree)).toEqual([])
          },
          async tree => {
            await pollUntil(
              'the waiting events handed over',
              () => notices(tree),
              seen => seen.every(([, state]) => state === 'handed'),
            )
            expect(jobs(tree, schedule)[0]?.[1]).toMatchObject({ outcome: 'failed' })
            expect((await inbox(tree)).length).toBe(1)
          },
        ],
      )
      expect(exitCodes).toEqual([0, 0])
    },
  )
})
