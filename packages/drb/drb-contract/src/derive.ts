import type { Tenant } from './adjust.ts'
import type { Contribution, DirectoryRoot, LayerSource } from './resource.ts'
import { DRB_KIND, type DrbId, type Member, type MemberPath, type ResourceRef } from './values.ts'

/** A member that is no DRB, with the path to it from the selected DRB. */
export type Leaf = Readonly<{ path: MemberPath; member: Member; within: DrbId }>

const open = (tenant: Tenant, id: DrbId) => {
  const drb = tenant.get(id)
  return drb !== undefined && drb.life.state === 'open' ? drb : undefined
}

/** The members a selection reaches, pre-order by member order. A DRB not in use is not expanded; each DRB is expanded at most once, where the walk first reaches it. `onExpand` is told each expansion. / */
export function leavesOf(
  tenant: Tenant,
  selection: ResourceRef | null,
  onExpand: (drb: DrbId) => void = () => undefined,
): readonly Leaf[] {
  const leaves: Leaf[] = []
  const expanded = new Set<DrbId>()
  const visit = (id: DrbId, path: MemberPath): void => {
    if (expanded.has(id)) return
    expanded.add(id)
    const drb = open(tenant, id)
    if (drb === undefined) return
    onExpand(id)
    for (const member of drb.definition.members) {
      const at = [...path, member.id]
      if (member.ref.kind === DRB_KIND) visit(member.ref.identity as DrbId, at)
      else leaves.push({ path: at, member, within: id })
    }
  }
  if (selection?.kind === DRB_KIND) visit(selection.identity as DrbId, [])
  return leaves
}

/** The DRBs in use a selection reaches, the selected one first. Nothing is reached through one that is not in use. */
export function reach(tenant: Tenant, selection: ResourceRef | null): readonly DrbId[] {
  const reached: DrbId[] = []
  leavesOf(tenant, selection, id => reached.push(id))
  return reached
}

export function reachedFrom(tenant: Tenant, id: DrbId): readonly DrbId[] {
  const through = [...tenant.keys()].filter(
    each => each !== id && reach(tenant, { kind: DRB_KIND, identity: each }).includes(id),
  )
  return [id, ...through]
}

export type Derived = Readonly<{
  roots: readonly (DirectoryRoot & Readonly<{ from: MemberPath }>)[]
  layer: readonly (LayerSource & Readonly<{ from: MemberPath }>)[]
}>

/** What a session that selected a DRB gets, from what each leaf gives, in the order of `leaves`: a directory and a source appear once, where they first come. / */
export function deriveSelection(
  leaves: readonly Leaf[],
  contributionOf: (leaf: Leaf) => Contribution,
): Derived {
  const roots = new Map<string, Derived['roots'][number]>()
  const layer = new Map<string, Derived['layer'][number]>()
  for (const leaf of leaves) {
    const given = contributionOf(leaf)
    for (const root of given.roots)
      if (!roots.has(root.directory)) roots.set(root.directory, { ...root, from: leaf.path })
    for (const source of given.layer)
      if (!layer.has(source.key)) layer.set(source.key, { ...source, from: leaf.path })
  }
  return { roots: [...roots.values()], layer: [...layer.values()] }
}

/** The subscriptions of a consumer that its selection still reaches: the rest end. */
export function pruneSubscriptions(
  tenant: Tenant,
  selection: ResourceRef | null,
  subscribed: ReadonlySet<DrbId>,
): ReadonlySet<DrbId> {
  const reached = new Set(reach(tenant, selection))
  return new Set([...subscribed].filter(id => reached.has(id)))
}

/** The member a path names inside a DRB in use, from the outside in; null when a step is no member or leads through a DRB not in use. */
export function memberAt(
  tenant: Tenant,
  from: DrbId,
  path: MemberPath,
): Readonly<{ member: Member; within: DrbId }> | null {
  let within = from
  for (const [index, step] of path.entries()) {
    const member = open(tenant, within)?.definition.members.find(each => each.id === step)
    if (member === undefined) return null
    if (index === path.length - 1) return { member, within }
    if (member.ref.kind !== DRB_KIND) return null
    within = member.ref.identity as DrbId
  }
  return null
}
