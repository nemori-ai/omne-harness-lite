// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tenantCodec } from '@omne-harness/legal-identity'
import { identitiesOf } from '@omne-harness/schedule-session'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { bodyOf, type CliRun } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT, WRITE } from '../goal/journey.ts'

const TRACK = {
  id: 'call-track-1',
  tool: 'Goal',
  arguments: JSON.stringify({ command: 'track', params: { deliverables: ['CHANGELOG.md'] } }),
}

/** A handoff the owner's master session made: a new session does the work at the due minute and returns to the master. */
const handoff = (label: string, master: string) => ({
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
      returnTo: { kind: 'external', targetRef: master },
      resultPolicy: {
        audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
        publication: { kind: 'provider', providerRef: 'session' },
        resultSeriesId: null,
        attention: 'silent',
        archive: { kind: 'none' },
      },
    },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  },
})

function fastTime() {
  const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
  time.run({ speed: 30 })
  return { source: time.source, protocol: 'simulated-clock' } as const
}

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

async function scheduled(tree: ReleaseTree, label: string, master: string): Promise<string> {
  const file = join(dirname(tree.home), `${label}.json`)
  writeFileSync(file, JSON.stringify(handoff(label, master)))
  const create = ['schedule', 'create', '--definition-file', file, '--create-id', label]
  return String(succeeded(await tree.cli(create))['schedule'])
}

type Row = Readonly<{ kind: string; job: Record<string, unknown> | null }>
async function concluded(tree: ReleaseTree, schedule: string) {
  const rows = async (): Promise<readonly Row[]> => {
    const read = await tree.cli(['schedule', 'jobs', '--schedule', schedule])
    if (read.result?.['outcome'] === 'basis-unavailable') return []
    const items = succeeded(read)['items'] as Row[]
    return items.filter(row => row.kind === 'slot' && row.job !== null)
  }
  const done = await pollUntil('the Job of the handoff to conclude', rows, found =>
    found.some(row => row.job?.['state'] === 'concluded'),
  )
  return done.map(row => row.job ?? {})
}

const createMaster = async (tree: ReleaseTree) => {
  const created = await tree.cli(['create-session', '--definition', 'coding'])
  expect(created.status, created.stderr).toBe(0)
  return String(bodyOf(created)['session'])
}

const childOf = (tree: ReleaseTree, jobId: string) => {
  const text = tenantCodec.encode(tree.registrar().tenant)
  const owner = { kind: 'tenant', tenantId: text.ok ? text.value : '', ownerId: '' }
  return identitiesOf({ owner: owner as never, jobId: jobId as never })?.session ?? ''
}

describe('a timed handoff on the release tree', () => {
  it(
    'at the due minute a child of the master session does the work and its report is read through the Job; a master archived before then gets no child and no run, and is not replaced',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const child = toolCallsByRequest(body =>
        !body.includes(DRAFT.purpose)
          ? []
          : body.includes(TRACK.id)
            ? []
            : body.includes(WRITE.id)
              ? [TRACK]
              : [WRITE],
      )
      await onReleaseTreeRuns(
        {
          permission: 'bypass-permissions',
          collaboration: 'auto-drive',
          script: answeringDecisions(child, () => ({ criterion: 'holds' })),
          time: fastTime(),
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
        },
        [
          async tree => {
            const master = await createMaster(tree)
            const schedule = await scheduled(tree, 'weekly-handoff', master)
            const done = await concluded(tree, schedule)
            expect(done.map(job => [job['state'], job['outcome'], job['reason']])).toEqual([
              ['concluded', 'succeeded', null],
            ])
            const jobId = String(done[0]?.['job'])
            const session = childOf(tree, jobId)
            const listed = succeeded(await tree.cli(['list-sessions']))
            const sessions = listed['sessions'] as Record<string, unknown>[]
            const made = sessions.find(item => item['session'] === session)
            expect([made?.['relation'], made?.['parent'], made?.['attendance']]).toEqual([
              'child',
              master,
              'unattended',
            ])
            const shown = succeeded(await tree.cli(['schedule', 'job', '--job', jobId]))
            expect(shown['where']).toMatchObject({
              kind: 'session',
              session,
              account: { outcome: 'achieved', deliverables: ['CHANGELOG.md'] },
            })

            const archivedMaster = await createMaster(tree)
            const archived = await tree.archive(archivedMaster)
            expect('ok' in archived, JSON.stringify(archived)).toBe(true)
            const later = await scheduled(tree, 'late-handoff', archivedMaster)
            const failed = await concluded(tree, later)
            expect(failed.map(job => [job['state'], job['outcome'], job['reason']])).toEqual([
              ['concluded', 'failed', 'archived'],
            ])
            const history = await historyOf(tree, archivedMaster)
            expect(history.filter(entry => entry.kind === 'run.started')).toEqual([])
          },
        ],
      )
    },
  )
})
