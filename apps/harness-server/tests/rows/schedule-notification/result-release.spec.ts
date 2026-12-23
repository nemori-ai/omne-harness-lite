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
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT, WRITE } from '../goal/journey.ts'

const PERSON = { kind: 'person' } as const
const TRACK = {
  id: 'call-track-1',
  tool: 'Goal',
  arguments: JSON.stringify({ command: 'track', params: { deliverables: ['CHANGELOG.md'] } }),
}

/** Agent work in a new session, published in that session, its attention as given. */
const scheduleOf = (label: string, attention: string) => ({
  label,
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: 1, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'execution',
    work: {
      kind: 'agent',
      instruction: DRAFT,
      session: {
        mode: 'new',
        agentDefinitionRef: 'coding',
        modes: {
          permission: 'bypass-permissions',
          environmentAdoptionRef: 'release',
          collaboration: 'auto-drive',
        },
        workspace: null,
      },
      materials: [],
      returnTo: null,
      resultPolicy: {
        audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
        publication: { kind: 'provider', providerRef: 'session' },
        resultSeriesId: null,
        attention,
        archive: { kind: 'none' },
      },
    },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  },
})

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

async function scheduled(tree: ReleaseTree, label: string, attention: string): Promise<string> {
  const file = join(dirname(tree.home), `${label}.json`)
  writeFileSync(file, JSON.stringify(scheduleOf(label, attention)))
  const create = ['schedule', 'create', '--definition-file', file, '--create-id', label]
  return String(succeeded(await tree.cli(create))['schedule'])
}

const SYSTEM_SCHEDULE_FILE = `${Buffer.from('system.schedule').toString('hex')}.sqlite`

/** Rows of the tenant's schedule store; the system's has the same tables. */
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

const jobOf = (tree: ReleaseTree, schedule: string) =>
  String(
    rows(tree.storageRoot, `SELECT job_id FROM sc_jobs WHERE schedule_id = '${schedule}'`)[0]?.[
      'job_id'
    ] ?? '',
  )

/** The result events of the owner's inbox, each as the owner reads it. */
async function results(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const asOwner = {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
  const inbox = tree.scope.get(notificationInboxKey)
  const page = await inbox?.list(asOwner, {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return []
  const seen = []
  for (const entry of page.value.entries) {
    if (!entry.type.startsWith('result.')) continue
    const read = await inbox?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    const view = read?.kind === 'done' ? read.value : null
    seen.push({
      source: entry.source,
      type: entry.type,
      title: entry.title,
      level: entry.level,
      cause: entry.cause,
      subject: view?.subject ?? null,
      locator: view?.locator ?? null,
    })
  }
  return seen.toSorted((left, right) => (left.type < right.type ? -1 : 1))
}

describe('the attention of a result policy on the release tree', () => {
  it(
    'once the publication took, notify puts a named strong "result arrived, remind me" in the owner inbox, inbox a weak "result arrived", and silent nothing',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const child = toolCallsByRequest(asked =>
        !asked.mentions(DRAFT.purpose)
          ? []
          : asked.mentions(TRACK.id)
            ? []
            : asked.mentions(WRITE.id)
              ? [TRACK]
              : [WRITE],
      )
      const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
      time.run({ speed: 30 })
      const exitCodes = await onReleaseTreeRuns(
        {
          permission: 'bypass-permissions',
          collaboration: 'auto-drive',
          script: answeringDecisions(child, () => ({ criterion: 'holds' })),
          time: { source: time.source, protocol: 'simulated-clock' },
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
        },
        [
          async tree => {
            const notify = await scheduled(tree, '周报提醒', 'notify')
            const inbox = await scheduled(tree, '周报入箱', 'inbox')
            const silent = await scheduled(tree, '周报安静', 'silent')
            const published = await pollUntil(
              'the three publications taken and their events handed',
              () =>
                rows(
                  tree.storageRoot,
                  "SELECT d.job_id, d.state AS delivery, n.event, n.state AS notice FROM sc_job_deliveries d LEFT JOIN sc_job_notices n ON n.job_id = d.job_id AND n.event LIKE 'result.%' WHERE d.item = 'publication' ORDER BY d.job_id",
                ),
              seen =>
                seen.length === 3 &&
                seen.every(row => row['delivery'] === 'handed') &&
                seen.every(row => row['notice'] === null || row['notice'] === 'handed'),
            )
            const jobs = { notify: jobOf(tree, notify), inbox: jobOf(tree, inbox) }
            const silentJob = jobOf(tree, silent)
            expect(
              published
                .map(row => [row['job_id'], row['event'], row['notice']])
                .toSorted((left, right) => (String(left[0]) < String(right[0]) ? -1 : 1)),
            ).toEqual(
              [
                [jobs.notify, 'result.notify', 'handed'],
                [jobs.inbox, 'result.inbox', 'handed'],
                [silentJob, null, null],
              ].toSorted((left, right) => (String(left[0]) < String(right[0]) ? -1 : 1)),
            )
            expect(await results(tree)).toEqual([
              {
                source: 'schedule.jobs',
                type: 'result.inbox',
                title: '周报入箱 成果到了',
                level: 'weak',
                cause: { kind: 'named' },
                subject: inbox,
                locator: { kind: 'job', ref: jobs.inbox },
              },
              {
                source: 'schedule.jobs',
                type: 'result.notify',
                title: '周报提醒 成果到了',
                level: 'strong',
                cause: { kind: 'named' },
                subject: notify,
                locator: { kind: 'job', ref: jobs.notify },
              },
            ])
          },
        ],
      )
      expect(exitCodes).toEqual([0])
    },
  )
})
