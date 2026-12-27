import { basename, relative } from 'node:path'
import type { AttachedNow, AttachedWorkspaces, PlaceForNew } from '@omne-harness/dispatch'
import type { LaidRoot } from '@omne-harness/dispatch-contract'
import {
  drbIdSchema,
  type Actor,
  type Asker,
  type DrbServices,
  type ResourceRef,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import { withinScope } from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import { parsePlace, placeText, type SessionPlace } from '@omne-harness/session-contract'
import { WORKSPACE_KIND, workspaceMemberTarget } from '@omne-harness/workspace-drb'
import { drbTenantOf } from '../drb-session/targets.ts'
import { pathText } from '../drb-session/places.ts'
import type { PlaceTargets } from '../session-access/place.ts'

export type AttachedSources = Readonly<{
  /** The dispatching session, as the principal that works in it. Null: it cannot be told now. */
  asSession(tenant: TenantId, session: string): Promise<Readonly<{ principal: unknown }> | null>
  /** What the session stands at now. Undefined: it cannot be told now. */
  standing(
    asked: Readonly<{ principal: unknown; tenant: TenantId; session: string }>,
  ): Promise<WorkingDirectory | undefined>
  targets: PlaceTargets
  drb(): Pick<DrbServices, 'selection' | 'attached'> | undefined
}>

const UNAVAILABLE = { kind: 'unavailable' } as const
const MAIN = 'main'
const BY: Actor = { kind: 'system', component: 'dispatch' }
const refused = (reason: string): PlaceForNew => ({ kind: 'refused', reason })

const instanceIn = (scope: unknown): string | null => {
  const instance: unknown =
    typeof scope === 'object' && scope !== null ? Reflect.get(scope, 'instance') : null
  return typeof instance === 'string' ? instance : null
}

function attachedIn(at: WorkingDirectory): readonly AttachedNow[] {
  if (at.state === 'attached') {
    const { workspace, instance, directory, files } = at
    const writable = withinScope(files, 'write', directory, hostPathStyle())
    const name = basename(directory) || directory
    return [{ at: MAIN, name, workspace, instance, directory, writable, main: true, lacks: null }]
  }
  if (at.state !== 'drb') return []
  return at.places.flatMap((place): AttachedNow[] => {
    const { member, name, main, writable } = place
    const head = { at: member, name, main, writable }
    if (place.state !== 'usable') return [{ ...head, lacks: place.reason }]
    const { directory, ref } = place
    const instance = instanceIn(ref?.scope)
    if (ref?.kind !== WORKSPACE_KIND || instance === null) return []
    return [{ ...head, workspace: ref.identity, instance, directory, lacks: null }]
  })
}

/** The workspaces a dispatching session has attached, and its place for a new session with some of them in copies. */
export function createAttachedWorkspaces(sources: AttachedSources): AttachedWorkspaces {
  type Asking = Readonly<{ principal: unknown; tenant: TenantId }>
  async function askingAs(tenant: string, session: string): Promise<Asking | null> {
    const legal = tenantCodec.parse(tenant)
    if (!legal.ok) return null
    const as = await sources.asSession(legal.value, session)
    return as === null ? null : { principal: as.principal, tenant: legal.value }
  }

  async function copyAt(asking: Asking, workspace: SessionPlace['workspace'], copy: string) {
    if (workspace === null) return undefined
    const asked = { ...asking, workspace, instance: copy } as never
    const checked = await sources.targets.workspaces()?.check(asked)
    return checked?.kind === 'attachable' ? checked : undefined
  }

  async function inOne(
    asking: Asking,
    place: SessionPlace,
    laid: readonly LaidRoot[],
  ): Promise<PlaceForNew> {
    const [root] = laid
    if (root === undefined) return refused('no copy of the workspace was laid')
    const there = await copyAt(asking, place.workspace, root.copy)
    if (there === undefined) return UNAVAILABLE
    const { attachment, attached } = there
    return {
      kind: 'placed',
      place: placeText({ ...place, workspaceAttachment: attachment, attached: [attached] }),
    }
  }

  /** The member with its instance in the copy, and the directory in it that stands for the one it had. */
  async function inCopy(
    asking: Asking,
    ref: ResourceRef,
    { copy, root }: LaidRoot,
  ): Promise<ResourceRef | undefined> {
    const target = workspaceMemberTarget(ref)
    const workspace = workspaceCodec.parse(ref.identity)
    if (target === null || !workspace.ok) return undefined
    const there = await copyAt(asking, workspace.value, copy)
    if (there === undefined) return undefined
    const directory = relative(there.directory, root)
    const { directory: _directory, ...scope } = ref.scope as Readonly<Record<string, never>>
    return {
      ...ref,
      scope: { ...scope, instance: copy, ...(directory === '' ? {} : { directory }) },
    }
  }

  async function inDrb(
    asking: Asking,
    asker: Asker,
    place: SessionPlace & Readonly<{ drb: NonNullable<SessionPlace['drb']> }>,
    { laid, without, line, operation }: Parameters<AttachedWorkspaces['forNew']>[1],
  ): Promise<PlaceForNew> {
    const services = sources.drb()
    const id = drbIdSchema.safeParse(place.drb.drb)
    if (services === undefined || !id.success) return UNAVAILABLE
    const selected = await services.selection.of(asker, id.data)
    if (selected.kind === 'refused') return refused(selected.refusal.reason)
    if (selected.kind !== 'done') return UNAVAILABLE
    if (selected.value.state !== 'usable') return refused(selected.value.reason)
    const { members } = selected.value
    const other = members.find(({ ref }) => ref.kind !== WORKSPACE_KIND)
    if (other !== undefined)
      return refused(`${other.role.name} is no workspace, and a DRB with it is not made anew yet`)
    const refOf = async ({ from, ref }: SelectedMember) => {
      const root = laid.find(each => each.at === pathText(from))
      return root === undefined ? ref : inCopy(asking, ref, root)
    }
    const kept = members.filter(({ from }) => !without.includes(pathText(from)))
    const places = await Promise.all(kept.map(refOf))
    const known = places.filter(ref => ref !== undefined)
    if (known.length < places.length) return UNAVAILABLE
    const made = await services.attached.forNew(asker, BY, line, {
      places: known,
      request: operation,
    })
    if (made.kind === 'refused') return refused(made.refusal.reason)
    if (made.kind !== 'done') return { kind: 'unknown' }
    if (made.value.kind === 'nothing-made')
      return refused(made.value.places.map(({ reason }) => reason).join('; '))
    const drb = made.value.drb
    const check = await sources.targets.drbs()?.check({ ...asking, drb } as never)
    if (check?.kind === 'refused') return refused(`the DRB ${drb} is ${check.reason}`)
    if (check?.kind !== 'selectable') return UNAVAILABLE
    const { selected: basis, attached } = check
    return { kind: 'placed', place: placeText({ ...place, drb: basis, attached }) }
  }

  return {
    async at(tenant, session) {
      const asking = await askingAs(tenant, session)
      const standing = asking === null ? undefined : await sources.standing({ ...asking, session })
      if (standing === undefined) return UNAVAILABLE
      if (standing.state !== 'unusable') return { kind: 'read', value: attachedIn(standing) }
      const name = 'workspace' in standing ? standing.workspace : standing.drb
      const main = { at: MAIN, name, writable: true, main: true, lacks: standing.reason }
      return { kind: 'read', value: [main] }
    },
    async forNew(tenant, asked) {
      const place = parsePlace(asked.place)
      const asking = await askingAs(tenant, asked.dispatcher)
      if (place === null) return refused('the place of the dispatching session cannot be read')
      if (asking === null) return UNAVAILABLE
      const { drb } = place
      if (drb === undefined) return inOne(asking, place, asked.laid)
      const drbTenant = drbTenantOf(asking.tenant)
      if (drbTenant === null) return UNAVAILABLE
      const asker = { tenant: drbTenant, principal: asking.principal }
      return inDrb(asking, asker, { ...place, drb }, asked)
    },
  }
}
