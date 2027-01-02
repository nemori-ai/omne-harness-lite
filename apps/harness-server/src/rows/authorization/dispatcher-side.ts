import type { Context } from '@deepseek-ai/cordis'
import type { SessionRef, TenantId as TenantText } from '@omne-harness/dispatch-contract'
import { isCarriedOn, type GrantRef } from '@omne-harness/authorization'
import { dispatchingKey } from '@omne-harness/dispatch-cordis-contract/cordis'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { PermissionBasisRequest } from '@omne-harness/permissions'
import {
  standingOf,
  type CarriedPermission,
  type SessionId,
  type SessionWork,
} from '@omne-harness/session-contract'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import {
  readingPermissionOperation,
  type DispatcherGrant,
  type ToolPermissionAction,
} from './current-tool-permission.ts'

type Child = Readonly<{
  principal: ActingForTenantPrincipal
  tenant: TenantId
  session: SessionId
}>
export type DispatcherSidePorts = Readonly<{
  /** What the session was let carry at its creation, and by whom; null where it carries nothing or cannot be read. */
  carried(
    child: Child,
  ): Promise<Readonly<{ parent: SessionId; permissions: readonly CarriedPermission[] }> | null>
  /** Whether the dispatch that made the session is there and was not withdrawn. */
  stands(child: Child, parent: SessionId): Promise<boolean>
  principal(tenant: TenantId, session: SessionId): Promise<ActingForTenantPrincipal | null>
}>

const covers =
  ({ capabilityId, enforcementKey, target }: PermissionBasisRequest) =>
  (carried: CarriedPermission): boolean =>
    carried.capabilityId === capabilityId &&
    carried.enforcementKey === enforcementKey &&
    (carried.target === undefined || carried.target === target)

/** The grant by which a session that sent work out would do the same action itself now; null where it would not, or only by asking. */
export async function grantAbove(
  ports: Pick<DispatcherSidePorts, 'principal'>,
  { carrier: _carrier, ...action }: ToolPermissionAction,
  above: SessionId,
  check: Parameters<DispatcherGrant>[2],
): Promise<GrantRef | null> {
  const principal = await ports.principal(action.tenant, above)
  if (principal === null) return null
  const theirs = await check({
    ...action,
    principal,
    operation: readingPermissionOperation(null),
    origin: { kind: 'session-reading', execution: null },
  })
  return theirs.kind === 'allow' && isCarriedOn(theirs.release.by) ? theirs.release.grant : null
}

/** The dispatcher is asked anew each time, as itself, and in turn asks whoever dispatched it. */
export function createDispatcherGrant(ports: DispatcherSidePorts): DispatcherGrant {
  return async (action, request, check) => {
    const work = sessionWorkOf(action.principal, action.tenant)
    if (work === undefined) return null
    const { principal, tenant } = action
    const child = { principal, tenant, session: work.session as SessionId }
    const side = await ports.carried(child)
    if (side === null || !side.permissions.some(covers(request))) return null
    if (!(await ports.stands(child, side.parent))) return null
    return grantAbove(ports, action, side.parent, check)
  }
}

export function dispatcherSideOf(
  ctx: Context,
  work: () => Pick<SessionWork<unknown>, 'readWork'> | undefined,
): DispatcherSidePorts {
  return {
    async carried(child) {
      const read = await work()?.readWork(child)
      if (read === undefined || 'failure' in read) return null
      const { relation } = standingOf(read.ok)
      return relation.kind === 'child' && relation.carried !== undefined
        ? { parent: relation.parent, permissions: relation.carried }
        : null
    },
    async stands({ principal, tenant, session }, parent) {
      const text = tenantCodec.encode(tenant)
      const dispatching = ctx.get(dispatchingKey, false)
      if (!text.ok || dispatching === undefined) return false
      const own = session as string as SessionRef
      const asking = { tenant: text.value as TenantText, subject: principal, session: own }
      const found = await dispatching.list({ ...asking, asking: null }, { by: { sessions: [own] } })
      return (
        found.kind === 'done' &&
        found.value.some(one => one.dispatcher === (parent as string) && one.state !== 'withdrawn')
      )
    },
    async principal(tenant, session) {
      const issued = await toolRuntimeHolder(ctx)
        .workPrincipals()
        ?.forSession({ actor: 'coordinator', tenant, session })
      if (issued === undefined || 'failure' in issued) return null
      const work = sessionWorkOf(issued.ok, tenant)
      return work?.session === session ? work.principal : null
    },
  }
}
