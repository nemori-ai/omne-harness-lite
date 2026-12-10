// @module-tag slow
// S-DRB16 on the release tree: a schedule whose Job works in a DRB, the release that names it, and the Job after it.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { DrbServices, ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import {
  scheduleCarriersKey,
  type ScheduleCarriersService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { identitiesOf } from '@omne-harness/schedule-session'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  sqliteFiles,
  toolCallsByRequest,
  toolResults,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT } from '../goal/journey.ts'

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
        ;(ctx.get(scheduleCarriersKey) as ScheduleCarriersService).register({
          kind: 'publication',
          ref: 'probe',
        })
      },
    },
  }),
}

/** A kind for this test only: a member is a directory on this machine, and gives it as its root. */
const directoryKind: ResourceKind = {
  title: 'Test directory',
  reference: 'a test resource by its identity',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'files are worked with Files' }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ref => ({
    roots: [{ directory: ref.identity, scope: { read: [ref.identity], write: [ref.identity] } }],
    layer: [],
  }),
  settle: async () => ({ state: 'done' }),
}

/** One round for the agent: the budget exit ends each Job as a failure, so the next minute is not skipped. */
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
const everyMinute = (session: Record<string, unknown>) => ({
  label: '每天早上整理回信',
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'execution',
    work: {
      kind: 'agent',
      instruction: ONE_ROUND,
      session: {
        mode: 'new',
        agentDefinitionRef: 'coding',
        modes: {
          permission: 'bypass-permissions',
          environmentAdoptionRef: 'release',
          collaboration: 'auto-drive',
        },
        workspace: null,
        ...session,
      },
      materials: [],
      returnTo: null,
      resultPolicy: {
        audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
        publication: { kind: 'provider', providerRef: 'probe' },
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

type Reply = Readonly<{ outcome?: unknown; body?: Record<string, unknown> }>
async function created(tree: ReleaseTree, name: string, session: Record<string, unknown>) {
  const file = join(dirname(tree.home), `${name}.json`)
  writeFileSync(file, JSON.stringify(everyMinute(session)))
  return tree.cli(['schedule', 'create', '--definition-file', file, '--create-id', name])
}

type Job = Record<string, unknown>
async function jobsOf(tree: ReleaseTree, schedule: string): Promise<readonly Job[]> {
  const read = await tree.cli(['schedule', 'jobs', '--schedule', schedule])
  if (read.result?.['outcome'] !== 'succeeded') return []
  const items = ((read.result as Reply).body?.['items'] ?? []) as Readonly<{
    kind: string
    job: Job | null
  }>[]
  return items.filter(row => row.kind === 'slot' && row.job !== null).map(row => row.job ?? {})
}

function sessionOfJob(tree: ReleaseTree, jobId: string): string {
  const text = tenantCodec.encode(tree.registrar().tenant)
  const owner = { kind: 'tenant', tenantId: text.ok ? text.value : '', ownerId: '' }
  return identitiesOf({ owner: owner as never, jobId: jobId as never })?.session ?? ''
}

/** DRB as the registrar of the tree asks it, in the server's own process. */
function drbOf(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  const person = { kind: 'person', principal: 'registrar' } as const
  const done = <T>(outcome: unknown): T => {
    const answer = outcome as { kind: string; value: T }
    if (answer.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(outcome)}`)
    return answer.value
  }
  return {
    async create(directory: string, request: string) {
      const made = await services.manage.create(asker, person, {
        title: '回信',
        purpose: 'a test',
        scope: '',
        members: [
          {
            ref: { kind: 'test.directory', identity: directory },
            role: { name: 'mail', purpose: 'where the replies are' },
          },
        ],
        request,
      })
      return done<{ drb: { id: string } }>(made).drb.id
    },
    async withSchedule(schedule: string) {
      const id = await this.holding(schedule)
      const shown = done<{ members?: readonly Record<string, unknown>[] }>(
        await services.manage.show(asker, id as never),
      )
      return shown.members?.[0]
    },
    async holding(schedule: string) {
      const made = await services.manage.create(asker, person, {
        title: 'a schedule',
        purpose: 'a test',
        scope: '',
        members: [
          {
            ref: { kind: 'schedule', identity: schedule },
            role: { name: 'digest', purpose: 'the morning digest' },
          },
        ],
        request: 'with-schedule',
      })
      return done<{ drb: { id: string } }>(made).drb.id
    },
    impact: async (id: string) =>
      done<{ impact: { schedules: readonly string[] }; basis: string }>(
        await services.close.impact(asker, id as never, 'release'),
      ),
    async release(id: string, basis: string) {
      done(await services.close.release(asker, person, id as never, basis))
    },
  }
}

const TREE = {
  permission: 'bypass-permissions',
  collaboration: 'auto-drive',
  addedRows: [PUBLICATION],
  rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
} as const

type Message = Readonly<{ role: string; content: unknown }>
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

/** A session makes the one call its last input plans, and nothing else. */
const planned = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  if (messages.slice(at + 1).some(message => message.role === 'assistant')) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  const { tool, ...call } = JSON.parse(text) as { tool: string }
  return [{ id: `call_${String(at)}`, tool, arguments: JSON.stringify(call) }]
})

/** The value one planned call of a session answers: the JSON after the head line of its result. */
async function answered(tree: ReleaseTree, session: string, runs: number, plan: object) {
  const text = `PLAN ${JSON.stringify(plan)} END`
  const sent = await tree.cli(['send-input', '--session', session, '--text', text])
  expect(sent.status, sent.stdout + sent.stderr).toBe(0)
  const entries = await pollUntil(
    `${String(runs)} runs of ${session} to end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
  )
  const result = toolResults(entries).at(-1) ?? ''
  return JSON.parse(result.slice(result.indexOf('\n') + 1)) as Record<string, unknown>
}

describe('S-DRB16 a schedule whose Jobs work in a DRB, on the release tree', () => {
  it(
    'a session runs its schedule once now, pauses it, resumes it and reads it through a DRB that holds it, each with the outcome the schedule answers',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ ...TREE, script: planned }, async tree => {
        const opened = await tree.cli(['create-session', '--definition', 'coding'])
        const session = (JSON.parse(opened.stdout) as { body: { session: string } }).body.session
        const { binding: _b, calendarOverlay: _c, ...written } = everyMinute({})
        const yearly = {
          kind: 'cron',
          expression: '0 0 1 1 *',
          begin: '2027-01-01T00:00:00',
          until: null,
        }
        const definition = { ...written, recurrence: yearly }
        const create = { tool: 'Schedules', command: 'create', params: { definition } }
        const made = await answered(tree, session, 1, create)
        const schedule = String(made['schedule'])
        const drb = await drbOf(tree).holding(schedule)
        const op = (name: string, runs: number) =>
          answered(tree, session, runs, {
            tool: 'DRB',
            command: 'do',
            params: { drb, operation: `digest.${name}`, input: {}, request: name },
          }).then(answer => answer['result'] as Record<string, unknown>)
        const ran = await op('run', 2)
        const paused = await op('pause', 3)
        const resumed = await op('resume', 4)
        const shown = await op('show', 5)
        const job = (await tree.cli(['schedule', 'jobs'])).result as Reply
        const of = (value: Record<string, unknown>) => [
          value['schedule'],
          value['control'],
          value['revision'],
        ]
        expect({
          ran: [ran['state'], ran['schedule'], ran['work']],
          paused: of(paused),
          resumed: of(resumed),
          shown: [...of(shown), (shown['definition'] as { label?: unknown }).label],
          direct: (
            (job.body?.['items'] ?? []) as readonly Record<string, Record<string, unknown>>[]
          ).map(row => [row['kind'], row['job']?.['job'], row['job']?.['origin']]),
        }).toEqual({
          ran: ['accepted', null, definition.purpose.work],
          paused: [schedule, 'paused', 2],
          resumed: [schedule, 'active', 3],
          shown: [schedule, 'active', 3, '每天早上整理回信'],
          direct: [['direct', ran['job'], 'agent']],
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'its Job session works in the directory of the DRB; the release names the schedule; after it the next Job is blocked saying the DRB was released, and no other resource is taken',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = join(realpathSync(mkdtempSync(join(tmpdir(), 'drb-schedule-'))), 'mail')
      mkdirSync(directory)
      const script = toolCallsByRequest(() => [])
      const options = { ...TREE, script, time: fastTime() }
      const told = { extraHistoryKinds: ['message.system_reminder'] }
      await onReleaseTreeRuns({ ...options, ...told }, [
        async tree => {
          putResourceKind(tree.scope, 'test.directory', directoryKind)
          const drb = drbOf(tree)
          const id = await drb.create(directory, 'mail')
          const both = await created(tree, 'both', {
            workspace: { workspaceRef: 'w', instanceRef: 'i', basisRef: 'b' },
            drbRef: id,
          })
          expect(both.result?.['outcome']).toBe('invalid')
          const unknownDrb = await created(tree, 'nowhere', { drbRef: 'drb_nowhere' })
          expect((unknownDrb.result as Reply).body?.['reason']).toBe('no DRB drb_nowhere is found')
          const made = await created(tree, 'in-drb', { drbRef: id })
          expect(made.result?.['outcome'], made.stdout + made.stderr).toBe('succeeded')
          const schedule = String((made.result as Reply).body?.['schedule'])

          const first = await pollUntil(
            'the first Job to conclude',
            () => jobsOf(tree, schedule),
            jobs => jobs.some(job => job['state'] === 'concluded'),
          )
          // Under load the fast simulated clock may have accepted the next Job already; the first that concluded is the one read.
          const ended = first.filter(job => job['state'] === 'concluded')
          expect(ended.map(job => [job['state'], job['outcome'], job['reason']])).toEqual([
            ['concluded', 'failed', 'judge-unavailable'],
          ])
          const session = sessionOfJob(tree, String(ended[0]?.['job']))
          const told = (await historyOf(tree, session))
            .filter(entry => entry.kind === 'message.system_reminder')
            .map(entry => JSON.stringify(entry.payload))
            .filter(text => text.includes('session.working-directory'))
          expect(told).toHaveLength(1)
          for (const piece of [
            '"state":"drb"',
            `"drb":"${id}"`,
            `"directory":${JSON.stringify(directory)}`,
          ])
            expect(told[0]).toContain(JSON.stringify(piece).slice(1, -1))

          const impact = await drb.impact(id)
          expect(impact.impact.schedules).toEqual([schedule])
          await drb.release(id, impact.basis)

          const blocked = await pollUntil(
            'a Job after the release to be blocked',
            () => jobsOf(tree, schedule),
            jobs => jobs.some(job => job['state'] === 'blocked'),
          )
          expect(
            blocked
              .filter(job => job['state'] === 'blocked')
              .map(job => [job['state'], job['reason']]),
          ).toEqual([['blocked', `the DRB ${id} was released`]])

          const member = await drb.withSchedule(schedule)
          const scope = { kind: 'subject', equals: schedule }
          const types = ['started', 'succeeded', 'failed', 'cancelled', 'blocked']
          expect({
            availability: member?.['availability'],
            operations: ((member?.['operations'] ?? []) as readonly { name: string }[]).map(
              each => each.name,
            ),
            changes: member?.['changes'],
          }).toEqual({
            availability: { state: 'ready' },
            operations: ['run', 'pause', 'resume', 'show'],
            changes: {
              state: 'observable',
              source: 'schedule.jobs',
              filter: { scope },
              subscriptions: [...types, 'result.notify', 'result.inbox'].map(type => ({
                type,
                scope,
              })),
              standing: { state: 'watching' },
            },
          })
        },
      ])
    },
  )

  it(
    'a schedule saved before there was a DRB column is read and runs as before once the migration adds it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const script = toolCallsByRequest(() => [])
      // The store as the release before this column left it: no column, no index, no ledger row, another version.
      const reverted: string[] = []
      const asBefore = async (run: number, storageRoot: string) => {
        if (run !== 1) return
        for (const file of sqliteFiles(storageRoot)) {
          const db = new DatabaseSync(file)
          const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sc_schedules'").get()
          if (has !== undefined)
            db.exec(
              "DROP INDEX sc_schedules_drb; ALTER TABLE sc_schedules DROP COLUMN drb_ref; DELETE FROM _sql_migration WHERE id = 'schedule-drb-1'; UPDATE _sql_registration SET combination_version = 'harness-schedule/before-drb' WHERE combination_version LIKE 'harness-schedule/%'",
            )
          if (has !== undefined) reverted.push(file)
          db.close()
        }
      }
      let schedule = ''
      await onReleaseTreeRuns({ ...TREE, script, time: fastTime(), beforeRun: asBefore }, [
        async tree => {
          const made = await created(tree, 'old', {})
          expect(made.result?.['outcome'], made.stdout + made.stderr).toBe('succeeded')
          schedule = String((made.result as Reply).body?.['schedule'])
        },
        async tree => {
          // The schedule stores of the tenant and the system were put back, and the migration added the column again.
          expect(reverted.length).toBeGreaterThan(0)
          // The system's store is opened when the row lays out its features, after the tree is up: wait for its migration.
          const columnsOf = (file: string) => {
            const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
            const columns = db.prepare('PRAGMA table_info(sc_schedules)').all()
            db.close()
            return columns.map(column => String(column['name']))
          }
          const migrated = await pollUntil(
            'every schedule store to have the DRB column again',
            async () => reverted.map(file => columnsOf(file).includes('drb_ref')),
            all => all.every(Boolean),
          )
          expect(migrated).toEqual(reverted.map(() => true))
          const shown = await tree.cli(['schedule', 'show', '--schedule', schedule])
          expect(shown.result?.['outcome'], shown.stdout + shown.stderr).toBe('succeeded')
          const jobs = await pollUntil(
            'a Job of the old schedule to conclude',
            () => jobsOf(tree, schedule),
            seen => seen.some(job => job['state'] === 'concluded'),
          )
          expect(
            jobs
              .filter(job => job['state'] === 'concluded')
              .map(job => [job['outcome'], job['reason']]),
          ).toEqual([['failed', 'judge-unavailable']])
        },
      ])
    },
  )
})
