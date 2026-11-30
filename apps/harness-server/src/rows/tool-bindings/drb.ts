import type { Context } from '@deepseek-ai/cordis'
import type { DrbId, DrbServices, PortRead } from '@omne-harness/drb-contract'
import { drbKey, drbPortsKey, type DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import {
  attachDrbReleaseSource,
  attachDrbSource,
  type DrbCallSource,
  type DrbCaller,
} from '@omne-harness/drb-tools'
import { standingPrincipalRef } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { drbTenantOf } from '../drb-session/targets.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'
import { toolRuntimeKey, type ToolRuntimeService } from '@omne-harness/tool-cordis-contract/cordis'
import { drbCallingOf } from './drb-calling.ts'
import { holdLiveCall } from './live-calls.ts'

type Call = Readonly<{ principal: unknown; tenant: TenantId; call: string }>

/** What the binding reads of the server for one call: who verifies, the DRB services and DRB's ports. */
export type DrbBindingReads = Readonly<{
  verify(principal: unknown, tenant: TenantId): ReturnType<typeof verifySessionWork>
  services(): DrbServices | undefined
  ports(): DrbPortsService | undefined
}>

const NO_TENANT = 'the tenant of this call has no DRB name'

/** The source of one call: the agent and the session are the verified work principal of the call, read when a command needs them. */
export function drbCallSourceOf(reads: DrbBindingReads, call: Call): DrbCallSource {
  const tenant = drbTenantOf(call.tenant)
  async function caller(): Promise<DrbCaller> {
    const work = await reads.verify(call.principal, call.tenant)
    if (work.kind === 'unavailable') return { kind: 'unavailable', reason: work.diagnostic }
    if (work.kind === 'denied') return { kind: 'denied' }
    return { kind: 'caller', agent: standingPrincipalRef(work.principal), session: work.session }
  }
  return {
    tenant: tenant ?? ('' as DrbCallSource['tenant']),
    principal: call.principal,
    call: call.call,
    caller,
    services: () => (tenant === null ? undefined : reads.services()),
    async selected(): Promise<PortRead<DrbId | null>> {
      if (tenant === null) return { kind: 'unavailable', reason: NO_TENANT }
      const who = await caller()
      if (who.kind !== 'caller')
        return { kind: 'unavailable', reason: 'the session of this call is not verified' }
      const consumers = reads.ports()?.current().consumers
      if (consumers === undefined)
        return { kind: 'unavailable', reason: 'nothing reads the selection of sessions now' }
      return consumers.selected(tenant, who.session)
    },
  }
}

function readsOf(ctx: Context): DrbBindingReads {
  return {
    verify: (principal, tenant) =>
      verifySessionWork(toolRuntimeHolder(ctx).verifier(), principal, tenant),
    services: () => ctx.get(drbKey) as DrbServices | undefined,
    ports: () => ctx.get(drbPortsKey) as DrbPortsService | undefined,
  }
}

export function bindReleaseDrb(
  ctx: Context,
  parent: Parameters<typeof holdLiveCall>[1],
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const { calling, settle } = drbCallingOf(
    scope,
    { principal: parent.principal, tenant: parent.tenant },
    () =>
      (ctx.get(toolRuntimeKey, false) as ToolRuntimeService<unknown, never> | undefined)?.queries,
  )
  const source = { ...drbCallSourceOf(readsOf(ctx), parent), ...(calling ? { calling } : {}) }
  const settling: ToolExecutionScope = {
    context: scope.context,
    limits: scope.limits,
    finish: exit => settle().then(() => scope.finish(exit)),
  }
  return holdLiveCall(ctx, parent, attachDrbSource(settling, source))
}

/** The release card of release and delete reads the impact through the same source. */
export function attachReleaseDrb(
  ctx: Context,
  input: Readonly<{ principal: unknown; tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  if (input.name !== 'DRB') return () => undefined
  const source = drbCallSourceOf(readsOf(ctx), { ...input, call: 'release-detail' })
  return attachDrbReleaseSource(input.signal, source)
}
