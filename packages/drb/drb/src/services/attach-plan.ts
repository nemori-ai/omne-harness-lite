import {
  aloneIn,
  applied,
  askedOfOthers,
  attachedAs,
  changeById,
  decideAdjust,
  DRB_KIND,
  holdingOf,
  howOf,
  insideAnother,
  keepingOf,
  placeOf,
  reachedFrom,
  readsOnly,
  refusal,
  type Actor,
  type Asker,
  type AttachDone,
  type AttachInput,
  type AttachMake,
  type AttachOperation,
  type Consumers,
  type Definition,
  type Drb,
  type DrbId,
  type Entry,
  type Holding,
  type MemberId,
  type NamedChange,
  type Outcome,
  type PlacedChange,
  type Selecting,
  type Way,
} from '@omne-harness/drb-contract'
import { adjustRefused, done, refused, unavailable } from '../outcome.ts'
import type { AttachCommand } from '../transactions/attach.ts'
import type { NewDrb } from '../transactions/manage.ts'
import { addedBy, newEntry, placesOf, takenOver, type Now } from './attached-now.ts'
import type { DrbDependencies } from './context.ts'
import { derivedFrom } from './derived.ts'
import { unmarkable } from './placed.ts'

type Put = AttachCommand['put']
export type Planned = Readonly<{
  put: Put
  done: Omit<AttachDone, 'unfinished'>
  after: readonly Entry[]
  named: readonly Entry[]
}>
const unchanged = ({ entries }: Now): Planned => ({
  put: { kind: 'nothing' },
  done: { changed: false, stands: null, along: [] },
  after: entries,
  named: [],
})
export const instead = (stands: Selecting, entries: readonly Entry[]): Planned => ({
  put: { kind: 'nothing' },
  done: { changed: true, stands, along: [] },
  after: entries,
  named: entries,
})

/** A DRB is attached as it is, in place of everything else, when nothing is attached or it replaces what is. */
function wholeOf(now: Now, operation: AttachOperation, added: Entry | null): Planned | null {
  const bare = now.selected.kind !== 'resource' && now.drb?.life.state !== 'open'
  const whole = operation.kind === 'replace' || bare
  if (added?.member.ref.kind !== DRB_KIND || !whole) return null
  const drb = added.member.ref.identity as DrbId
  return now.drb?.id === drb ? unchanged(now) : instead({ kind: 'drb', drb }, [added])
}

async function othersOf(
  consumers: Consumers,
  asker: Asker,
  { consumer, drb, live }: Now,
): Promise<Outcome<readonly string[]>> {
  if (drb === undefined) return done([])
  const using = await consumers.using(asker.tenant, reachedFrom(live.tenant, drb.id))
  if (using.kind === 'unavailable') return unavailable(using.reason)
  return done(using.value.map(each => each.ref).filter(ref => ref !== consumer))
}

const NEVER_SLEEPS = { kind: 'never', reason: 'it follows the session it is for' } as const

type Words = Pick<Definition, 'purpose' | 'scope'>
/** What a list of places comes to: the way it is held, the change it takes there, and what a new DRB for it says and comes from. */
type Wanted = Readonly<{
  holding: Holding
  how: 'make' | 'adjust'
  after: readonly Entry[]
  named: readonly Entry[]
  change: PlacedChange
  along: readonly string[]
  words: Words
  from: Drb | undefined
}>

async function kept(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
  { holding, how, after, named, change, along, words, from }: Wanted,
): Promise<Outcome<Planned>> {
  // What is given a name stays a DRB, whatever is left in it.
  const alone = change.title === undefined ? aloneIn(holding, how, after) : null
  const selectable = alone === null ? null : await consumers.selectable(asker, alone)
  if (selectable?.kind === 'unavailable') return unavailable(selectable.reason)
  const keeping = keepingOf(holding, how, after, selectable?.value === true ? alone : null)
  switch (keeping.kind) {
    case 'select':
      return done({ ...instead(keeping.to, after), named })
    case 'adjust': {
      const { id, definition } = now.drb as Drb
      const put = { kind: 'adjust', id, expected: definition.revision, change } as const
      return done({ put, done: { changed: true, stands: null, along }, after, named })
    }
    case 'make': {
      const drb: NewDrb = {
        id: deps.mint(),
        tenant: asker.tenant,
        title: '',
        onlyFor: now.consumer,
        purpose: words.purpose,
        scope: words.scope,
        members: after.map(each => each.member),
        sleep: NEVER_SLEEPS,
        derivedFrom:
          from === undefined ? null : { drb: from.id, revision: from.definition.revision },
      }
      const stands = { kind: 'drb', drb: drb.id } as const
      const outcome = { changed: true, stands, along: [] }
      return done({ put: { kind: 'make', drb }, done: outcome, after, named })
    }
  }
}

const NO_WORDS: Words = { purpose: '', scope: '' }
/** A DRB that is not in use holds nothing: what is made next does not come from it. */
const sourceOf = ({ drb }: Now): Drb | undefined => (drb?.life.state === 'open' ? drb : undefined)

type OperationKind = AttachOperation['kind']

/** How these operations are done where it is kept: who else uses that is read only when it matters to one of them. */
async function holdingBy(
  consumers: Consumers,
  asker: Asker,
  now: Now,
  kinds: readonly OperationKind[],
  way: Way | null,
): Promise<Outcome<Pick<Wanted, 'holding' | 'how' | 'along'>>> {
  const named = now.drb?.definition.onlyFor === undefined
  const matters = now.drb !== undefined && kinds.some(kind => askedOfOthers(named, kind))
  const others = matters ? await othersOf(consumers, asker, now) : done([])
  if (others.kind !== 'done') return others
  const holding =
    now.selected.kind === 'resource'
      ? 'resource'
      : holdingOf(now.consumer, now.drb, others.value.length)
  const hows = kinds.map(kind => howOf(holding, kind, way, others.value))
  for (const how of hows) if (typeof how !== 'string') return refused(how.refusal)
  const how = hows.includes('make') ? 'make' : 'adjust'
  return done({ holding, how, along: named && how === 'adjust' ? others.value : [] })
}

/** What an operation makes of what is attached now, by the table of how it is held; nothing is written yet. */
export async function planned(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
  { operation, way }: AttachInput,
): Promise<Outcome<Planned>> {
  const added = await addedBy(now, operation)
  if (added.kind !== 'done') return added
  const whole = wholeOf(now, operation, added.value)
  if (whole !== null) return done(whole)
  const result = applied(now.entries, operation, added.value)
  if (result.kind === 'refused') return refused(result.refusal)
  if (result.kind === 'unchanged') return done(unchanged(now))
  const { entries: after, change } = result
  if (operation.kind === 'set-readonly' && operation.readonly) {
    const unfit = await unmarkable(now.live.asking, operation.what)
    if (unfit !== null) return refused(unfit)
  }
  const named = added.value === null || !after.includes(added.value) ? [] : [added.value]
  const held = await holdingBy(consumers, asker, now, [operation.kind], way ?? null)
  if (held.kind !== 'done') return held
  const from = sourceOf(now)
  const words = from?.definition ?? NO_WORDS
  return kept(deps, consumers, asker, now, { ...held.value, after, named, change, words, from })
}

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

/** What the DRB a name leads into brings, when no member at the top has that name. */
function broughtUnder({ entries, drb }: Now, change: NamedChange, held: Drb): DrbId | undefined {
  const { remove = [], move = [], roles = [], readonly = [] } = change
  const names = [...remove, ...[...move, ...roles, ...readonly].map(({ id }) => id)]
  const top = held.definition.members.flatMap(({ id, role }) => [id as string, role.name])
  const lost = names.filter(name => !top.includes(name))
  const brought = placesOf(entries).find(
    ({ within, role }) => within !== null && within !== drb?.id && lost.includes(role.name),
  )
  return brought?.within ?? undefined
}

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
  now: Now,
  asked: NamedChange,
): Promise<Outcome<Planned>> {
  const held = heldAs(now, asker.tenant)
  const inner = broughtUnder(now, asked, held)
  if (inner !== undefined) return refused(insideAnother(inner).refusal)
  const byId = changeById(held.definition.members, asked)
  const added: Entry[] = []
  const add: NonNullable<PlacedChange['add']>[number][] = []
  for (const { at, ...member } of byId.add ?? []) {
    const standing = attachedAs(now.entries, member.ref)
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
  const result = decideAdjust(tenant, held.id, held.definition.revision, change, held.updatedAt)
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
  by: Actor,
  now: Now,
  { add, derive, purpose, scope }: AttachMake,
): Promise<Outcome<Planned>> {
  const drb = sourceOf(now)
  if (drb !== undefined && (derive === undefined || drb.definition.onlyFor === now.consumer))
    return refused(HAS_ITS_OWN)
  const taken =
    derive === undefined ? done(null) : await derivedFrom(deps, asker, by, { ...derive, add })
  if (taken.kind !== 'done') return taken
  const copied = await takenOver(now, taken.value?.members ?? [])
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

/** What the kinds say is not done yet in the places a plan takes away. */
export async function unfinishedIn({ entries, live }: Now, { after }: Planned) {
  const stays = new Set(placesOf(after).map(each => placeOf(each.ref)))
  const gone = placesOf(entries).filter(each => !stays.has(placeOf(each.ref)))
  const said = await Promise.all(gone.map(each => live.asking.availability(each.ref)))
  return said.flatMap(({ unfinished }) => (unfinished === undefined ? [] : [unfinished]))
}
