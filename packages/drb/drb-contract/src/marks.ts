import { readsOnly } from './directory.ts'
import {
  DRB_KIND,
  drbIdSchema,
  memberIdSchema,
  type Drb,
  type DrbId,
  type KeptMember,
  type MarkNo,
  type Member,
  type MemberPath,
  type ResourceRef,
} from './values.ts'

/** What keeps a place from being written, by where a consumer met it: the DRB it selected, the members it leads through, and which time it was marked. Marking again makes another one. */
export type Mark = Readonly<{ root: DrbId; path: MemberPath; no: MarkNo }>

export const markText = ({ root, path, no }: Mark): string =>
  `${root}/${path.join('/')}#${String(no)}`

/** Null: not a text `markText` gave. */
export function parseMark(text: string): Mark | null {
  const [, where = '', no = ''] = /^([^#]+)#(bars|[1-9]\d*)$/u.exec(text) ?? []
  const [root, ...steps] = where.split('/')
  const drb = drbIdSchema.safeParse(root)
  const path = steps.map(step => memberIdSchema.safeParse(step))
  if (!drb.success || path.length === 0 || path.some(step => !step.success)) return null
  return { root: drb.data, path: path.map(step => step.data!), no: no === 'bars' ? no : Number(no) }
}

/** A DRB by its identity, a deleted one too: it says yet what it keeps from being written. */
export type Finding = (id: DrbId) => Drb | undefined

/** `attached`: no agent took away a member it leads through. */
export type FoundMark = Readonly<{
  mark: Mark
  ref: ResourceRef
  name: string
  lets: readonly ResourceRef[]
  attached: boolean
}>

/** Only a member that gives a directory is marked: another kind may say something of its own by the same word. */
export const marksReading = ({ directory, ref }: Pick<Member, 'directory' | 'ref'>): boolean =>
  directory === true && readsOnly(ref)
const nosOf = (member: Member): readonly MarkNo[] => [
  ...(marksReading(member) ? [member.mark?.no ?? 1] : []),
  ...(member.bars === true ? (['bars'] as const) : []),
]
const heldIn = (drb: Drb): readonly KeptMember[] => [
  ...drb.definition.members,
  ...(drb.definition.kept ?? []),
]

/** Every mark a DRB has, its own and those of the DRBs in it, a member an agent took away included. Each DRB is gone through once, where it is first reached. */
export function marksIn(find: Finding, root: DrbId): readonly FoundMark[] {
  const found: FoundMark[] = []
  const seen = new Set<DrbId>()
  const visit = (id: DrbId, path: MemberPath, attached: boolean): void => {
    const drb = find(id)
    if (drb === undefined || seen.has(id)) return
    seen.add(id)
    const taken = new Set(drb.definition.kept ?? [])
    for (const member of heldIn(drb)) {
      const at = [...path, member.id]
      const stays = attached && !taken.has(member)
      const { ref, role } = member
      const said = { ref, name: role.name, lets: member.mark?.lets ?? [], attached: stays }
      for (const no of nosOf(member)) found.push({ mark: { root, path: at, no }, ...said })
      if (ref.kind !== DRB_KIND) continue
      if (taken.has(member))
        for (const { path: below, no } of member.inside ?? []) {
          const mark = { root, path: [...at, ...below], no }
          const each = standingMark(find, mark)
          if (each !== null) found.push({ ...each, attached: false })
        }
      else visit(ref.identity as DrbId, at, stays)
    }
  }
  visit(root, [], true)
  return found
}

/** The mark as it is now; null when a person took it off, or took away what it leads through. */
export function standingMark(find: Finding, mark: Mark): FoundMark | null {
  let id = mark.root
  let attached = true
  for (const [at, step] of mark.path.entries()) {
    const drb = find(id)
    if (drb === undefined) return null
    const member = heldIn(drb).find(each => each.id === step)
    if (member === undefined) return null
    attached &&= drb.definition.members.some(each => each.id === step)
    if (at === mark.path.length - 1) {
      if (!nosOf(member).includes(mark.no)) return null
      const { ref, role } = member
      return { mark, ref, name: role.name, lets: member.mark?.lets ?? [], attached }
    }
    id = member.ref.identity as DrbId
  }
  return null
}

/** The member as it stays in the definition when an agent takes it away; null when it keeps nothing from being written. */
export function keptOf(find: Finding, member: Member): KeptMember | null {
  if (nosOf(member).length > 0) return member
  if (member.ref.kind !== DRB_KIND) return null
  const inside = marksIn(find, member.ref.identity as DrbId).map(({ mark: { path, no } }) => ({
    path,
    no,
  }))
  return inside.length === 0 ? null : { ...member, inside }
}
