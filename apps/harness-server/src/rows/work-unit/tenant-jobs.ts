import { Service, type Context } from '@deepseek-ai/cordis'
import { declare, deployment, list, type Contract } from '@omne-harness/dynamis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'

/** The extension point `work-unit.tenant-jobs`: the work of one tenant that runs on one process of the deployment. */
export const TENANT_JOBS_POINT = 'work-unit.tenant-jobs'

export type TenantJob = Readonly<{
  key: string
  /** How long one run of this job holds for: the next run comes after it passes. */
  intervalMs: number
  /** One run for one tenant, on the process that holds the tenant unit. */
  run(tenant: TenantId): Promise<void>
}>

const TENANT_JOB_EXAMPLE = [
  '{"point":"work-unit.tenant-jobs","key":"media-sweep","module":"job.js","export":"job"}',
  'job.js:',
  'export function job() {',
  '  return {',
  '    key: "media-sweep",',
  '    intervalMs: 60000,',
  '    run: async tenant => {',
  '      await sweepMediaOf(tenant)',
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
    'on the process that holds the tenant unit, at the start and then once per interval: one run for one tenant',
  item: Object.freeze({ kind: 'effect', fields: Object.freeze({ intervalMs: 'number' }) }),
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a key with two declarations is no job anywhere and runs for no tenant; a run that throws is reported and tried again at a later beat',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The jobs of one tenant that must run once for the whole deployment: the tenant unit decides which process runs them, and each job says how long one run holds for.',
  example: TENANT_JOB_EXAMPLE,
})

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
        digest: `${job.key}/${String(job.intervalMs)}`,
        item: job,
      },
    ])
  }
}

export const tenantJobsKey = TenantJobsService.provide

function isJob(item: unknown): item is TenantJob {
  if (typeof item !== 'object' || item === null) return false
  const job = item as Partial<TenantJob>
  return (
    typeof job.key === 'string' &&
    typeof job.run === 'function' &&
    typeof job.intervalMs === 'number' &&
    Number.isSafeInteger(job.intervalMs) &&
    job.intervalMs > 0
  )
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

export type TenantJobBeat = Readonly<{ ran: number; failed: number; tenants: number; held: number }>

export type TenantJobPorts = Readonly<{
  jobs(): readonly TenantJob[]
  tenants(): Promise<readonly TenantId[]>
  hold(tenant: TenantId): Promise<'held' | 'elsewhere' | 'unavailable'>
  now(): number
  /** When each job last held for each tenant, by `${job} ${tenant}`; the beat keeps it up to date. */
  ran: Map<string, number>
  log(line: string): void
  warn(line: string): void
}>

const textOf = (tenant: TenantId): string => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : '?'
}

const markOf = (job: string, tenant: TenantId): string => `${job}\u0000${textOf(tenant)}`

/** One beat: for every tenant this process holds, each job runs when its interval has passed. */
export async function beatTenantJobs(ports: TenantJobPorts): Promise<TenantJobBeat> {
  const jobs = ports.jobs()
  if (jobs.length === 0) return { ran: 0, failed: 0, tenants: 0, held: 0 }
  const tenants = [...new Set(await ports.tenants())]
  const present = new Set(tenants.map(textOf))
  for (const mark of [...ports.ran.keys()])
    if (!present.has(mark.slice(mark.indexOf('\u0000') + 1))) ports.ran.delete(mark)
  // The unit is asked once per tenant at every beat: a lost unit stops this tenant's runs.
  const held: TenantId[] = []
  for (const tenant of tenants) if ((await ports.hold(tenant)) === 'held') held.push(tenant)
  let ran = 0
  let failed = 0
  for (const job of jobs) {
    for (const tenant of held) {
      const mark = markOf(job.key, tenant)
      const last = ports.ran.get(mark)
      const now = ports.now()
      if (last !== undefined && now - last < job.intervalMs) continue
      ports.ran.set(mark, now)
      try {
        await job.run(tenant)
        ran += 1
        ports.log(`tenant job ran: job=${job.key} tenant=${textOf(tenant)}`)
      } catch {
        failed += 1
        ports.warn(`tenant job failed: job=${job.key} tenant=${textOf(tenant)}`)
      }
    }
  }
  return { ran, failed, tenants: tenants.length, held: held.length }
}
