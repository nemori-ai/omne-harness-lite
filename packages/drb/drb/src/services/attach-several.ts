import {
  attachedAs,
  changeById,
  decideAdjust,
  DRB_KIND,
  insideAnother,
  isSameDirectory,
  namesIn,
  readsOnly,
  refusal,
  type Actor,
  type Asker,
  type AttachMake,
  type Consumers,
  type Drb,
  type DrbId,
  type Entry,
  type GivenBy,
  type MemberId,
  type NamedChange,
  type Outcome,
  type PlacedChange,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import { adjustRefused, done, refused } from '../outcome.ts'
import {
  holdingBy,
  kept,
  NEVER_SLEEPS,
  NO_WORDS,
  sourceOf,
  unchanged,
  type OperationKind,
  type Planned,
} from './attach-plan.ts'
import { newEntry, placesOf, takenOver, type Now } from './attached-now.ts'
import type { DrbDependencies } from './context.ts'
import { derivedFrom } from './derived.ts'
import { directoriesIn } from './told.ts'
import { named, unmarkable } from './placed.ts'

const HAS_NONE = refusal(
  'not-attached',
  'this session has no DRB, and nothing attached under that name',
  'create with use and no title attaches what it lists',
)
const NAME_APART = refusal(
  'name-it-apart',
  'others work with this DRB, so the rest of this change goes to a copy for this session, which takes no title',
  'give the title in a call of its own',
)

/** What is attached as a DRB, so that a change reads the same wherever it is kept. */
function heldAs({ consumer, drb, entries }: Now, tenant: Asker['tenant']): Drb {
  if (drb?.life.state === 'open') return drb
  const members = entries.map(({ member }, at) => ({
    id: `m${String(at + 1)}` as MemberId,
    ...member,
  }))
  const at = '' as Drb['createdAt']
  const naming = { title: '', onlyFor: consumer } as const
  return {
    id: '' as DrbId,
    tenant,
    definition: { ...naming, revision: 1, ...NO_WORDS, members, sleep: NEVER_SLEEPS },
    minted: members.length,
    createdBy: { kind: 'system', component: 'drb' },
    derivedFrom: null,
    life: { state: 'open', sleep: 'awake' },
    createdAt: at,
    updatedAt: at,
  }
}

function broughtUnder({ entries, drb }: Now, change: NamedChange, held: Drb): DrbId | undefined {
  const top = held.definition.members.flatMap(({ id, role }) => [id as string, role.name])
  const own = entries.flatMap(({ member, brings }) =>
    member.ref.kind === DRB_KIND ? [] : directoriesIn(brings),
  )
  const lost = namesIn(change).filter(
    name => !top.includes(name) && !own.some(each => isSameDirectory(each, name)),
  )
  const brought = placesOf(entries).find(
    each =>
      each.within !== null && each.within !== drb?.id && lost.some(name => isCalled(each, name)),
  )
  return brought?.within ?? undefined
}

const isCalled = (place: SelectedMember, name: string) =>
  place.role.name === name || directoriesIn([place]).some(each => isSameDirectory(each, name))

/** The directories the members of what is held give by themselves; one that holds a DRB is not called by what that one brings. */
const givenBy = ({ entries }: Now, { definition }: Drb): readonly GivenBy[] =>
  entries.flatMap(({ member, brings }, at) =>
    member.ref.kind === DRB_KIND
      ? []
      : directoriesIn(brings).map(directory => ({ id: definition.members[at]!.id, directory })),
  )

const isEmpty = (change: PlacedChange) =>
  Object.values(change).every(each => Array.isArray(each) && each.length === 0)

function kindsIn(change: PlacedChange): readonly OperationKind[] {
  const { remove = [], add = [], move = [], readonly = [] } = change
  return [
    ...(remove.length > 0 ? (['detach'] as const) : []),
    ...add.map(({ at }) => (at === undefined ? 'attach' : 'make-main')),
    ...(move.length > 0 ? (['make-main'] as const) : []),
    ...(readonly.length > 0 ? (['set-readonly'] as const) : []),
  ]
}

/** What several changes in one make of what is attached, by the same table as one operation. */
export async function plannedAdjust(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  now: Now,
  asked: NamedChange,
): Promise<Outcome<Planned>> {
  const held = heldAs(now, asker.tenant)
  const inner = broughtUnder(now, asked, held)
  if (inner !== undefined) return refused(insideAnother(inner).refusal)
  const byId = changeById(held.definition.members, asked, givenBy(now, held))
  const stays = now.entries.filter(
    (_entry, at) => byId.remove?.includes(held.definition.members[at]!.id) !== true,
  )
  const added: Entry[] = []
  const add: NonNullable<PlacedChange['add']>[number][] = []
  for (const { at, ...written } of byId.add ?? []) {
    const read = await named(now.live.asking, written)
    if (read.kind !== 'done') return read
    const member = read.value
    const standing = attachedAs(stays, member.ref)
    if (standing.kind === 'refused') return refused(standing.refusal)
    if (standing.kind === 'unchanged') continue
    const entry = await newEntry(now, member)
    if (entry.kind !== 'done') return entry
    added.push(entry.value)
    add.push({ ...entry.value.member, ...(at === undefined ? {} : { at }) })
  }
  for (const { id, readonly } of byId.readonly ?? []) {
    const marked = readonly ? held.definition.members.find(each => each.id === id) : undefined
    const unfit = marked && (await unmarkable(now.live.asking, marked.ref))
    if (unfit) return refused(unfit)
  }
  const change: PlacedChange = { ...byId, add }
  if (isEmpty(change)) return done(unchanged(now))
  const tenant = new Map(now.live.tenant).set(held.id, held)
  const result = decideAdjust(tenant, held.id, held.definition.revision, change, by, held.updatedAt)
  if (result.kind === 'refused')
    return now.entries.length === 0 && now.drb === undefined
      ? refused(HAS_NONE)
      : adjustRefused(result)
  const { definition } = result.drb
  const before = new Map(held.definition.members.map(({ id }, at) => [id, now.entries[at]!]))
  const after = definition.members.map(({ id, ...member }): Entry => {
    const at = result.added.indexOf(id)
    if (at >= 0) return added[at]!
    const entry = before.get(id)!
    const marked = readsOnly(member.ref) !== readsOnly(entry.member.ref)
    const brings = marked ? entry.brings.map(each => ({ ...each, ref: member.ref })) : entry.brings
    return { ...entry, member, brings }
  })
  const how = await holdingBy(consumers, asker, now, kindsIn(change), 'together')
  if (how.kind !== 'done') return how
  if (sourceOf(now) === undefined && how.value.how === 'adjust') return refused(HAS_NONE)
  if (how.value.how === 'make' && change.title !== undefined) return refused(NAME_APART)
  const from = sourceOf(now)
  const wanted = { ...how.value, after, named: added, change, words: definition, from }
  return kept(deps, consumers, asker, now, wanted)
}

const HAS_ITS_OWN = refusal(
  'already-attached',
  'this session has a DRB already',
  'adjust without drb adds to it; use selects another in its place',
)

/** Several attached at once to a consumer that has no DRB, after what it selected by itself; or a copy of a DRB for it, in place of the one it has. */
export async function plannedMake(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
  { add, derive, purpose, scope }: AttachMake,
): Promise<Outcome<Planned>> {
  const drb = sourceOf(now)
  if (drb !== undefined && (derive === undefined || drb.definition.onlyFor === now.consumer))
    return refused(HAS_ITS_OWN)
  const taken = derive === undefined ? done(null) : await derivedFrom(deps, asker, derive)
  if (taken.kind !== 'done') return taken
  const copied = await takenOver(deps, asker, now, taken.value?.members ?? [])
  if (copied.kind !== 'done') return copied
  const first = now.selected.kind === 'resource' ? now.entries : []
  const held = (entries: readonly Entry[], { member }: Entry) => attachedAs(entries, member.ref)
  const named: Entry[] = []
  const put = (entry: Entry) => {
    const standing = held([...first, ...named], entry)
    if (standing.kind === 'free') named.push(entry)
    return standing.kind === 'refused' ? refused(standing.refusal) : null
  }
  for (const entry of copied.value) {
    const no = put(entry)
    if (no !== null) return no
  }
  for (const member of add) {
    const entry = await newEntry(now, member)
    if (entry.kind !== 'done') return entry
    const no = put(entry.value)
    if (no !== null) return no
  }
  const after = [...first, ...named]
  const rest = { change: {}, along: [], words: { purpose, scope }, from: taken.value?.from }
  const wanted = { holding: 'nothing', how: 'make', after, named, ...rest } as const
  return named.length === 0 ? done(unchanged(now)) : kept(deps, consumers, asker, now, wanted)
}
