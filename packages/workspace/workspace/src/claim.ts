import {
  workspaceCodec,
  workspaceEquals,
  type Access,
  type TenantId,
  type WorkspaceId,
} from '@omne-harness/legal-identity'
import {
  operationId,
  reason,
  type Answer,
  type ClaimedInstance,
  type ManagementType,
  type Recognised,
  type TypeAnswer,
  type TypeName,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import type { WorkspaceDependencies } from './dependencies.ts'
import {
  isAddress,
  NOT_PERMITTED,
  recognise,
  tenantText,
  unavailable,
  type Unavailable,
} from './gate.ts'
import { createGovernance, take } from './governance.ts'
import type { WorkspaceState } from './store.ts'

const INVALID = { kind: 'not-performed', reason: reason('invalid-request') } as const
const NOT_REGISTERED = { kind: 'not-performed', reason: reason('not-registered') } as const

type Stores<P> = Pick<WorkspaceDependencies<P>, 'store' | 'types'>

/** Whether the directory is one more copy of what a workspace already holds. A workspace that holds nothing now would take any directory: that is no sign the directory is its own. */
async function holdsAnother<P>(
  deps: Stores<P>,
  asker: TenantId,
  state: WorkspaceState,
  recognised: (type: ManagementType) => Promise<TypeAnswer<Recognised>>,
): Promise<boolean | Unavailable> {
  const type = deps.types.named(state.workspace.type, asker)
  if (type === null || state.instances.length === 0) return false
  const candidate = await recognised(type)
  if ('unavailable' in candidate) return unavailable(candidate.unavailable)
  if ('refused' in candidate) return false
  try {
    const materials = state.instances.map(record => record.material)
    return (await type.admits(materials, candidate.ok)).kind === 'admitted'
  } catch {
    return unavailable('type')
  }
}

/** The workspaces of the tenant this directory is one more copy of. */
async function homesOf<P>(
  deps: Stores<P>,
  asker: TenantId,
  tenant: string,
  address: string,
): Promise<readonly WorkspaceId[] | Unavailable> {
  const memberships = await deps.store.memberships(tenant)
  if (memberships.kind === 'unavailable') return unavailable('store')
  const looked = new Map<TypeName, Promise<TypeAnswer<Recognised>>>()
  const recognised = (type: ManagementType) => {
    const known = looked.get(type.name) ?? recognise(type, address)
    looked.set(type.name, known)
    return known
  }
  const homes: WorkspaceId[] = []
  for (const { workspace } of memberships.value) {
    const state = await deps.store.state(tenant, workspace.workspace)
    if (state.kind === 'unavailable') return unavailable('store')
    if (state.value === null) continue
    const holds = await holdsAnother(deps, asker, state.value, recognised)
    if (typeof holds !== 'boolean') return holds
    const parsed = workspaceCodec.parse(workspace.workspace)
    if (holds && parsed.ok) homes.push(parsed.value)
  }
  return homes
}

/** The only home there is, or the preferred one of several; null where picking one would be a guess. */
function homeAmong(homes: readonly WorkspaceId[], prefer: WorkspaceId | undefined) {
  const [only, ...others] = homes
  if (only !== undefined && others.length === 0) return only
  return homes.find(home => prefer !== undefined && workspaceEquals(home, prefer)) ?? null
}

const claimed = (value: ClaimedInstance, changed: boolean): Answer<ClaimedInstance> => ({
  kind: 'done',
  value,
  changed,
})

/** A directory as an instance to work in: the one it is already, else one more copy of a workspace it belongs to, else, for a caller that may register, a workspace of its own. */
export function createClaim<P>(
  deps: WorkspaceDependencies<P>,
  instances: Pick<WorkspaceInstances<P>, 'associate' | 'locate'>,
): WorkspaceInstances<P>['claim'] {
  const governance = createGovernance(deps)
  return async (access: Access<P>, input) => {
    const tenant = tenantText(access)
    if (tenant === null) return NOT_PERMITTED
    const operation = operationId(input.operation)
    const { address } = input
    if (operation === null || !isAddress(address)) return INVALID
    const located = await instances.locate(access, address)
    if (located.kind === 'unavailable') return located
    if (located.kind === 'located') {
      const { workspace, instance } = located
      return claimed({ workspace, instance, by: 'known' }, false)
    }
    const homes = await homesOf(deps, access.tenant, tenant, address)
    if ('kind' in homes) return homes
    const workspace = homeAmong(homes, input.prefer)
    if (workspace !== null) {
      const made = await instances.associate(access, { operation, workspace, address })
      if (made.kind !== 'done') return made
      return claimed({ workspace, instance: made.value.instance, by: 'associated' }, made.changed)
    }
    if (!input.register) {
      const taken = await take(deps.types, access.tenant, address, null)
      return taken.kind === 'taken' ? NOT_REGISTERED : taken
    }
    const made = await governance.register(access, { operation, address })
    if (made.kind !== 'done') return made
    const { workspace: own, instance } = made.value
    return claimed({ workspace: own, instance, by: 'registered' }, made.changed)
  }
}
