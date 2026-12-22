// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { identitiesOf } from '@omne-harness/schedule-session'
import {
  scheduleCarriersKey,
  type ScheduleCarriersService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { defineRow } from '../../../src/row.ts'
import { bodyOf, type CliRun } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT, goalsOf } from '../goal/journey.ts'

const PUBLICATION: AddedRow = {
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

const IN_ITS_OWN = {
  mode: 'new',
  agentDefinitionRef: 'coding',
  modes: {
    permission: 'bypass-permissions',
    environmentAdoptionRef: 'release',
    collaboration: 'auto-drive',
  },
  workspace: null,
}

const ONE_ROUND = {
  ...DRAFT,
  exits: [
    {
      statement: '一轮没做完',
      kind: 'budget',
      limits: [{ amount: 1, unit: 'rounds' }],
      deliver: '写到哪算哪',
      counts: 'failure',
    },
  ],
}

const workOf = (instruction: unknown = ONE_ROUND, session: unknown = IN_ITS_OWN) => ({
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

const scheduleDef = (session: unknown = IN_ITS_OWN, jobLimit = 2) => ({
  label: '跨期延续检查',
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'execution',
    work: workOf(ONE_ROUND, session),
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

function fileOf(tree: ReleaseTree, name: string, content: unknown): string {
  const file = join(dirname(tree.home), name)
  writeFileSync(file, JSON.stringify(content))
  return file
}

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

type Row = Readonly<{ kind: string; job: Record<string, unknown> | null }>
async function jobsOf(tree: ReleaseTree, schedule: string): Promise<readonly Row[]> {
  const read = await tree.cli(['schedule', 'jobs', '--schedule', schedule])
  if (read.result?.['outcome'] === 'basis-unavailable') return []
  const history = succeeded(read)
  return (history['items'] as Row[]).filter(row => row.kind === 'slot' && row.job !== null)
}

function sessionOf(tree: ReleaseTree, jobId: string) {
  const text = tenantCodec.encode(tree.registrar().tenant)
  const owner = { kind: 'tenant', tenantId: text.ok ? text.value : '', ownerId: '' }
  return identitiesOf({ owner: owner as never, jobId: jobId as never })
}

describe('schedule preflight validation and cross-period unclosed continuity on the release tree', () => {
  it(
    'refuses bad Agent definitions and absent existing sessions at creation time, and carries unclosed gaps from Period 1 into Period 2 without mutating the frozen goal body',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const requests: Asked[] = []
      const chat = toolCallsByRequest(asked => {
        requests.push(asked)
        return []
      })
      await onReleaseTreeRuns(
        {
          permission: 'bypass-permissions',
          collaboration: 'auto-drive',
          addedRows: [PUBLICATION],
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
          script: answeringDecisions(chat, () => ({ criterion: 'no-evidence' })),
          time: fastTime(),
        },
        [
          async tree => {
            const badDefFile = fileOf(
              tree,
              'bad-def.json',
              scheduleDef({ ...IN_ITS_OWN, agentDefinitionRef: 'missing-agent' }, 1),
            )
            const refusedDef = await tree.cli([
              'schedule',
              'create',
              '--definition-file',
              badDefFile,
              '--create-id',
              'p-bad-def',
            ])
            expect(refusedDef.result).toMatchObject({
              outcome: 'invalid',
              body: { reason: 'the tenant has no Agent definition missing-agent' },
            })

            const badExistingFile = fileOf(
              tree,
              'bad-existing.json',
              scheduleDef({ mode: 'existing', sessionRef: 'session-nowhere' }, 1),
            )
            const refusedExisting = await tree.cli([
              'schedule',
              'create',
              '--definition-file',
              badExistingFile,
              '--create-id',
              'p-bad-existing',
            ])
            expect(refusedExisting.result).toMatchObject({
              outcome: 'invalid',
              body: { reason: 'the session does not exist' },
            })

            const okFile = fileOf(tree, 'two-periods.json', scheduleDef(IN_ITS_OWN, 2))
            const created = succeeded(
              await tree.cli([
                'schedule',
                'create',
                '--definition-file',
                okFile,
                '--create-id',
                'p-two-periods',
              ]),
            )
            const scheduleId = String(created['schedule'])
            const rows = await pollUntil(
              'two periodic Jobs to conclude',
              () => jobsOf(tree, scheduleId),
              list => list.filter(r => r.job?.['state'] === 'concluded').length >= 2,
            )
            expect(rows.length).toBeGreaterThanOrEqual(2)
            expect(requests.some(asked => asked.mentions('Prior period handover:'))).toBe(true)
            expect(requests.some(asked => asked.mentions('Outcome of prior period: exit X1'))).toBe(
              true,
            )

            const secondJobId = String(rows[0]?.job?.['job'] ?? rows[1]?.job?.['job'])
            const secondSession = sessionOf(tree, secondJobId)?.session ?? ''
            const { goals, agent } = await goalsOf(tree, secondSession)
            const secondGoal = await goals.read(agent, secondSession)
            expect(secondGoal).toMatchObject({
              kind: 'done',
              value: { body: { purpose: DRAFT.purpose } },
            })
          },
        ],
      )
    },
  )
})
