import { markReadonly } from './directory.ts'
import { admit, standingOf } from './lifecycle.ts'
import { definitionProblem, type LimitRefusal } from './limits.ts'
import { namingOf, UNNAMED_MEMBER } from './naming.ts'
import {
  DRB_KIND,
  refusal,
  type Definition,
  type Drb,
  type DrbId,
  type Member,
  type MemberId,
  type Refusal,
  type ResourceRef,
  type Role,
  type SleepPolicy,
} from './values.ts'

/** The DRBs of one tenant by id. A deleted one has no definition left, so no edge leaves it. */
export type Tenant = ReadonlyMap<DrbId, Drb>

export type Change = Readonly<{
  title?: string
  purpose?: string
  scope?: string
  sleep?: SleepPolicy
  remove?: readonly MemberId[]
  add?: readonly Readonly<{ ref: ResourceRef; role: Role; at?: number }>[]
  move?: readonly Readonly<{ id: MemberId; to: number }>[]
  roles?: readonly Readonly<{ id: MemberId; role: Role }>[]
  readonly?: readonly Readonly<{ id: MemberId; readonly: boolean }>[]
}>

/** A change as it is asked for: a member is named by its id or by its role. */
export type NamedChange = Omit<Change, 'remove' | 'move' | 'roles' | 'readonly'> &
  Readonly<{
    remove?: readonly string[]
    move?: readonly Readonly<{ id: string; to: number }>[]
    roles?: readonly Readonly<{ id: string; role: Role }>[]
    readonly?: readonly Readonly<{ id: string; readonly: boolean }>[]
  }>

/** The change by the ids of these members. A name that is no id, and the role of none or of several, stays as it is: it is no member. */
export function changeById(members: readonly Member[], change: NamedChange): Change {
  const idOf = (name: string): MemberId => {
    if (members.some(({ id }) => id === name)) return name as MemberId
    const [only, ...more] = members.filter(({ role }) => role.name === name)
    return only === undefined || more.length > 0 ? (name as MemberId) : only.id
  }
  const { remove, move, roles, readonly, ...rest } = change
  return {
    ...rest,
    ...(remove === undefined ? {} : { remove: remove.map(idOf) }),
    ...(move === undefined ? {} : { move: move.map(each => ({ ...each, id: idOf(each.id) })) }),
    ...(roles === undefined ? {} : { roles: roles.map(each => ({ ...each, id: idOf(each.id) })) }),
    ...(readonly === undefined
      ? {}
      : { readonly: readonly.map(each => ({ ...each, id: idOf(each.id) })) }),
  }
}

/** A member as it is written down: with what its kind says of it at that moment. */
type Placed<T> = T & Readonly<{ directory?: true; bars?: true }>
export type PlacedMember = Placed<Readonly<{ ref: ResourceRef; role: Role }>>
export type PlacedChange = Omit<Change, 'add'> &
  Readonly<{ add?: readonly Placed<NonNullable<Change['add']>[number]>[] }>

export type AdjustRefusal =
  | Refusal<
      | 'not-found'
      | 'released'
      | 'stale-revision'
      | 'unknown-member'
      | 'cycle'
      | 'unnamed-member'
      | 'only-for-another'
      | 'no-directory'
    >
  | LimitRefusal
export type AdjustResult =
  | Readonly<{ kind: 'adjusted'; drb: Drb; added: readonly MemberId[]; touchesGraph: boolean }>
  | Readonly<{
      kind: 'refused'
      refusal: AdjustRefusal
      current?: number
      through?: readonly DrbId[]
    }>

const innerOf = (drb: Drb): readonly DrbId[] =>
  drb.definition.members
    .filter(member => member.ref.kind === DRB_KIND)
    .map(member => member.ref.identity as DrbId)

/** A path from one DRB to another over DRB members, or null. Released ones count: their definitions remain. */
export function pathBetween(tenant: Tenant, from: DrbId, to: DrbId): readonly DrbId[] | null {
  const seen = new Set<DrbId>()
  const walk = (at: DrbId, trail: readonly DrbId[]): readonly DrbId[] | null => {
    if (at === to) return [...trail, at]
    if (seen.has(at)) return null
    seen.add(at)
    const drb = tenant.get(at)
    if (drb === undefined || drb.life.state === 'deleted') return null
    for (const next of innerOf(drb)) {
      const found = walk(next, [...trail, at])
      if (found !== null) return found
    }
    return null
  }
  return walk(from, [])
}

const refuse = (
  refused: AdjustRefusal,
  more: Readonly<{ current?: number; through?: readonly DrbId[] }> = {},
): AdjustResult => ({ kind: 'refused', refusal: refused, ...more })
const unknownMember = (id: MemberId) =>
  refuse(
    refusal(
      'unknown-member',
      `no member ${id} in this DRB, by its id or as the role of one alone`,
      'show lists the members',
    ),
  )
const within = (at: number | undefined, length: number) =>
  Math.max(0, Math.min(at ?? length, length))

type Draft = { members: Member[]; minted: number; added: MemberId[]; touchesGraph: boolean }

function removeMembers(draft: Draft, ids: readonly MemberId[]): AdjustResult | null {
  for (const id of ids) {
    if (!draft.members.some(member => member.id === id)) return unknownMember(id)
    draft.members = draft.members.filter(member => member.id !== id)
  }
  return null
}

function addMembers(
  tenant: Tenant,
  self: DrbId,
  draft: Draft,
  adds: NonNullable<PlacedChange['add']>,
): AdjustResult | null {
  for (const { at, ...member } of adds) {
    const { ref } = member
    if (ref.kind === DRB_KIND) {
      const inner = ref.identity as DrbId
      if (tenant.get(inner)?.definition.onlyFor !== undefined) return refuse(UNNAMED_MEMBER)
      const back = inner === self ? [self] : pathBetween(tenant, inner, self)
      if (back !== null) {
        const through = [self, ...back]
        return refuse(
          refusal(
            'cycle',
            `adding it would make a cycle: ${through.join(' → ')}`,
            'leave one of them out',
          ),
          { through },
        )
      }
      draft.touchesGraph = true
    }
    draft.minted += 1
    const id = `m${String(draft.minted)}` as MemberId
    draft.members.splice(within(at, draft.members.length), 0, { id, ...member })
    draft.added.push(id)
  }
  return null
}

const NO_DIRECTORY = refusal(
  'no-directory',
  'only a member that gives a directory is marked for reading only',
  'show lists the members with their kinds',
)

function markMembers(draft: Draft, marks: NonNullable<Change['readonly']>): AdjustResult | null {
  for (const { id, readonly } of marks) {
    const at = draft.members.findIndex(member => member.id === id)
    const member = draft.members[at]
    if (member === undefined) return unknownMember(id)
    if (member.directory !== true) return refuse(NO_DIRECTORY)
    draft.members[at] = { ...member, ref: markReadonly(member.ref, readonly) }
  }
  return null
}

function moveAndRename(draft: Draft, change: Change): AdjustResult | null {
  for (const { id, to } of change.move ?? []) {
    const from = draft.members.findIndex(member => member.id === id)
    if (from < 0) return unknownMember(id)
    const [member] = draft.members.splice(from, 1)
    draft.members.splice(within(to, draft.members.length), 0, member!)
  }
  for (const { id, role } of change.roles ?? []) {
    const at = draft.members.findIndex(member => member.id === id)
    if (at < 0) return unknownMember(id)
    draft.members[at] = { ...draft.members[at]!, role }
  }
  return null
}

/** One adjustment of a DRB in use, at the revision the caller read: the revision goes up by exactly one. */
export function decideAdjust(
  tenant: Tenant,
  id: DrbId,
  expected: number,
  change: PlacedChange,
  now: Drb['updatedAt'],
): AdjustResult {
  const drb = tenant.get(id)
  const admission = admit('adjust', standingOf(drb))
  if (admission.kind === 'refused') return refuse(admission.refusal)
  const { definition } = drb as Drb
  if (definition.revision !== expected)
    return refuse(
      refusal(
        'stale-revision',
        `this DRB is at revision ${String(definition.revision)}`,
        'show reads it again',
      ),
      { current: definition.revision },
    )
  const draft: Draft = {
    members: [...definition.members],
    minted: (drb as Drb).minted,
    added: [],
    touchesGraph: false,
  }
  const refused =
    removeMembers(draft, change.remove ?? []) ??
    addMembers(tenant, id, draft, change.add ?? []) ??
    moveAndRename(draft, change) ??
    markMembers(draft, change.readonly ?? [])
  if (refused !== null) return refused
  const naming = change.title === undefined ? namingOf(definition) : { title: change.title }
  const next: Definition = {
    ...naming,
    revision: definition.revision + 1,
    purpose: change.purpose ?? definition.purpose,
    scope: change.scope ?? definition.scope,
    members: draft.members,
    sleep: change.sleep ?? definition.sleep,
  }
  const unfit = definitionProblem(next)
  if (unfit !== null) return refuse(unfit, { current: definition.revision })
  return {
    kind: 'adjusted',
    drb: { ...(drb as Drb), definition: next, minted: draft.minted, updatedAt: now },
    added: draft.added,
    touchesGraph: draft.touchesGraph,
  }
}

/** The DRBs that hold this one as a direct member and are awake: the reverse edges of the member graph. A sleeping one does not hear, nor pass on. */
export function holdersOf(tenant: Tenant, inner: DrbId): readonly DrbId[] {
  return [...tenant.values()]
    .filter(drb => standingOf(drb) === 'awake' && innerOf(drb).includes(inner))
    .map(drb => drb.id)
}

/** The DRBs awake that reach this one through members, nearest first, each once: the holders, then theirs. */
export function outersOf(tenant: Tenant, inner: DrbId): readonly DrbId[] {
  const seen = new Set<DrbId>([inner])
  const outers: DrbId[] = []
  for (let layer = [inner]; layer.length > 0;) {
    layer = [...new Set(layer.flatMap(each => holdersOf(tenant, each)))].filter(
      each => !seen.has(each),
    )
    for (const each of layer) seen.add(each)
    outers.push(...layer)
  }
  return outers
}
