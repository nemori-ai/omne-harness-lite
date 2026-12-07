// The world the archive specs share: a DRB with a member that only keeps, schedules that archive into it, and how their Jobs are read.
import { mkdirSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleJobIdSchema,
  type ScheduleCallContext,
  type ScheduleDelivery,
  type ScheduleJobDetail,
} from '@omne-harness/schedule-contract'
import { scheduleJobsKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { bodyOf, savedLoginProof, type CliRun } from '../../r9/support.ts'
import {
  historyOf,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DRAFT, WRITE } from '../goal/journey.ts'

/** A member that only keeps: the directory `成品库` of a workspace instance registered for this test. */
export async function products(tree: ReleaseTree, root: string) {
  mkdirSync(join(root, '成品库'), { recursive: true })
  const registered = succeeded(await tree.cli(['workspace', 'register', root]))
  return {
    kind: 'workspace',
    identity: String(registered['workspace']),
    scope: { instance: String(registered['instance']), directory: '成品库', keeps: true },
  }
}

export const TRACK = {
  id: 'call-track-1',
  tool: 'Goal',
  arguments: JSON.stringify({ command: 'track', params: { deliverables: ['CHANGELOG.md'] } }),
}
export const SERIES = '6f9619ff-8b86-4d01-b42d-00cf4fc964ff'

/** Every minute, at most `jobs` Jobs; each publishes in its own session and archives into the DRB's products. */
export const archiving = (label: string, drb: string, jobs: number) => ({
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
          targetRef: `${drb}:成品库.keep:daily.md`,
        },
      },
    },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  },
})

export function fastTime() {
  const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
  time.run({ speed: 30 })
  return { source: time.source, protocol: 'simulated-clock' } as const
}

export function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}

export async function scheduled(
  tree: ReleaseTree,
  label: string,
  drb: string,
  jobs: number,
  draft = false,
) {
  const file = join(dirname(tree.home), `${label}.json`)
  writeFileSync(file, JSON.stringify(archiving(label, drb, jobs)))
  const create = ['schedule', 'create', '--definition-file', file, '--create-id', label]
  const more = draft ? ['--draft', '--reason', 'not yet'] : []
  return String(succeeded(await tree.cli([...create, ...more]))['schedule'])
}

export type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
export const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

/** The master session makes the one call its last input plans; a Job session does the work of DRAFT. */
export const script = toolCallsByRequest(body => {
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
export async function scheduledByAgent(tree: ReleaseTree, label: string, drb: string, jobs = 1) {
  const opened = await tree.cli(['create-session', '--definition', 'coding'])
  const session = String(succeeded(opened)['session'])
  const { binding: _b, calendarOverlay: _c, ...definition } = archiving(label, drb, jobs)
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
  const answered = JSON.parse(result.slice(result.indexOf('\n') + 1)) as Record<string, unknown>
  return { schedule: String(answered['schedule']), session, answered }
}

export function ownerContext(tree: ReleaseTree): ScheduleCallContext {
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

export type Row = Readonly<{ kind: string; job: Record<string, unknown> | null }>
/** The Jobs of a schedule read in full, as its owner reads them. */
export async function detailsOf(
  tree: ReleaseTree,
  schedule: string,
): Promise<readonly ScheduleJobDetail[]> {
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

const stateOf = (detail: ScheduleJobDetail, item: string) =>
  detail.deliveries?.find(each => each.item === item)?.state

/** The details of the schedule's Jobs once `count` of them delivered their archive one way or the other. */
export async function delivered(tree: ReleaseTree, schedule: string, count: number) {
  const settled = (detail: ScheduleJobDetail) =>
    (stateOf(detail, 'archive') ?? 'pending') !== 'pending'
  return pollUntil(
    `${String(count)} Jobs to deliver their archive`,
    () => detailsOf(tree, schedule),
    found => found.filter(settled).length >= count,
  )
}

/** The Jobs of the schedule that published and whose archive is in `state`, once there are `count` of them. */
export async function archivesIn(
  tree: ReleaseTree,
  schedule: string,
  state: string,
  count: number,
) {
  const there = (detail: ScheduleJobDetail) =>
    stateOf(detail, 'publication') === 'handed' && stateOf(detail, 'archive') === state
  const found = await pollUntil(
    `${String(count)} Jobs to have published with their archive ${state}`,
    () => detailsOf(tree, schedule),
    seen => seen.filter(there).length >= count,
  )
  return found.filter(there)
}
export const deliveriesOf = (detail: ScheduleJobDetail) =>
  (detail.deliveries ?? []).map(each => [each.item, each.state, each.refusal])

export function archiveDelivery(tree: ReleaseTree, detail: ScheduleJobDetail): ScheduleDelivery {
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

export type Reply = Readonly<{ outcome: string; body: Record<string, unknown> }>
/** One operation of drbs/v2 as the person logged in on this machine asks it. */
export function asPerson(tree: ReleaseTree, operation: string, body: unknown): Promise<Reply> {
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
