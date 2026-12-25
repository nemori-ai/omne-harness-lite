import { Service, type Context } from '@deepseek-ai/cordis'
import { declare, deployment, list, type Contract } from '@omne-harness/dynamis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'

/** The extension point `work-unit.tenant-jobs`: the work of one tenant that runs on one process of the deployment. */
export const TENANT_JOBS_POINT = 'work-unit.tenant-jobs'

export type TenantJob = Readonly<{
  key: string
  /** Starts this job for one tenant on the process that holds the tenant unit; what it returns stops it. */
  start(tenant: TenantId): () => void | Promise<void>
}>

const TENANT_JOB_EXAMPLE = [
  '{"point":"work-unit.tenant-jobs","key":"media-sweep","module":"job.js","export":"job"}',
  'job.js:',
  'export function job() {',
  '  return {',
  '    key: "media-sweep",',
  '    start: tenant => {',
  '      const timer = setInterval(() => void sweepMediaOf(tenant), 60000)',
  '      return () => clearInterval(timer)',
  '    },',
  '  }',
  '}',
].join('\n')

export const tenantJobsContract: Contract = Object.freeze({
  name: TENANT_JOBS_POINT,
  title: '租户作业',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the job key',
  gives:
    'on the process that holds the tenant unit, from holding it until the hold ends: the start of one job for one tenant',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ key: 'string', start: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one job run for each tenant',
      fields: Object.freeze({
        key: Object.freeze({ shape: Object.freeze({ kind: 'text' }), says: 'the job key' }),
        start: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: Object.freeze([
              Object.freeze({ name: 'tenant', shape: Object.freeze({ kind: 'json' }) }),
            ]),
            gives: Object.freeze({
              kind: 'function',
              takes: Object.freeze([]),
              gives: Object.freeze({ kind: 'json' }),
            }),
          }),
          says: 'starts this job for one tenant and returns its stop function',
        }),
      }),
    } as const),
  }),
  scopes: Object.freeze({
    only: 'deployment',
    why: 'one-per-process',
    note: 'A tenant job runs in the process that holds the tenant unit across every tenant of the deployment; a tenant uses schedules for recurring work.',
  } as const),
  trial:
    'It is put by the deployment; the row log tells when it ran for each tenant and how it ended.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a key with two declarations is no job anywhere and runs for no tenant; a start that throws is reported and tried again at a later beat',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The jobs of one tenant that must run once for the whole deployment: the tenant unit decides which process runs them, and a job runs only while that process holds the unit.',
  example: TENANT_JOB_EXAMPLE,
})

const told = new WeakMap<TenantJob, string>()
let jobsTold = 0

function digestOfDeclaration(job: TenantJob): string {
  const known = told.get(job)
  if (known !== undefined) return known
  jobsTold += 1
  const digest = `${job.key}#${String(jobsTold)}`
  told.set(job, digest)
  return digest
}

/** The extension point `work-unit.tenant-jobs`. `contribute` is an effect of the caller: the job leaves with the caller's scope. */
export class TenantJobsService extends Service {
  static readonly provide = 'tenantJobs'
  protected readonly tree: DynamisService

  constructor(ctx: Context) {
    super(ctx, TenantJobsService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(tenantJobsContract)])
    this.tree = tree
  }

  contribute(job: TenantJob): () => void {
    return this.tree.put(() => [
      {
        point: TENANT_JOBS_POINT,
        key: job.key,
        id: '',
        scope: deployment,
        rank: 0,
        digest: digestOfDeclaration(job),
        item: job,
      },
    ])
  }
}

export const tenantJobsKey = TenantJobsService.provide

function isJob(item: unknown): item is TenantJob {
  if (typeof item !== 'object' || item === null) return false
  const job = item as Partial<TenantJob>
  return typeof job.key === 'string' && typeof job.start === 'function'
}

/** The jobs every process sees: a key with two declarations holds no job, the other keys hold theirs. */
export function tenantJobsOf(tree: Pick<DynamisService, 'registry'>): readonly TenantJob[] {
  const listing = list<TenantJob>(tree.registry(), TENANT_JOBS_POINT, null, deployment)
  if (listing.kind !== 'read') return []
  const inConflict = new Set(listing.conflicts.map(group => group[0]?.key))
  return listing.items.flatMap(({ entry }) =>
    isJob(entry.item) && entry.item.key === entry.key && !inConflict.has(entry.key)
      ? [entry.item]
      : [],
  )
}

export type TenantJobBeat = Readonly<{
  started: number
  stopped: number
  failed: number
  tenants: number
  held: number
}>

type Running = Readonly<{ tenant: TenantId; stop: () => void | Promise<void> }>

export type TenantJobPorts = Readonly<{
  jobs(): readonly TenantJob[]
  tenants(): Promise<readonly TenantId[] | undefined>
  hold(tenant: TenantId): Promise<'held' | 'elsewhere' | 'unavailable'>
  /** The jobs this process runs now, by their mark; the beat keeps it up to date. */
  running: Map<string, Running>
  log(line: string): void
  warn(line: string): void
}>

export const textOf = (tenant: TenantId): string => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : '?'
}

const markOf = (job: string, tenant: TenantId): string => `${job}\u0000${textOf(tenant)}`

const stopOf = async (running: Running, warn: (line: string) => void): Promise<boolean> => {
  try {
    await running.stop()
    return true
  } catch {
    warn(`tenant job stop failed: tenant=${textOf(running.tenant)}`)
    return false
  }
}

/** One beat: jobs start for held tenants and stop when the hold ends or the tenant leaves; an unread directory or hold changes none. */
export async function beatTenantJobs(ports: TenantJobPorts): Promise<TenantJobBeat> {
  const listed = await ports.tenants()
  if (listed === undefined) {
    ports.warn('tenant jobs: the directory cannot be read now; every job stays as it is')
    return { started: 0, stopped: 0, failed: 0, tenants: 0, held: 0 }
  }
  const tenants = [...new Set(listed)]
  const held: TenantId[] = []
  const untold = new Set<string>()
  for (const tenant of tenants) {
    const hold = await ports.hold(tenant)
    if (hold === 'held') held.push(tenant)
    if (hold === 'unavailable') untold.add(textOf(tenant))
  }
  const jobs = ports.jobs()
  const wanted = new Set(jobs.flatMap(job => held.map(tenant => markOf(job.key, tenant))))
  const ending = [...ports.running].filter(
    ([mark, { tenant }]) => !wanted.has(mark) && !untold.has(textOf(tenant)),
  )
  const ended = await Promise.all(
    ending.map(async ([mark, running]) => {
      if (!(await stopOf(running, ports.warn))) return false
      ports.running.delete(mark)
      ports.log(`tenant job stopped: tenant=${textOf(running.tenant)}`)
      return true
    }),
  )
  const stopped = ended.filter(Boolean).length
  let started = 0
  let failed = 0
  for (const job of jobs) {
    for (const tenant of held) {
      const mark = markOf(job.key, tenant)
      if (ports.running.has(mark)) continue
      try {
        const stop = await job.start(tenant)
        ports.running.set(mark, { tenant, stop })
        started += 1
        ports.log(`tenant job started: job=${job.key} tenant=${textOf(tenant)}`)
      } catch {
        failed += 1
        ports.warn(`tenant job failed: job=${job.key} tenant=${textOf(tenant)}`)
      }
    }
  }
  return { started, stopped, failed, tenants: tenants.length, held: held.length }
}
