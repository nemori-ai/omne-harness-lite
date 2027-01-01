import type { Context } from '@deepseek-ai/cordis'
import {
  letThroughItemOf,
  type Adoption,
  type AgentDefinition,
  type LetThroughRequest,
} from '@omne-harness/agent-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { Access } from '@omne-harness/legal-identity'
import type { PermissionBasisRequest } from '@omne-harness/permissions'
import type { SessionId } from '@omne-harness/session-contract'
import { definitionSwitchIn, type SwitchStanding } from '../agent-adoptions/definition-switches.ts'
import { permissionOriginsOf } from '../governance/permission-origins.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import { madeFromOf } from '../tenant-assets/lineage.ts'
import type { LetThroughRead, ToolPermissionAction } from './current-tool-permission.ts'
import { grantAbove, type DispatcherSidePorts } from './dispatcher-side.ts'

type Running = Readonly<{ adoption: Adoption; definition: AgentDefinition }>

export type LetThroughPorts = Pick<DispatcherSidePorts, 'principal'> &
  Readonly<{
    /** The definition the action runs by; undefined where it cannot be read. */
    running(action: ToolPermissionAction): Promise<Running | undefined>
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
  return async (action, request, check) => {
    const running = await ports.running(action)
    if (running === undefined) return 'unavailable'
    const { adoption, definition } = running
    const asked = definition.letThrough?.find(asks(request))
    if (asked === undefined || inWorkspace(adoption.revision)) return null
    const { principal, tenant } = action
    const item = letThroughItemOf(asked)
    const standing = await ports.switchOf(tenant, definition.name, item)
    if (standing !== 'open') return standing === 'closed' ? null : 'unavailable'
    const from = await ports.madeFrom({ principal, tenant })
    if (from === undefined) return 'unavailable'
    if (from !== null && (await grantAbove(ports, action, from, check)) === null) return null
    return { sourceRef: `${definition.name}/${item}`, revision: adoption.digest }
  }
}

export function letThroughPortsOf(
  ctx: Context,
  principal: DispatcherSidePorts['principal'],
): LetThroughPorts {
  const { running, adoptions } = permissionOriginsOf(ctx)
  return {
    principal,
    async running({ principal: who, tenant, origin: { execution } }) {
      const access = { principal: who, tenant }
      const adopted = await running.of({ ...access, execution })
      if ('failure' in adopted) return undefined
      const resolved = await adoptions.resolve({ ...access, adoption: adopted.ok })
      return 'failure' in resolved
        ? undefined
        : { adoption: adopted.ok, definition: resolved.ok.definition }
    },
    switchOf: definitionSwitchIn(ctx),
    madeFrom: access => madeFromOf(ctx, access),
  }
}
