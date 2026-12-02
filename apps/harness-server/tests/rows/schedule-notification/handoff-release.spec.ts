// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { scheduleCarriersKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { identitiesOf } from '@omne-harness/schedule-session'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { createStandingItemsReader } from '../../../src/rows/notification/standing.ts'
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

/** What the inbox of the agent of a session holds, as that agent reads it, each notification in full. */
async function agentInbox(tree: ReleaseTree, session: string) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const recipient = { kind: 'agent', ref: session } as const
  const asAgent = {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'agent', recipient },
  } as const
  const inbox = tree.scope.get(notificationInboxKey)
  const page = await inbox?.list(asAgent, { recipient, filter: 'all', after: null, limit: 50 })
  const entries = page?.kind === 'done' ? page.value.entries : []
  const read = await Promise.all(
    entries.map(entry => inbox?.read(asAgent, { recipient, identity: entry.identity })),
  )
  return read.flatMap(view => (view?.kind === 'done' ? [view.value] : []))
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

/** What needs the owner, from notification: the standing items of the tenant. */
function standingOf(tree: ReleaseTree) {
  const { tenant } = tree.registrar()
  const principal = tenantScopeIssuerOf(tree.env)(tenant)
  const text = tenantCodec.encode(tenant)
  if (principal === undefined || !text.ok) throw new Error('fixture: the tenant-level scope')
  const reader = createStandingItemsReader<unknown>({
    scope: () => tree.scope.get(runtimeContextTenantScopeKey),
    principal: async () => principal,
  })
  return async () => {
    const read = await reader.read(tenantIdSchema.parse(text.value))
    return read.kind === 'ok'
      ? read.items
          .filter(item => item.source === 'notification.system')
          .map(item => [item.type, item.title])
      : read.kind
  }
}

describe('a timed handoff on the release tree', () => {
  it(
    'at the due minute a child of the master session does the work; the master agent gets one named return pointing at the report; a master archived before then is not replaced, and the return stays in its inbox',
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
            const returned = await pollUntil(
              'the return in the inbox of the master agent',
              () => agentInbox(tree, master),
              entries => entries.length > 0,
            )
            expect(
              returned.map(view => [
                view.source,
                view.type,
                view.identity.eventId,
                view.cause.kind,
                view.locator,
                view.body,
              ]),
            ).toEqual([
              [
                'schedule.handoffs',
                'report',
                `${jobId}:return`,
                'named',
                { kind: 'job', ref: jobId },
                `作业：${jobId}\n会话：${session}`,
              ],
            ])
            const shown = succeeded(await tree.cli(['schedule', 'job', '--job', jobId]))
            expect(shown['where']).toMatchObject({
              kind: 'session',
              session,
              account: { outcome: 'achieved', deliverables: ['CHANGELOG.md'] },
            })
            await pollUntil(
              'the master agent woken by the return',
              () => historyOf(tree, master),
              entries => entries.some(entry => entry.kind === 'run.started'),
            )

            const archivedMaster = await createMaster(tree)
            const archived = await tree.archive(archivedMaster)
            expect('ok' in archived, JSON.stringify(archived)).toBe(true)
            const later = await scheduled(tree, 'late-handoff', archivedMaster)
            const failed = await concluded(tree, later)
            expect(failed.map(job => [job['state'], job['outcome'], job['reason']])).toEqual([
              ['concluded', 'failed', 'archived'],
            ])
            const kept = await pollUntil(
              'the return to the archived master kept in its inbox',
              () => agentInbox(tree, archivedMaster),
              entries => entries.length > 0,
            )
            expect(kept.map(entry => [entry.source, entry.type])).toEqual([
              ['schedule.handoffs', 'report'],
            ])
            const history = await historyOf(tree, archivedMaster)
            expect(history.filter(entry => entry.kind === 'run.started')).toEqual([])
            const once = await agentInbox(tree, master)
            expect(once.map(view => view.identity.eventId)).toEqual([`${jobId}:return`])

            // A return named to a session that is not of this tenant is refused, and nothing reaches it.
            const elsewhere = `ses_${'f'.repeat(60)}`
            const carrier = tree.scope
              .get(scheduleCarriersKey)
              ?.delivery({ kind: 'return', ref: null })
            const text = tenantCodec.encode(tree.registrar().tenant)
            const sent = await carrier?.hand({
              owner: { kind: 'tenant', tenantId: text.ok ? text.value : '', ownerId: 'o' } as never,
              author: null,
              jobId: jobId as never,
              scheduleId: null,
              label: null,
              item: 'return',
              carrier: { kind: 'return', ref: null },
              target: elsewhere,
              operationKey: `${jobId}:return-elsewhere`,
              outcome: 'succeeded',
              reason: null,
              executionRef: session,
              result: { ref: jobId, seriesId: null, scheduledAt: null },
              content: { kind: 'job', jobId: jobId as never, executionRef: session },
              at: new Date().toISOString() as never,
            })
            expect(sent).toEqual({ kind: 'refused', reason: 'recipient-not-admissible' })
            expect(await agentInbox(tree, elsewhere)).toEqual([])
          },
        ],
      )
    },
  )

  it(
    'the return to a master archived before it: the delivery is blocked, the return stays in its inbox, the owner sees it among what needs them, and no other session gets it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await onReleaseTreeRuns(
        {
          permission: 'bypass-permissions',
          collaboration: 'auto-drive',
          script: answeringDecisions(
            toolCallsByRequest(() => []),
            () => ({ criterion: 'holds' }),
          ),
          time: fastTime(),
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
        },
        [
          async tree => {
            const standing = standingOf(tree)
            const master = await createMaster(tree)
            const other = await createMaster(tree)
            expect('ok' in (await tree.archive(master))).toBe(true)
            expect(await standing()).toEqual([])
            const schedule = await scheduled(tree, 'blocked-handoff', master)
            const done = await concluded(tree, schedule)
            const jobId = String(done[0]?.['job'])
            const kept = await pollUntil(
              'the return kept in the inbox of the archived master',
              () => agentInbox(tree, master),
              entries => entries.length > 0,
            )
            expect(kept.map(view => [view.source, view.identity.eventId, view.cause.kind])).toEqual(
              [['schedule.handoffs', `${jobId}:return`, 'named']],
            )
            expect(
              await pollUntil(
                'the blocked delivery among what needs the owner',
                standing,
                items => Array.isArray(items) && items.length > 0,
              ),
            ).toEqual([['delivery-blocked', '通知推不到「会话输入」']])
            expect((await historyOf(tree, master)).filter(e => e.kind === 'run.started')).toEqual(
              [],
            )
            expect(await agentInbox(tree, other)).toEqual([])
            expect((await historyOf(tree, other)).filter(e => e.kind === 'run.started')).toEqual([])
          },
        ],
      )
    },
  )
})
