import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { deployment, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  carriersOf,
  needText,
  workPathOf,
  type ScheduleFeatureSource,
} from '@omne-harness/schedule'
import type {
  ScheduleCarrierNeed,
  ScheduleJobExecutor,
  ScheduleOwner,
  SchedulePurpose,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import {
  SCHEDULE_AIMS_POINT,
  ScheduleAimsService,
  ScheduleCarriersService,
  ScheduleExecutorsService,
  ScheduleProgramsService,
  scheduleFeaturesOn,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { createProgramExecutor } from '@omne-harness/schedule-local'
import { listingOf } from '../../entry/official-listing.ts'
import { tenantScope } from '../../entry/tenant-scope.ts'

export type Carriers = Readonly<{
  programs: ScheduleProgramsService
  executors: ScheduleExecutorsService
  results: ScheduleCarriersService
  aims: ScheduleAimsService
  /** Whether this deployment lists somebody who gives work its aim, up or not. */
  aimsListed(): boolean
}>

/** The scope the programs of a Job are read in: the layer of the tenant the Job belongs to. */
export function scheduleTenantScope(tenant: string): Scope {
  const parsed = tenantCodec.parse(tenant)
  if (!parsed.ok) throw new TypeError('the tenant of the Job is not a tenant')
  return tenantScope(parsed.value)
}

/** The system features an owner can subscribe to, read now: in the tenant's layer, or the deployment's for the system. */
export function featureSource(ctx: Context): ScheduleFeatureSource {
  const tree = ctx.get(dynamisKey) as DynamisService
  const tenants = scheduleFeaturesOn(tree, scheduleTenantScope)
  const system = scheduleFeaturesOn(tree, () => deployment)
  const on = (owner: ScheduleOwner) =>
    owner.kind === 'tenant' ? ([tenants, owner.tenantId] as const) : ([system, 'system'] as const)
  return {
    lookup(name, owner) {
      const [read, key] = on(owner)
      return read.lookup(name, key)
    },
    list(owner) {
      const [read, key] = on(owner)
      return read.list(key)
    },
  }
}

/** The registration points, each provided on the row's context. */
export function createCarriers(ctx: Context): Carriers {
  return {
    programs: new ScheduleProgramsService(ctx, scheduleTenantScope),
    executors: new ScheduleExecutorsService(ctx),
    results: new ScheduleCarriersService(ctx),
    aims: new ScheduleAimsService(ctx),
    aimsListed: () => listingOf(ctx).keysAt(SCHEDULE_AIMS_POINT).includes(''),
  }
}

const tenantOf = (owner: ScheduleOwner): string | null =>
  owner.kind === 'tenant' ? owner.tenantId : null

/** The executor of program work: a Job runs a program of the tenant it belongs to. */
export function programExecutorOf(carriers: Carriers): ScheduleJobExecutor {
  const generation = randomUUID()
  const byTenant = new Map<string | null, ScheduleJobExecutor>()
  const of = (owner: ScheduleOwner): ScheduleJobExecutor => {
    const tenant = tenantOf(owner)
    const held = byTenant.get(tenant)
    if (held !== undefined) return held
    const made = createProgramExecutor(name => carriers.programs.get(name, tenant), generation)
    byTenant.set(tenant, made)
    return made
  }
  return {
    check: job => of(job.owner).check(job),
    start: job => of(job.owner).start(job),
    inspect: job => of(job.owner).inspect(job),
    requestStop: (job, urgency) => of(job.owner).requestStop(job, urgency),
  }
}

function present(carriers: Carriers, need: ScheduleCarrierNeed, tenant: string | null): boolean {
  if (need.kind === 'executor') return carriers.executors.get(need.ref) !== undefined
  if (need.kind === 'aims') return carriers.aims.get() !== undefined
  if (need.kind === 'program') return carriers.programs.get(need.ref, tenant) !== undefined
  return carriers.results.has(need)
}

/** The carriers a purpose of this tenant selects that are not registered now, by name; a null tenant reads the deployment's programs. Null while one the deployment lists is not up: whether it is missing is not known. */
export function missingCarriers(
  carriers: Carriers,
  purpose: SchedulePurpose,
  tenant: string | null,
): readonly string[] | null {
  const missing = carriersOf(purpose).filter(need => !present(carriers, need, tenant))
  if (carriers.aimsListed() && missing.some(({ kind }) => kind === 'aims')) return null
  return missing.map(needText)
}

export function executorOf(
  carriers: Carriers,
  work: ScheduleWork,
): ScheduleJobExecutor | undefined {
  return carriers.executors.get(workPathOf(work))
}
