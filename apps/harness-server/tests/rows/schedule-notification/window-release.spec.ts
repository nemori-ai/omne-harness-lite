// @module-tag slow
import { readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { bodyOf, type CliRun } from '../../r9/support.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERSON = { kind: 'person' } as const
const W1 = '2027-03-01T01:00:00.000Z'
const W2 = '2027-03-01T02:00:00.000Z'
const W3 = '2027-03-01T03:00:00.000Z'
const FIVE_MINUTES = 5 * 60_000
/** An hourly reminder with three slots: W1, W2, W3. */
const HOURLY = {
  label: '喝水',
  recurrence: {
    kind: 'cron',
    expression: '0 * * * *',
    begin: '2027-03-01T00:30:00',
    until: '2027-03-01T03:30:00',
  },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'reminder',
    content: { title: '喝水', body: '起来喝杯水' },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
}

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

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
  rows(tree.storageRoot, 'SELECT event, state FROM sc_job_notices ORDER BY job_id').map(row => [
    row['event'],
    row['state'],
  ])

type Row = Readonly<{
  kind: string
  at: string
  through?: string
  disposition?: string
  reason: string
  job?: Record<string, unknown> | null
}>

/** The history of the schedule, oldest first: each slot with how it was disposed and its Job, each missed stretch with why. */
async function history(tree: ReleaseTree, schedule: string) {
  const read = succeeded(await tree.cli(['schedule', 'jobs', '--schedule', schedule]))
  return (read['items'] as Row[])
    .map(row =>
      row.kind === 'lapse'
        ? {
            kind: row.kind,
            at: row.at,
            overW2: row.at <= W2 && W2 < String(row.through) && String(row.through) < W3,
            reason: row.reason,
          }
        : {
            kind: row.kind,
            at: row.at,
            disposition: row.disposition,
            reason: row.reason,
            job:
              row.job === null || row.job === undefined
                ? null
                : {
                    state: row.job['state'],
                    inWindow:
                      Date.parse(String(row.job['acceptedAt'])) < Date.parse(row.at) + FIVE_MINUTES,
                  },
          },
    )
    .map(row =>
      // A round in flight across the stop may see W2 past its window instead of in a stretch: either way missed, no Job.
      row.at === W2 &&
      (('overW2' in row && row.overW2 && row.reason === 'reminder-not-resent') ||
        ('disposition' in row && row.disposition === 'missed' && row.job === null))
        ? { at: W2, missed: true }
        : row,
    )
    .sort((left, right) => left.at.localeCompare(right.at))
}
async function inbox(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const asOwner = {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
  const page = await tree.scope.get(notificationInboxKey)?.list(asOwner, {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  return page.value.entries
    .filter(entry => entry.source === 'schedule.reminders')
    .map(entry => [entry.type, entry.title, entry.cause.kind])
}

describe('the admission window of a reminder, on the release tree', () => {
  it(
    'a reminder due while the service runs is accepted in its window and delivered; a slot a stop of the service passed over is missed and never sent; the next slot is on time',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
      time.run({ speed: 10 })
      const nextAt = (tree: ReleaseTree) =>
        rows(tree.storageRoot, 'SELECT next_at FROM sc_dispatch').map(row => row['next_at'])
      /** Moving the wall counts as a stop of the service; to `at` short of a slot, the clock then walks through the slot itself. */
      const moveTo = async (tree: ReleaseTree, next: string, at: number) => {
        await pollUntil(
          `${next} next`,
          () => nextAt(tree),
          seen => seen[0] === next,
        )
        time.setWall(at)
      }
      const exitCodes = await onReleaseTreeRuns(
        {
          script: toolCallsThenText(() => []),
          time: { source: time.source, protocol: 'simulated-clock' as const },
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
        },
        [
          async tree => {
            const file = join(dirname(tree.home), 'hourly.json')
            writeFileSync(file, JSON.stringify(HOURLY))
            const made = await tree.cli([
              'schedule',
              'create',
              '--definition-file',
              file,
              '--create-id',
              'hourly-1',
            ])
            const schedule = String(succeeded(made)['schedule'])
            await moveTo(tree, W1, Date.parse(W1) - 30_000)
            await pollUntil(
              'the reminder of W1 handed over',
              () => notices(tree),
              seen => seen.length === 1 && seen[0]?.[1] === 'handed',
            )
            // A stop that passes over W2, to just short of W3.
            await moveTo(tree, W2, Date.parse(W3) - 30_000)
            await pollUntil(
              'the reminder of W3 handed over',
              () => notices(tree),
              seen => seen.length === 2 && seen.every(([, state]) => state === 'handed'),
            )
            const shown = await pollUntil(
              'both Jobs concluded',
              () => history(tree, schedule),
              seen =>
                seen.filter(row => 'job' in row && row.job?.['state'] === 'concluded').length === 2,
            )
            const slot = (at: string) => ({
              kind: 'slot',
              at,
              disposition: 'acceptedReminder',
              reason: 'accepted',
              job: { state: 'concluded', inWindow: true },
            })
            expect(shown).toEqual([slot(W1), { at: W2, missed: true }, slot(W3)])
            expect(await inbox(tree)).toEqual([
              ['due', '喝水', 'named'],
              ['due', '喝水', 'named'],
            ])
          },
        ],
      )
      expect(exitCodes).toEqual([0])
    },
  )
})
