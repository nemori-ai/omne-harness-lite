// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleJobIdSchema,
  type ScheduleCallContext,
  type ScheduleDelivery,
  type ScheduleJobDetail,
} from '@omne-harness/schedule-contract'
import { scheduleCarriersKey, scheduleJobsKey } from '@omne-harness/schedule-cordis-contract/cordis'
import type { ScheduleCarriersService } from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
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
import { DRAFT, WRITE } from '../goal/journey.ts'

const TRACK = {
  id: 'call-track-1',
  tool: 'Goal',
  arguments: JSON.stringify({ command: 'track', params: { deliverables: ['CHANGELOG.md'] } }),
}
const child = toolCallsByRequest(asked =>
  !asked.mentions(DRAFT.purpose)
    ? []
    : asked.mentions(TRACK.id)
      ? []
      : asked.mentions(WRITE.id)
        ? [TRACK]
        : [WRITE],
)

/** One Job at the due minute in a new session, with the result policy given. */
const once = (label: string, returnTo: string | null, resultPolicy: unknown) => ({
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
      returnTo: returnTo === null ? null : { kind: 'external', targetRef: returnTo },
      resultPolicy,
    },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  },
})

/** An archive the test can make unavailable: it answers so until `ready`, then takes each delivery once. */
function shelf() {
  const state = { ready: false, unavailable: 0, taken: [] as string[] }
  const row: AddedRow = {
    id: 'test-shelf',
    plugin: 'testShelf',
    config: {},
    definition: defineRow({
      row: 'test-shelf',
      implementation: 'contract-double',
      manifest: { provides: [], injects: [scheduleCarriersKey], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        inject: [scheduleCarriersKey],
        apply(ctx: Context) {
          const carriers = ctx.get(scheduleCarriersKey) as ScheduleCarriersService
          carriers.register(
            { kind: 'archive', ref: 'shelf' },
            {
              hand: async (delivery: ScheduleDelivery) => {
                if (!state.ready) {
                  state.unavailable += 1
                  return { kind: 'unavailable' }
                }
                state.taken.push(delivery.operationKey)
                return { kind: 'taken', ref: `shelf:${delivery.jobId}` }
              },
              query: async () => ({ kind: 'absent' }),
            },
          )
        },
      },
    }),
  }
  return { state, row }
}

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

function ownerContext(tree: ReleaseTree): ScheduleCallContext {
  const { tenant } = tree.registrar()
  const text = tenantCodec.encode(tenant)
  const account = accountCodec.encode(tenant.account)
  if (!text.ok || !account.ok) throw new Error('fixture tenant')
  return {
    principalRef: 'test',
    owner: { kind: 'tenant', tenantId: text.value, ownerId: account.value },
    actor: { kind: 'human', actorRef: account.value },
    authContextRef: 'test',
    requestId: 'test',
    originatingSessionRef: null,
  }
}

async function scheduled(tree: ReleaseTree, definition: unknown, id: string): Promise<string> {
  const file = join(dirname(tree.home), `${id}.json`)
  writeFileSync(file, JSON.stringify(definition))
  const create = ['schedule', 'create', '--definition-file', file, '--create-id', id]
  return String(succeeded(await tree.cli(create))['schedule'])
}

/** The detail of the one Job of the schedule, once there is one. */
async function detailOf(tree: ReleaseTree, schedule: string): Promise<ScheduleJobDetail | null> {
  const read = await tree.cli(['schedule', 'jobs', '--schedule', schedule])
  if (read.result?.['outcome'] !== 'succeeded') return null
  const rows = bodyOf(read)['items'] as { kind: string; job: Record<string, unknown> | null }[]
  const job = rows.find(row => row.kind === 'slot' && row.job !== null)?.job?.['job']
  if (job === undefined) return null
  const got = await tree.scope
    .get(scheduleJobsKey)
    ?.get(ownerContext(tree), { jobId: ScheduleJobIdSchema.parse(job) })
  return got?.kind === 'ok' ? got.value : null
}

const outcomeOf = (detail: ScheduleJobDetail | null) =>
  detail?.job.body.kind === 'execution' ? detail.job.body.outcome : null
const deliveriesOf = (detail: ScheduleJobDetail | null) =>
  (detail?.deliveries ?? []).map(each => [each.item, each.state, each.ref])

const options = (added: readonly AddedRow[]) => {
  const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
  time.run({ speed: 30 })
  return {
    permission: 'bypass-permissions',
    collaboration: 'auto-drive' as const,
    script: answeringDecisions(child, () => ({ criterion: 'holds' })),
    time: { source: time.source, protocol: 'simulated-clock' as const },
    rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
    addedRows: added,
  }
}

describe('the results of a Job on the release tree', () => {
  it(
    'an archive that answers unavailable stays pending while the run and the publication stand; once it is back only the archive is done, once',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { state, row } = shelf()
      const exitCodes = await onReleaseTreeRuns(options([row]), [
        async tree => {
          const schedule = await scheduled(
            tree,
            once('shelved', null, {
              audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
              publication: { kind: 'provider', providerRef: 'session' },
              resultSeriesId: null,
              attention: 'silent',
              archive: { kind: 'provider', providerRef: 'shelf', targetRef: 'shelf-1' },
            }),
            'shelved',
          )
          const waiting = await pollUntil(
            'the run and the publication done, the archive answered unavailable',
            () => detailOf(tree, schedule),
            detail =>
              state.unavailable >= 1 &&
              detail?.deliveries?.some(
                each => each.item === 'publication' && each.state !== 'pending',
              ) === true,
          )
          const published = waiting?.deliveries?.find(each => each.item === 'publication')?.ref
          const session =
            waiting?.executionWhere?.kind === 'session' ? waiting.executionWhere.sessionRef : null
          expect([outcomeOf(waiting), deliveriesOf(waiting)]).toEqual([
            'succeeded',
            [
              ['publication', 'handed', published],
              ['archive', 'pending', null],
            ],
          ])
          const events = waiting?.events.map(event => event.kind)

          await pollUntil(
            'the archive asked again',
            () => state.unavailable,
            tries => tries >= 2,
          )
          state.ready = true
          const done = await pollUntil(
            'the archive done',
            () => detailOf(tree, schedule),
            detail =>
              detail?.deliveries?.some(
                each => each.item === 'archive' && each.state === 'handed',
              ) === true,
          )
          const jobId = done?.job.jobId ?? ''
          expect([
            outcomeOf(done),
            done?.executionWhere?.kind === 'session' ? done.executionWhere.sessionRef : null,
            done?.events.map(event => event.kind),
            deliveriesOf(done),
            state.taken.length,
          ]).toEqual([
            'succeeded',
            session,
            events,
            [
              ['publication', 'handed', published],
              ['archive', 'handed', `shelf:${jobId}`],
            ],
            1,
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'a Job whose audience is the master alone returns to it and publishes nothing',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCodes = await onReleaseTreeRuns(options([]), [
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const master = String(bodyOf(created)['session'])
          const schedule = await scheduled(
            tree,
            once('internal', master, {
              audience: { kind: 'masterInternal' },
              publication: { kind: 'none' },
              resultSeriesId: null,
              attention: 'silent',
              archive: { kind: 'none' },
            }),
            'internal',
          )
          const done = await pollUntil(
            'the return handed',
            () => detailOf(tree, schedule),
            detail => detail?.deliveries?.some(each => each.state !== 'pending') === true,
          )
          expect([
            outcomeOf(done),
            (done?.deliveries ?? []).map(each => [each.item, each.state]),
          ]).toEqual(['succeeded', [['return', 'handed']]])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )
})
