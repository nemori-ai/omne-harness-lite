import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Scope } from '@omne-harness/dynamis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { carriersOf, needText, workPathOf } from '@omne-harness/schedule'
import type {
  ScheduleCarrierNeed,
  ScheduleJobExecutor,
  ScheduleOwner,
  SchedulePurpose,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import {
  ScheduleCarriersService,
  ScheduleExecutorsService,
  ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { createProgramExecutor } from '@omne-harness/schedule-local'
import { tenantScope } from '../../entry/tenant-scope.ts'

export type Carriers = Readonly<{
  programs: ScheduleProgramsService
  executors: ScheduleExecutorsService
  results: ScheduleCarriersService
}>

/** The scope the programs of a Job are read in: the layer of the tenant the Job belongs to. */
export function scheduleTenantScope(tenant: string): Scope {
  const parsed = tenantCodec.parse(tenant)
  if (!parsed.ok) throw new TypeError('the tenant of the Job is not a tenant')
  return tenantScope(parsed.value)
}

/** The three registration points, each provided on the row's context. */
export function createCarriers(ctx: Context): Carriers {
  return {
    programs: new ScheduleProgramsService(ctx, scheduleTenantScope),
    executors: new ScheduleExecutorsService(ctx),
    results: new ScheduleCarriersService(ctx),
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

function present(carriers: Carriers, need: ScheduleCarrierNeed, tenant: string): boolean {
  if (need.kind === 'executor') return carriers.executors.get(need.ref) !== undefined
  if (need.kind === 'program') return carriers.programs.get(need.ref, tenant) !== undefined
  return carriers.results.has(need)
}

/** The carriers a purpose of this tenant selects that are not registered now, by name. */
export function missingCarriers(
  carriers: Carriers,
  purpose: SchedulePurpose,
  tenant: string,
): readonly string[] {
  return carriersOf(purpose)
    .filter(need => !present(carriers, need, tenant))
    .map(needText)
}

export function executorOf(
  carriers: Carriers,
  work: ScheduleWork,
): ScheduleJobExecutor | undefined {
  return carriers.executors.get(workPathOf(work))
}
