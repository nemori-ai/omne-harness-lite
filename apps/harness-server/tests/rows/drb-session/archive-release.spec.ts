// @module-tag slow
// Starts the release tree; a schedule archives each period's formal result into a member of a DRB.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bindDirectoryPath, type DrbServices, type ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleJobIdSchema,
  type ScheduleCallContext,
  type ScheduleDelivery,
  type ScheduleJobDetail,
} from '@omne-harness/schedule-contract'
import { scheduleCarriersKey, scheduleJobsKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { bodyOf, savedLoginProof, savedTenant, type CliRun } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT, WRITE } from '../goal/journey.ts'

const KIND = 'test.directory'
/** A kind for this test only: a member is a directory on this machine, with one operation that writes a new file. */
const directoryKind: ResourceKind = {
  title: 'Test directory',
  reference: 'a directory on this machine by its absolute path',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
  availability: async () => ({ state: 'ready' }),
  operations: async ref => ({
    state: 'supported',
    value: [
      {
        name: 'write',
        summary: 'write a new file in this directory',
        parameters: { type: 'object' },
        target: { tool: 'Files', command: 'write' },
        effect: 'internal',
        bind(input) {
          const { path, text } = input as { path: string; text: string }
          const bound = bindDirectoryPath(ref.identity, path)
          return bound.ok
            ? { ok: true, arguments: { path: bound.path, text, mode: 'create' } }
            : { ok: false, reason: bound.reason }
        },
      },
    ],
  }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ref => ({
    roots: [{ directory: ref.identity, scope: { read: [ref.identity], write: [ref.identity] } }],
    layer: [],
  }),
  settle: async () => ({ state: 'done' }),
}

const TRACK = {
  id: 'call-track-1',
  tool: 'Goal',
  arguments: JSON.stringify({ command: 'track', params: { deliverables: ['CHANGELOG.md'] } }),
}
const SERIES = '6f9619ff-8b86-4d01-b42d-00cf4fc964ff'

/** Every minute, at most `jobs` Jobs; each publishes in its own session and archives into the DRB's products. */
const archiving = (label: string, drb: string, jobs: number) => ({
  label,
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: jobs, excludeDates: [] },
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
        resultSeriesId: SERIES,
        attention: 'silent',
        archive: {
          kind: 'provider',
          providerRef: 'drb',
          targetRef: `${drb}:成品库.write:daily.md`,
        },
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

async function scheduled(tree: ReleaseTree, label: string, drb: string, jobs: number) {
  const file = join(dirname(tree.home), `${label}.json`)
  writeFileSync(file, JSON.stringify(archiving(label, drb, jobs)))
  const create = ['schedule', 'create', '--definition-file', file, '--create-id', label]
  return String(succeeded(await tree.cli(create))['schedule'])
}

type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

/** The master session makes the one call its last input plans; a Job session does the work of DRAFT. */
const script = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  if (at >= 0) {
    if (messages.slice(at + 1).some(message => message.role === 'assistant')) return []
    const found = /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1] ?? '{}'
    const text =
      typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
    const { tool, ...call } = JSON.parse(text) as { tool: string }
    return [{ id: `call_${String(at)}`, tool, arguments: JSON.stringify(call) }]
  }
  if (!body.includes(DRAFT.purpose) || body.includes(TRACK.id)) return []
  return body.includes(WRITE.id) ? [TRACK] : [WRITE]
})

/** A schedule an agent makes through the tool `Schedules` in a session of its own. */
async function scheduledByAgent(tree: ReleaseTree, label: string, drb: string) {
  const opened = await tree.cli(['create-session', '--definition', 'coding'])
  const session = String(succeeded(opened)['session'])
  const { binding: _b, calendarOverlay: _c, ...definition } = archiving(label, drb, 1)
  const create = { tool: 'Schedules', command: 'create', params: { definition } }
  const sent = await tree.cli([
    'send-input',
    '--session',
    session,
    '--text',
    `PLAN ${JSON.stringify(create)} END`,
  ])
  expect(sent.status, sent.stdout + sent.stderr).toBe(0)
  const entries = await pollUntil(
    `the agent of ${session} to make the schedule`,
    () => historyOf(tree, session),
    seen => seen.some(entry => entry.kind === 'run.terminal'),
  )
  const result = toolResults(entries).at(-1) ?? ''
  return String(
    (JSON.parse(result.slice(result.indexOf('\n') + 1)) as Record<string, unknown>)['schedule'],
  )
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

type Row = Readonly<{ kind: string; job: Record<string, unknown> | null }>
/** The details of the schedule's Jobs once `count` of them concluded and each delivered its archive one way or the other. */
async function delivered(tree: ReleaseTree, schedule: string, count: number) {
  const details = async (): Promise<readonly ScheduleJobDetail[]> => {
    const read = await tree.cli(['schedule', 'jobs', '--schedule', schedule])
    if (read.result?.['outcome'] !== 'succeeded') return []
    const rows = (bodyOf(read)['items'] as Row[]).filter(row => row.job !== null)
    const jobs = tree.scope.get(scheduleJobsKey)
    const all = await Promise.all(
      rows.map(row =>
        jobs?.get(ownerContext(tree), { jobId: ScheduleJobIdSchema.parse(row.job?.['job']) }),
      ),
    )
    return all.flatMap(each => (each?.kind === 'ok' ? [each.value] : []))
  }
  const settled = (detail: ScheduleJobDetail) =>
    detail.deliveries?.some(each => each.item === 'archive' && each.state !== 'pending') ?? false
  return pollUntil(
    `${String(count)} Jobs to deliver their archive`,
    details,
    found => found.filter(settled).length >= count,
  )
}
const deliveriesOf = (detail: ScheduleJobDetail) =>
  (detail.deliveries ?? []).map(each => [each.item, each.state, each.refusal])

function archiveDelivery(tree: ReleaseTree, detail: ScheduleJobDetail): ScheduleDelivery {
  const archive = detail.deliveries?.find(each => each.item === 'archive')
  const where = detail.executionWhere
  const executionRef = where?.kind === 'session' ? where.sessionRef : null
  if (archive === undefined) throw new Error('no archive delivery')
  const context = ownerContext(tree)
  return {
    owner: context.owner,
    author: { kind: 'human', actorRef: context.actor.actorRef },
    jobId: detail.job.jobId,
    scheduleId: detail.scheduleId,
    label: null,
    item: 'archive',
    carrier: { kind: 'archive', ref: 'drb' },
    target: archive.target,
    operationKey: archive.operationKey,
    outcome: 'succeeded',
    reason: null,
    executionRef,
    result: archive.result,
    content: { kind: 'job', jobId: detail.job.jobId, executionRef },
    at: archive.at,
  }
}

type Reply = Readonly<{ outcome: string; body: Record<string, unknown> }>
/** One operation of drbs/v2 as the person logged in on this machine asks it. */
function asPerson(tree: ReleaseTree, operation: string, body: unknown): Promise<Reply> {
  const text = JSON.stringify(body)
  return new Promise<Reply>((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: tree.port,
        method: 'POST',
        path: `/api/drbs/v2/${operation}`,
        headers: {
          host: `127.0.0.1:${tree.port}`,
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
          'omne-message-id': `m-${String(Math.random())}`,
        },
      },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () => resolve(JSON.parse(reply) as Reply))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

describe('S-DRB16: a schedule archives each period into the products of a DRB', () => {
  it(
    'stores each period in its own file, recalls a period asked again, once the DRB is released the archive is refused while the publication stands, and a schedule an agent made publishes and is refused its archive',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-archive-')))
      const options = {
        permission: 'bypass-permissions',
        collaboration: 'auto-drive' as const,
        script: answeringDecisions(script, () => ({ criterion: 'holds' })),
        time: fastTime(),
        rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
      }
      await onReleaseTreeRuns(options, [
        async tree => {
          putResourceKind(tree.scope, KIND, directoryKind)
          const services = tree.scope.get(drbKey) as DrbServices
          const { tenant, principal } = tree.registrar()
          const asker = { tenant: drbTenantOf(tenant)!, principal }
          const person = { kind: 'person', principal: 'erin' } as const
          const made = await services.manage.create(asker, person, {
            title: '回信',
            purpose: '每天早上整理回信',
            scope: '',
            members: [
              {
                ref: { kind: KIND, identity: directory },
                role: { name: '成品库', purpose: '成品' },
              },
            ],
            request: 'make-replies',
          })
          if (made.kind !== 'done') throw new Error(JSON.stringify(made))
          const drb = made.value.drb.id

          const first = await scheduled(tree, 'replies', drb, 2)
          const two = await delivered(tree, first, 2)
          const files = readdirSync(directory).sort()
          expect([two.map(deliveriesOf), files]).toEqual([
            [
              [
                ['publication', 'handed', null],
                ['archive', 'handed', null],
              ],
              [
                ['publication', 'handed', null],
                ['archive', 'handed', null],
              ],
            ],
            two
              .map(detail => {
                const at = detail.slot?.scheduledAt ?? ''
                return `daily-${at.slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z.md`
              })
              .sort(),
          ])
          const byDue = [...two].sort((a, b) =>
            (a.slot?.scheduledAt ?? '').localeCompare(b.slot?.scheduledAt ?? ''),
          )
          const formal = (detail: ScheduleJobDetail) => {
            const where = detail.executionWhere
            const session = where?.kind === 'session' ? where.sessionRef : ''
            return `作业 ${detail.job.jobId}\n会话：${session}\n目标：achieved\n交付物：\n- CHANGELOG.md\n`
          }
          expect(files.map(file => readFileSync(join(directory, file), 'utf8'))).toEqual(
            byDue.map(formal),
          )

          const carrier = tree.scope
            .get(scheduleCarriersKey)
            ?.delivery({ kind: 'archive', ref: 'drb' })
          const again = archiveDelivery(tree, two[0]!)
          const handedRef = two[0]!.deliveries?.find(each => each.item === 'archive')?.ref
          expect([
            await carrier?.query(again),
            await carrier?.hand(again),
            readdirSync(directory).length,
          ]).toEqual([{ kind: 'taken', ref: handedRef }, { kind: 'taken', ref: handedRef }, 2])

          const ofDrb = { tenant: savedTenant(tree.home), drb }
          const impact = await asPerson(tree, 'impact', { ...ofDrb, action: 'release' })
          const closed = await asPerson(tree, 'release', { ...ofDrb, basis: impact.body['basis'] })
          expect([impact.outcome, closed.outcome], JSON.stringify([impact, closed])).toEqual([
            'succeeded',
            'succeeded',
          ])
          const later = await scheduled(tree, 'replies-after', drb, 1)
          const [refused] = await delivered(tree, later, 1)
          expect([refused && deliveriesOf(refused), readdirSync(directory).length]).toEqual([
            [
              ['publication', 'handed', null],
              [
                'archive',
                'refused',
                'released: this DRB was released: nothing is done through it any more',
              ],
            ],
            2,
          ])

          const agents = realpathSync(mkdtempSync(join(tmpdir(), 'drb-archive-agent-')))
          const other = await services.manage.create(asker, person, {
            title: '代理的回信',
            purpose: 'agent 建的安排归档到这里',
            scope: '',
            members: [
              { ref: { kind: KIND, identity: agents }, role: { name: '成品库', purpose: '成品' } },
            ],
            request: 'make-agent-replies',
          })
          if (other.kind !== 'done') throw new Error(JSON.stringify(other))
          const byAgent = await scheduledByAgent(tree, 'replies-by-agent', other.value.drb.id)
          const [agentJob] = await delivered(tree, byAgent, 1)
          expect([agentJob && deliveriesOf(agentJob), readdirSync(agents)]).toEqual([
            [
              ['publication', 'handed', null],
              [
                'archive',
                'refused',
                'an agent made this schedule: the gate of 成品库.write is judged for the Agent action that makes the call, and no Agent action makes an archive; a person can make the schedule instead, or the Job can store it through DRB itself',
              ],
            ],
            [],
          ])
        },
      ])
    },
  )
})
