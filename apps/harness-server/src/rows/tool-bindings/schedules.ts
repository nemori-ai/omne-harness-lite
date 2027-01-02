import type { Context } from '@deepseek-ai/cordis'
import { ScheduleCallContextSchema, ScheduleInstantSchema } from '@omne-harness/schedule-contract'
import {
  scheduleCommandsKey,
  scheduleJobsKey,
  scheduleQueriesKey,
} from '@omne-harness/schedule-cordis-contract/cordis'
import {
  attachJobs,
  attachScheduleReads,
  attachSchedules,
  bindJobs,
  bindScheduleReads,
  bindSchedules,
} from '@omne-harness/schedule-tools'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { instantTextOf } from '../../entry/time.ts'
import { scheduleSessionSide } from '../schedule/session-side.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { placeOfDirectory } from '../workspace/place-of.ts'
import { domainCallerOf } from './domain-caller.ts'
import { holdLiveCall } from './live-calls.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
type Called = Readonly<{ principal: unknown; tenant: TenantId }>

const nowOf = (ctx: Context) => () => ScheduleInstantSchema.parse(instantTextOf(ctx, 'Schedules'))

/** While a release card asks what a Schedules call would do: only the reads, under the description's
 * signal. There is no call yet, so nothing that needs one is reachable. */
export function attachReleaseScheduleReads(
  ctx: Context,
  input: Readonly<{ principal: unknown; tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  if (input.name !== 'Schedules') return () => {}
  const tenant = tenantCodec.encode(input.tenant)
  const reads = bindScheduleReads({
    tenant: tenant.ok ? tenant.value : '',
    queries: () => ctx.get(scheduleQueriesKey),
    now: nowOf(ctx),
    newSessionDefaults: newSessionDefaults(ctx, input),
    workspaceAt: workspaceAt(ctx, input),
    context: agentContext(ctx, { ...input, call: 'release-detail' }, 'Schedules'),
  })
  return attachScheduleReads(input.signal, reads)
}

/** The session agent's context of one call, for Schedules and Jobs alike. */
function agentContext(ctx: Context, parent: Called & Readonly<{ call: string }>, tool: string) {
  return async () => {
    const caller = await domainCallerOf(
      toolRuntimeHolder(ctx).verifier(),
      parent.principal,
      parent.tenant,
    )
    if (caller === undefined) return undefined
    return ScheduleCallContextSchema.parse({
      principalRef: caller.principalRef,
      owner: { kind: 'tenant', tenantId: caller.tenantId, ownerId: caller.ownerId },
      actor: { kind: 'agent', actorRef: caller.actorRef },
      authContextRef: `tool/${tool}`,
      requestId: parent.call,
      originatingSessionRef: caller.session,
    })
  }
}

function newSessionDefaults(ctx: Context, parent: Called) {
  return async () => {
    const caller = await domainCallerOf(
      toolRuntimeHolder(ctx).verifier(),
      parent.principal,
      parent.tenant,
    )
    return scheduleSessionSide(ctx).ofSession?.(parent.tenant, caller?.session ?? null)
  }
}

/** The workspace whose root a directory is, as a schedule saves it; undefined when that cannot be told now. */
function workspaceAt(ctx: Context, { principal, tenant }: Called) {
  return async (directory: string) => {
    const instances = ctx.get(workspaceInstancesKey, false)
    const access = { principal, tenant }
    const place = await placeOfDirectory(instances, access, directory)
    if (instances === undefined || place.kind !== 'read') return undefined
    if (place.value === null || place.value.directory !== null) return null
    const { workspace, instance } = place.value
    const verified = await instances.verify(access, { workspace, instance })
    if (verified.kind === 'unavailable') return undefined
    const text = workspaceCodec.encode(workspace)
    if (verified.kind !== 'attachable' || !text.ok) return null
    const { attachment } = verified
    return {
      workspaceRef: text.value,
      instanceRef: attachment.instance,
      basisRef: attachment.basis,
    }
  }
}

/** Attaches the schedule services per call with the session agent's context; the call's access stays
 * registered while its scope is open, so the schedule authority can name the session and the call. */
export function bindReleaseSchedules(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const tenant = tenantCodec.encode(parent.tenant)
  const schedules = bindSchedules({
    tenant: tenant.ok ? tenant.value : '',
    call: parent.call,
    commands: () => ctx.get(scheduleCommandsKey),
    queries: () => ctx.get(scheduleQueriesKey),
    now: nowOf(ctx),
    context: agentContext(ctx, parent, 'Schedules'),
    newSessionDefaults: newSessionDefaults(ctx, parent),
    workspaceAt: workspaceAt(ctx, parent),
  })
  return holdLiveCall(ctx, parent, attachSchedules(scope, schedules))
}

export function bindReleaseJobs(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const tenant = tenantCodec.encode(parent.tenant)
  const jobs = bindJobs({
    tenant: tenant.ok ? tenant.value : '',
    call: parent.call,
    jobs: () => ctx.get(scheduleJobsKey),
    queries: () => ctx.get(scheduleQueriesKey),
    now: nowOf(ctx),
    context: agentContext(ctx, parent, 'Jobs'),
    newSessionDefaults: newSessionDefaults(ctx, parent),
    workspaceAt: workspaceAt(ctx, parent),
  })
  return holdLiveCall(ctx, parent, attachJobs(scope, jobs))
}
