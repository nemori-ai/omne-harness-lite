import type { DrbId, Member, MemberId, MemberPath, Tenant } from '@omne-harness/drb-contract'

/** The path of ids the names lead to, each name the id of a member or the name of the role of exactly one. */
export function pathOf(tenant: Tenant, from: DrbId, names: readonly string[]): MemberPath | string {
  const path: MemberId[] = []
  let within = from
  for (const name of names) {
    const members = tenant.get(within)?.definition.members ?? []
    const hits = members.filter((each: Member) => each.id === name || each.role.name === name)
    if (hits.length !== 1)
      return hits.length === 0 ? `no member "${name}"` : `"${name}" names several members`
    path.push(hits[0]!.id)
    within = hits[0]!.ref.identity as DrbId
  }
  return path
}
