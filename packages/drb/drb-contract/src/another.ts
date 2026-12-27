import { placeOf } from './attached.ts'
import type { PlacedMember } from './change.ts'
import { membersReached } from './derive.ts'
import { markReadonly, readsOnly } from './directory.ts'
import { pathBetween, type Tenant } from './graph.ts'
import { marksReading } from './marks.ts'
import {
  DRB_KIND,
  type DrbId,
  type Member,
  type MemberId,
  type MemberPath,
  type ReadingMark,
  type ResourceRef,
} from './values.ts'

/** A member for the one at this path: whether it is for reading only stays as it was there. */
export type PutAt = Omit<PlacedMember, 'role'> & Readonly<{ at: MemberPath }>
/** `mark`: what it lets be written is told, not worked out from what is beside it now. */
export type AnotherMember = PlacedMember & Readonly<{ mark?: ReadingMark }>

const keyOf = (within: DrbId, id: MemberId) => `${within}/${id}`

/** The members of another DRB like this one, with some put in place of others and some left out. A DRB in it that has one of those is written out as its members, wherever it is reached from: whole, it would bring back what was taken. It is so once, as in every walk; a released one stays whole, for it gives nothing. */
export function membersOfAnother(
  tenant: Tenant,
  from: DrbId,
  put: readonly PutAt[],
  leave: readonly MemberPath[],
):
  | Readonly<{ kind: 'members'; members: readonly AnotherMember[] }>
  | Readonly<{ kind: 'unnamed'; at: MemberPath }> {
  const reached = membersReached(tenant, from)
  const at = (path: MemberPath) => reached.find(each => each.path.join('/') === path.join('/'))
  const unnamed = [
    ...put.filter(each => at(each.at)?.state !== 'open').map(each => each.at),
    ...leave.filter(path => at(path) === undefined),
  ]
  if (unnamed[0] !== undefined) return { kind: 'unnamed', at: unnamed[0] }

  const puts = new Map<string, PutAt>()
  const places = new Map<string, ResourceRef>()
  for (const each of put) {
    const { within, member } = at(each.at)!
    puts.set(keyOf(within, member.id), each)
    places.set(placeOf(member.ref), each.ref)
  }
  const left = leave.map(path => at(path)!)
  const lefts = new Set(left.map(({ within, member }) => keyOf(within, member.id)))
  const touched = new Set([
    ...put.map(each => at(each.at)!.within),
    ...left.map(({ within }) => within),
  ])

  const asItIs = ({ id: _id, mark, ...member }: Member): AnotherMember => {
    if (!marksReading(member)) return member
    const lets = (mark?.lets ?? []).map(ref => places.get(placeOf(ref)) ?? ref)
    return { ...member, mark: { no: 1, lets } }
  }
  const inPlace = (member: Member, { at: _at, ref, ...told }: PutAt): AnotherMember => {
    const { role, mark } = asItIs(member)
    const read = markReadonly(ref, readsOnly(member.ref))
    return { ...told, ref: read, role, ...(mark === undefined ? {} : { mark }) }
  }
  const written = new Set<DrbId>()
  const membersOf = (id: DrbId): readonly AnotherMember[] => {
    if (written.has(id)) return []
    written.add(id)
    return tenant.get(id)!.definition.members.flatMap(member => {
      const key = keyOf(id, member.id)
      if (lefts.has(key)) return []
      const instead = puts.get(key)
      if (instead !== undefined) return [inPlace(member, instead)]
      const inner = member.ref.identity as DrbId
      const isWrittenOut =
        member.ref.kind === DRB_KIND &&
        tenant.get(inner)?.life.state === 'open' &&
        [...touched].some(each => pathBetween(tenant, inner, each) !== null)
      return isWrittenOut ? membersOf(inner) : [asItIs(member)]
    })
  }
  return { kind: 'members', members: membersOf(from) }
}
