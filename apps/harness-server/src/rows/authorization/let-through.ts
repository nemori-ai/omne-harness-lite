import type { Context } from '@deepseek-ai/cordis'
import { letThroughItemOf, type LetThroughRequest } from '@omne-harness/agent-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { Access } from '@omne-harness/legal-identity'
import type { PermissionBasisRequest } from '@omne-harness/permissions'
import type { SessionId } from '@omne-harness/session-contract'
import { definitionSwitchIn, type SwitchStanding } from '../agent-adoptions/definition-switches.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import { madeFromOf } from '../agent-adoptions/lineage.ts'
import type { LetThroughRead, ToolPermissionAction } from './current-tool-permission.ts'
import { grantAbove, type DispatcherSidePorts } from './dispatcher-side.ts'

export type LetThroughPorts = Pick<DispatcherSidePorts, 'principal'> &
  Readonly<{
    switchOf(
      tenant: ToolPermissionAction['tenant'],
      name: string,
      item: string,
    ): Promise<SwitchStanding>
    madeFrom(access: Access<ActingForTenantPrincipal>): Promise<SessionId | null | undefined>
  }>

const asks =
  ({ capabilityId, enforcementKey, target }: PermissionBasisRequest) =>
  (one: LetThroughRequest): boolean =>
    one.capabilityId === capabilityId &&
    one.enforcementKey === enforcementKey &&
    one.target === target

/** What a person opened on the agent that acts, for this very action. Work that was sent out has it only where its sender may do the same without asking. */
export function createLetThrough(ports: LetThroughPorts): LetThroughRead {
  return async ({ adoption, definition }, action, request, check) => {
    const asked = definition.letThrough?.find(asks(request))
    if (asked === undefined || inWorkspace(adoption.revision)) return null
    const { principal, tenant } = action
    const item = letThroughItemOf(asked)
    const standing = await ports.switchOf(tenant, definition.name, item)
    if (standing !== 'open') return standing === 'unavailable' ? standing : null
    const from = await ports.madeFrom({ principal, tenant })
    if (from === undefined) return 'unavailable'
    if (from !== null && (await grantAbove(ports, action, from, check)) === null) return null
    return { sourceRef: `${definition.name}/${item}`, revision: adoption.digest }
  }
}

export const letThroughPortsOf = (
  ctx: Context,
  principal: DispatcherSidePorts['principal'],
): LetThroughPorts => ({
  principal,
  switchOf: definitionSwitchIn(ctx),
  madeFrom: access => madeFromOf(ctx, access),
})
