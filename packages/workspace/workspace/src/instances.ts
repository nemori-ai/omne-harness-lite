import { isAbsolute, relative, sep } from 'node:path'
import { workspaceCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import {
  decide,
  instanceId,
  operationId,
  reason,
  standingOf,
  type Admission,
  type Answer,
  type Enclosing,
  type InstanceId,
  type Located,
  type ManagementType,
  type Reason,
  type Recognised,
  type Verification,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { createClaim } from './claim.ts'
import type { WorkspaceDependencies } from './dependencies.ts'
import {
  admitted,
  answerOf,
  decided,
  digestOf,
  inspect,
  isAddress,
  NOT_PERMITTED,
  recognise,
  tenantText,
  unavailable,
  uncommitted,
  workspaceText,
  type Blocked,
} from './gate.ts'
import type { WorkspaceState } from './store.ts'
import type { InstanceRecord } from './txn.ts'

const INVALID = { kind: 'not-performed', reason: reason('invalid-request') } as const
const NOWHERE = { kind: 'none' } as const
const notPerformed = (why: Reason) => ({ kind: 'not-performed', reason: why }) as const

/** How often an association is decided again after the workspace changed under it. */
const ATTEMPTS = 3

type Stores<P> = Pick<WorkspaceDependencies<P>, 'store' | 'types'>
type Governed = Readonly<{ kind: 'governed'; state: WorkspaceState; type: ManagementType }>

/** The workspace as this tenant sees it now, with its type. A type that is not contributed cannot answer. */
async function governed<P>(
  deps: Stores<P>,
  asker: TenantId,
  tenant: string,
  workspace: string,
): Promise<Governed | Blocked> {
  const state = await deps.store.state(tenant, workspace)
  if (state.kind === 'unavailable') return unavailable('store')
  if (state.value === null) return NOT_PERMITTED
  const type = deps.types.named(state.value.workspace.type, asker)
  return type === null
    ? unavailable('type-not-contributed')
    : { kind: 'governed', state: state.value, type }
}

type Admitted = Readonly<{ kind: 'admitted'; recognised: Recognised; revision: number }>

/** Whether the workspace's type takes this address as one more instance, decided on the facts read now. */
async function admission<P>(
  deps: Stores<P>,
  asker: TenantId,
  tenant: string,
  workspace: string,
  address: string,
): Promise<
  Admitted | Extract<Answer<never>, { kind: 'not-permitted' | 'not-performed' | 'unavailable' }>
> {
  const found = await governed(deps, asker, tenant, workspace)
  if (found.kind !== 'governed') return found
  const recognised = await recognise(found.type, address)
  if ('unavailable' in recognised) return unavailable(recognised.unavailable)
  if ('refused' in recognised) return notPerformed(recognised.refused)
  const materials = found.state.instances.map(record => record.material)
  let answer: Admission
  try {
    answer = await Promise.resolve(found.type.admits(materials, recognised.ok))
  } catch {
    return unavailable('type')
  }
  if (answer?.kind === 'refused') return notPerformed(answer.reason)
  if (answer?.kind !== 'admitted') return unavailable('type')
  return { kind: 'admitted', recognised: recognised.ok, revision: found.state.workspace.revision }
}

/** The stored result of an association, read back. */
function associated(value: Readonly<{ instance: string }>): { instance: InstanceId } | undefined {
  const instance = instanceId(value.instance)
  return instance === null ? undefined : { instance }
}

const locatedAt = ({ workspace: text, instance, address }: InstanceRecord): Enclosing => {
  const workspace = workspaceCodec.parse(text)
  return workspace.ok
    ? { kind: 'located', workspace: workspace.value, instance, address }
    : unavailable('stored-value')
}

/** Whether an address is at another one or below it, by their text. */
function isWithin(address: string, above: string): boolean {
  if (address === above) return true
  if (!isAbsolute(address) || !isAbsolute(above)) return false
  const way = relative(above, address)
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** The instance at this address on this node, else the innermost that `fits`, among the workspaces the tenant has a relation with. A workspace that went away meanwhile has nothing there. */
async function locatedAmong<P>(
  deps: Pick<WorkspaceDependencies<P>, 'store' | 'node'>,
  tenant: string,
  address: string,
  fits: (above: string) => boolean,
): Promise<Enclosing> {
  const memberships = await deps.store.memberships(tenant)
  if (memberships.kind === 'unavailable') return unavailable('store')
  let found: InstanceRecord | undefined
  for (const { workspace } of memberships.value) {
    const state = await deps.store.state(tenant, workspace.workspace)
    if (state.kind === 'unavailable') return unavailable('store')
    for (const each of state.value?.instances ?? []) {
      if (each.node !== deps.node) continue
      if (each.address === address) return locatedAt(each)
      if (fits(each.address) && each.address.length > (found?.address.length ?? 0)) found = each
    }
  }
  return found === undefined ? NOWHERE : locatedAt(found)
}

export function createInstances<P>(deps: WorkspaceDependencies<P>): WorkspaceInstances<P> {
  async function among(
    access: Access<P>,
    address: string,
    fits: (above: string) => boolean,
  ): Promise<Enclosing> {
    const tenant = tenantText(access)
    if (tenant === null) return NOWHERE
    const blocked = await admitted(deps.authority, access, 'workspace.list', deps.node)
    if (blocked !== null) return blocked.kind === 'unavailable' ? blocked : NOWHERE
    return locatedAmong(deps, tenant, address, fits)
  }

  const own: Omit<WorkspaceInstances<P>, 'claim'> = {
    async associate(access, input): Promise<Answer<Readonly<{ instance: InstanceId }>>> {
      const tenant = tenantText(access)
      const workspace = workspaceText(input.workspace)
      if (tenant === null || workspace === null) return NOT_PERMITTED
      const operation = operationId(input.operation)
      if (operation === null || !isAddress(input.address)) return INVALID
      const blocked = await admitted(deps.authority, access, 'workspace.associate', workspace)
      if (blocked !== null) return blocked

      const instance = deps.minting.instance()
      const digest = digestOf({ workspace, address: input.address })
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const found = await admission(deps, access.tenant, tenant, workspace, input.address)
        if (found.kind !== 'admitted') return found
        const committed = await deps.store.associate({
          tenant,
          operation,
          digest,
          workspace,
          instance,
          node: deps.node,
          occupancy: found.recognised.occupancy,
          address: input.address,
          material: found.recognised.material,
          revision: found.revision,
        })
        if (committed.kind !== 'committed') return uncommitted(committed, operation)
        if (committed.value.kind === 'stale') continue
        return decided(committed.value, associated)
      }
      return unavailable('contended')
    },

    async dissociate(access, input): Promise<Answer<null>> {
      const tenant = tenantText(access)
      const workspace = workspaceText(input.workspace)
      const instance = instanceId(input.instance)
      if (tenant === null || workspace === null || instance === null) return NOT_PERMITTED
      const operation = operationId(input.operation)
      if (operation === null) return INVALID
      const blocked = await admitted(deps.authority, access, 'workspace.dissociate', workspace)
      if (blocked !== null) return blocked
      const committed = await deps.store.dissociate({
        tenant,
        operation,
        digest: digestOf({ workspace, instance }),
        workspace,
        instance,
      })
      return answerOf(committed, operation, () => null)
    },

    async verify(access, input): Promise<Verification> {
      const tenant = tenantText(access)
      const workspace = workspaceText(input.workspace)
      const instance = instanceId(input.instance)
      if (tenant === null || workspace === null || instance === null) return NOT_PERMITTED
      const blocked = await admitted(deps.authority, access, 'workspace.attach', workspace)
      if (blocked !== null) return blocked

      const found = await governed(deps, access.tenant, tenant, workspace)
      if (found.kind !== 'governed') return found
      if (decide(standingOf(found.state.relation), 'attach') !== 'allow') return NOT_PERMITTED
      const record = found.state.instances.find(candidate => candidate.instance === instance)
      if (record === undefined) return NOT_PERMITTED

      const inspection = await inspect(found.type, record.material)
      if ('unavailable' in inspection) return unavailable(inspection.unavailable)
      if ('refused' in inspection)
        return { kind: 'instance-unavailable', reason: inspection.refused }
      const { directory, basis, rootIdentity } = inspection.ok
      const copiedFrom = found.state.copies.find(({ copy }) => copy === instance)?.directories
      return {
        kind: 'attachable',
        directory,
        ...(rootIdentity === undefined ? {} : { rootIdentity }),
        ...(copiedFrom === undefined ? {} : { copiedFrom }),
        ...(found.state.rules === 'everywhere' ? { rules: found.state.rules } : {}),
        attachment: { instance, basis },
        evidence: {
          owner: 'workspace',
          record: `${workspace}/${instance}`,
          revision: String(found.state.workspace.revision),
          digest: digestOf({ tenant, workspace, instance, directory, basis }),
        },
      }
    },

    async locate(access, address): Promise<Located> {
      const found = await among(access, address, () => false)
      if (found.kind !== 'located') return found
      const { kind, workspace, instance } = found
      return { kind, workspace, instance }
    },
    enclosing: (access, address) => among(access, address, above => isWithin(address, above)),
  }
  return { ...own, claim: createClaim(deps, own) }
}
