import { placeOf } from './attached.ts'
import type { PlacedChange } from './change.ts'
import { markReadonly, readsOnly } from './directory.ts'
import { pathBetween, type Tenant } from './graph.ts'
import { keptOf, marksReading } from './marks.ts'
import { UNNAMED_MEMBER } from './naming.ts'
import {
  DRB_KIND,
  refusal,
  type Actor,
  type Drb,
  type DrbId,
  type KeptMember,
  type Member,
  type MemberId,
  type Refusal,
  type ResourceRef,
} from './values.ts'

export type MembersRefusal = Refusal<
  | 'unknown-member'
  | 'cycle'
  | 'unnamed-member'
  | 'no-directory'
  | 'attached-otherwise'
  | 'only-a-person'
>
type Refused = Readonly<{
  kind: 'refused'
  refusal: MembersRefusal
  through?: readonly DrbId[]
}>
type Members = Readonly<{
  members: readonly Member[]
  kept: readonly KeptMember[]
  minted: number
  added: readonly MemberId[]
  touchesGraph: boolean
}>
type Draft = {
  members: Member[]
  kept: KeptMember[]
  minted: number
  added: MemberId[]
  touchesGraph: boolean
  marked: Set<MemberId>
  /** The places a person let be written: every mark here lets them from now on. */
  let: ResourceRef[]
}

const refuse = (refused: MembersRefusal): Refused => ({ kind: 'refused', refusal: refused })
const unknownMember = (id: MemberId) =>
  refuse(
    refusal(
      'unknown-member',
      `no member ${id} in this DRB, by its id or as the role of one alone`,
      'show lists the members',
    ),
  )
const NO_DIRECTORY = refuse(
  refusal(
    'no-directory',
    'only a member that gives a directory is marked for reading only',
    'show lists the members with their kinds',
  ),
)
export const ATTACHED_OTHERWISE = refusal(
  'attached-otherwise',
  'that is attached already, and what may be written in it differs',
  'set-readonly changes what may be written in it',
)
export const ONLY_A_PERSON = refusal(
  'only-a-person',
  'it is marked for reading only, and only a person lets it be written again',
  'ask the person to change it in the interface; it stays readable',
)

const within = (at: number | undefined, length: number) =>
  Math.max(0, Math.min(at ?? length, length))
const bare = ({ mark: _mark, ...member }: Member): Member => ({
  ...member,
  ref: markReadonly(member.ref, false),
})

/** Marks some members at a revision: each lets what may be written beside it then. */
export function markedAt(
  members: readonly Member[],
  which: (member: Member) => boolean,
  no: number,
): readonly Member[] {
  if (!members.some(which)) return members
  const lets = members
    .filter(each => each.directory === true && !marksReading(each) && !which(each))
    .map(({ ref }) => ref)
  return members.map(member =>
    which(member) ? { ...member, ref: markReadonly(member.ref, true), mark: { no, lets } } : member,
  )
}

function letting<T extends Member>(member: T, places: readonly ResourceRef[]): T {
  const { mark } = member
  if (mark === undefined) return member
  const known = new Set(mark.lets.map(placeOf))
  const more = places.filter(place => !known.has(placeOf(place)))
  return more.length === 0
    ? member
    : { ...member, mark: { ...mark, lets: [...mark.lets, ...more] } }
}

function setReadonly(draft: Draft, id: MemberId, readonly: boolean, by: Actor): Refused | null {
  const at = draft.members.findIndex(member => member.id === id)
  const taken = draft.kept.find(member => member.id === id)
  const person = by.kind === 'person'
  if (at < 0 && (taken === undefined || readonly)) return unknownMember(id)
  const member = draft.members[at] ?? taken!
  if (member.directory !== true) return NO_DIRECTORY
  if (readonly) {
    draft.marked.add(id)
    return null
  }
  if (!marksReading(member) && !draft.marked.has(id)) {
    if (taken !== undefined) return unknownMember(id)
    // It may lie in a place for reading only: a person who says it may be written lets it be there.
    if (person) draft.let.push(member.ref)
    return null
  }
  if (!person) return refuse(ONLY_A_PERSON)
  draft.let.push(markReadonly(member.ref, false))
  if (at >= 0) draft.members[at] = bare(member)
  // What it keeps from being written by what it is stays until it is taken away for good.
  if (taken !== undefined)
    draft.kept = draft.kept.flatMap(each => {
      if (each !== taken) return [each]
      return taken.bars === true ? [bare(taken)] : []
    })
  return null
}

function removeMembers(
  draft: Draft,
  tenant: Tenant,
  ids: readonly MemberId[],
  by: Actor,
): Refused | null {
  for (const id of ids) {
    const member = draft.members.find(each => each.id === id)
    if (member === undefined) {
      if (by.kind !== 'person' || !draft.kept.some(each => each.id === id)) return unknownMember(id)
      draft.kept = draft.kept.filter(each => each.id !== id)
      continue
    }
    draft.members = draft.members.filter(each => each !== member)
    const kept = by.kind === 'person' ? null : keptOf(each => tenant.get(each), member)
    if (kept !== null) draft.kept.push(kept)
  }
  return null
}

type Add = NonNullable<PlacedChange['add']>[number]

function innerRefused(tenant: Tenant, self: DrbId, inner: DrbId): Refused | null {
  if (tenant.get(inner)?.definition.onlyFor !== undefined) return refuse(UNNAMED_MEMBER)
  const back = inner === self ? [self] : pathBetween(tenant, inner, self)
  if (back === null) return null
  const through = [self, ...back]
  const cycle = refusal(
    'cycle',
    `adding it would make a cycle: ${through.join(' → ')}`,
    'leave one of them out',
  )
  return { ...refuse(cycle), through }
}

/** One that was taken away and kept comes back as it was, marked still, unless a person attaches it to be written. */
function comesBack(draft: Draft, { at, role, ref }: Add, by: Actor): boolean {
  const place = placeOf(ref)
  const taken = draft.kept.find(each => placeOf(each.ref) === place)
  if (taken === undefined) return false
  const { inside: _inside, ...member } = taken
  draft.kept = draft.kept.filter(each => each !== taken)
  draft.members.splice(within(at, draft.members.length), 0, { ...member, role })
  draft.added.push(member.id)
  if (ref.kind === DRB_KIND) draft.touchesGraph = true
  if (by.kind === 'person' && !readsOnly(ref)) setReadonly(draft, member.id, false, by)
  else if (readsOnly(ref) && !marksReading(taken)) draft.marked.add(member.id)
  return true
}

function addMembers(
  draft: Draft,
  tenant: Tenant,
  self: DrbId,
  adds: readonly Add[],
  by: Actor,
): Refused | null {
  for (const add of adds) {
    const { at, ...given } = add
    const { ref } = given
    if (ref.kind === DRB_KIND) {
      const refused = innerRefused(tenant, self, ref.identity as DrbId)
      if (refused !== null) return refused
    }
    if (comesBack(draft, add, by)) continue
    const once = given.directory === true || ref.kind === DRB_KIND
    const held = once ? draft.members.find(each => placeOf(each.ref) === placeOf(ref)) : undefined
    if (held !== undefined) {
      const reads = marksReading(held) || draft.marked.has(held.id)
      const person = by.kind === 'person'
      if (reads !== readsOnly(ref) && (!reads || !person)) return refuse(ATTACHED_OTHERWISE)
      if (person && !readsOnly(ref) && ref.kind !== DRB_KIND) setReadonly(draft, held.id, false, by)
      continue
    }
    draft.minted += 1
    const id = `m${String(draft.minted)}` as MemberId
    const marked = given.directory === true && readsOnly(ref)
    draft.members.splice(within(at, draft.members.length), 0, {
      id,
      ...given,
      ref: marked ? markReadonly(ref, false) : ref,
    })
    draft.added.push(id)
    if (ref.kind === DRB_KIND) draft.touchesGraph = true
    if (marked) draft.marked.add(id)
    else if (by.kind === 'person' && given.directory === true) draft.let.push(ref)
  }
  return null
}

function moveAndRename(draft: Draft, { move, roles }: PlacedChange): Refused | null {
  for (const { id, to } of move ?? []) {
    const from = draft.members.findIndex(member => member.id === id)
    if (from < 0) return unknownMember(id)
    const [member] = draft.members.splice(from, 1)
    draft.members.splice(within(to, draft.members.length), 0, member!)
  }
  for (const { id, role } of roles ?? []) {
    const at = draft.members.findIndex(member => member.id === id)
    if (at < 0) return unknownMember(id)
    draft.members[at] = { ...draft.members[at]!, role }
  }
  return null
}

/** What a change makes of the members of a DRB, and of those kept beside them. */
export function changeMembers(
  tenant: Tenant,
  { id, definition, minted }: Drb,
  change: PlacedChange,
  by: Actor,
  revision: number,
): (Members & Readonly<{ kind: 'changed' }>) | Refused {
  const draft: Draft = {
    members: [...definition.members],
    kept: [...(definition.kept ?? [])],
    minted,
    added: [],
    touchesGraph: false,
    marked: new Set(),
    let: [],
  }
  const refused =
    removeMembers(draft, tenant, change.remove ?? [], by) ??
    addMembers(draft, tenant, id, change.add ?? [], by) ??
    moveAndRename(draft, change) ??
    (change.readonly ?? []).reduce<Refused | null>(
      (no, { id: which, readonly }) => no ?? setReadonly(draft, which, readonly, by),
      null,
    )
  if (refused !== null) return refused
  const { marked, let: lets, added, touchesGraph } = draft
  const members = markedAt(draft.members, each => marked.has(each.id), revision)
  return {
    kind: 'changed',
    members: members.map(each => letting(each, lets)),
    kept: draft.kept.map(each => letting(each, lets)),
    minted: draft.minted,
    added,
    touchesGraph,
  }
}
