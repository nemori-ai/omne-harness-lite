import type { Tenant } from './adjust.ts'
import type { Contribution, DirectoryRoot, LayerSource } from './resource.ts'
import {
  DRB_KIND,
  type Drb,
  type DrbId,
  type Member,
  type MemberPath,
  type ResourceRef,
} from './values.ts'

/** A member that is no DRB, with the path to it from the selected DRB. */
export type Leaf = Readonly<{ path: MemberPath; member: Member; within: DrbId }>

/** Where the walk stands on a member: `open`, it takes part; `closed`, it is written in a released DRB and gives nothing now; `gone`, it is a DRB whose definition is no longer there, so nothing can be told of what was in it. */
export type Reached = Leaf & Readonly<{ state: 'open' | 'closed' | 'gone' }>

const open = (tenant: Tenant, id: DrbId) => {
  const drb = tenant.get(id)
  return drb !== undefined && drb.life.state === 'open' ? drb : undefined
}

/** Every member written under a DRB in use, pre-order by member order, those of a released one too: a place is by the definition, not by what answers now. Each DRB is expanded at most once in use, where the walk first reaches it; `onExpand` is told each expansion. */
export function membersReached(
  tenant: Tenant,
  selection: DrbId,
  onExpand: (drb: DrbId) => void = () => undefined,
): readonly Reached[] {
  const reached: Reached[] = []
  const seen = { open: new Set<DrbId>(), closed: new Set<DrbId>() }
  const visit = (drb: Drb, path: MemberPath, state: 'open' | 'closed'): void => {
    const { id } = drb
    if (seen.open.has(id) || seen[state].has(id)) return
    seen[state].add(id)
    if (state === 'open') onExpand(id)
    for (const member of drb.definition.members) {
      const leaf = { path: [...path, member.id], member, within: id }
      if (member.ref.kind !== DRB_KIND) {
        reached.push({ ...leaf, state })
        continue
      }
      const inner = tenant.get(member.ref.identity as DrbId)
      if (inner === undefined || inner.life.state === 'deleted')
        reached.push({ ...leaf, state: 'gone' })
      else visit(inner, leaf.path, inner.life.state === 'open' ? state : 'closed')
    }
  }
  const from = open(tenant, selection)
  if (from !== undefined) visit(from, [], 'open')
  return reached
}

/** The members a selection reaches that take part now, in the order of the walk. */
export function leavesOf(
  tenant: Tenant,
  selection: ResourceRef | null,
  onExpand?: (drb: DrbId) => void,
): readonly Leaf[] {
  if (selection?.kind !== DRB_KIND) return []
  return membersReached(tenant, selection.identity as DrbId, onExpand)
    .filter(each => each.state === 'open')
    .map(({ path, member, within }) => ({ path, member, within }))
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

/** What a session that selected a DRB gets, from what each leaf gives, in the order of `leaves`: a directory and a source appear once, where they first come. A directory two of them give is read only when either gives it so. */
export function deriveSelection<L extends Leaf>(
  leaves: readonly L[],
  contributionOf: (leaf: L) => Contribution,
): Derived {
  const roots = new Map<string, Derived['roots'][number]>()
  const layer = new Map<string, Derived['layer'][number]>()
  for (const leaf of leaves) {
    const given = contributionOf(leaf)
    for (const root of given.roots) {
      const first = roots.get(root.directory)
      if (first === undefined || (first.writable && !root.writable))
        roots.set(root.directory, { ...root, from: first?.from ?? leaf.path })
    }
    for (const source of given.layer)
      if (!layer.has(source.key)) layer.set(source.key, { ...source, from: leaf.path })
  }
  return { roots: [...roots.values()], layer: [...layer.values()] }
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
