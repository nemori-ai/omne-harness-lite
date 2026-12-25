import {
  admit,
  DEFINITION_LIMITS,
  DRB_KIND,
  placeOf,
  readsOnly,
  refusal,
  selectedDrb,
  standingOf,
  titleOf,
  type Asker,
  type Attached,
  type AttachOperation,
  type Consumers,
  type Drb,
  type DrbId,
  type Entry,
  type Json,
  type MemberId,
  type NewMember,
  type Outcome,
  type PlacedMember,
  type Reached,
  type ResourceRef,
  type Role,
  type Seen,
  type Selected,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable } from '../outcome.ts'
import { drbsIn } from '../txn.ts'
import { byItsPlace, markedPlaces } from './marks.ts'
import { liveOf, type DrbDependencies, type Live } from './context.ts'
import { placed } from './placed.ts'
import { isPlace, placesUnder, toldMembers } from './told.ts'

/** What is attached to a consumer now, with the DRB it is kept in while that one is in use. */
export type Now = Readonly<{
  consumer: string
  selected: Selected
  live: Live
  drb: Drb | undefined
  entries: readonly Entry[]
}>

const byItself = (member: PlacedMember): Reached => ({
  path: [],
  member: { id: 'm1' as MemberId, ...member },
  within: '' as DrbId,
  state: 'open',
})

async function entryOf(live: Live, id: MemberId | null, member: PlacedMember): Promise<Entry> {
  const told = await toldMembers(live.asking, [byItself(member)])
  const brings = told.map(({ selected }) => ({ ...selected, from: [], within: null }))
  return { id, member, brings: brings.filter(isPlace) }
}

async function entriesIn(live: Live, drb: Drb): Promise<readonly Entry[]> {
  const members = await placesUnder(live.asking, live.tenant, drb.id)
  return drb.definition.members.map(({ id, ...member }) => ({
    id,
    member,
    brings: members.filter(each => each.from[0] === id),
  }))
}

export async function readNow(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  consumer: string,
  named: readonly ResourceRef[] = [],
): Promise<Outcome<Now>> {
  const selected = await consumers.selected(asker.tenant, consumer)
  if (selected.kind === 'unavailable') return unavailable(selected.reason)
  const at = selected.value
  const id = selectedDrb(at)
  const ids = [...(id === null ? [] : [id]), ...drbsIn(named.map(ref => ({ ref })))]
  const live = await liveOf(deps, asker, ids)
  if (live.kind !== 'done') return live
  const drb = id === null ? undefined : live.value.tenant.get(id)
  const head = { consumer, selected: at, live: live.value, drb }
  if (at.kind === 'resource') {
    const role = { name: at.name.slice(-DEFINITION_LIMITS.roleName), purpose: '' }
    const resolved = await live.value.asking.resolve(at.ref)
    // One that cannot be told now may keep others from being written: it is written down as one that does.
    const open = resolved.state === 'found' && resolved.bars !== true
    const bars = open ? {} : { bars: true as const }
    const member = { ref: at.ref, role, directory: true, ...bars } as const
    return done({ ...head, entries: [await entryOf(live.value, null, member)] })
  }
  const open = drb?.life.state === 'open'
  return done({ ...head, entries: open ? await entriesIn(live.value, drb) : [] })
}

function seenOf({ selected, drb }: Now): Seen {
  switch (selected.kind) {
    case 'none':
      return selected
    case 'resource':
      return { kind: 'resource', ref: selected.ref }
    case 'drb':
      return { ...selected, revision: drb?.definition.revision ?? 0 }
  }
}

/** Each place once, where it first comes: one that any member marks for reading only is so. */
function attachedOf(now: Now, held: Attached['held']): Attached {
  const { drb, live, entries } = now
  const titled = (each: Drb) => ({ drb: each.id, title: titleOf(each.definition) })
  const all = placesOf(entries)
  const reading = new Set(all.filter(each => readsOnly(each.ref)).map(({ ref }) => placeOf(ref)))
  const first = new Map(all.toReversed().map(each => [placeOf(each.ref), each]))
  const places = [...new Set(all.map(({ ref }) => placeOf(ref)))].map(place => {
    const { ref, role, within, gave } = first.get(place)!
    const inner = within === null || within === drb?.id ? undefined : live.tenant.get(within)
    const brought = inner === undefined ? null : titled(inner)
    return { ref, role, brought, readonly: reading.has(place), gave }
  })
  const kept =
    drb?.life.state === 'open'
      ? { ...titled(drb), named: drb.definition.onlyFor === undefined }
      : null
  return { seen: seenOf(now), drb: kept, places, held }
}

/** What is attached, and every mark that keeps the consumer from writing. */
export async function shownOf(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
): Promise<Outcome<Attached>> {
  const read = await consumers.held(asker, now.consumer, [])
  if (read.kind !== 'read') return unavailable(read.reason)
  const texts = read.value.map(({ mark }) => mark)
  const marked = texts.length === 0 ? done(new Map()) : await markedPlaces(deps, asker, texts)
  if (marked.kind !== 'done') return marked
  const held = read.value.map(each => {
    const ref = byItsPlace(each.mark) ? marked.value.get(each.mark) : undefined
    return ref === undefined ? each : { ...each, ref }
  })
  return done(attachedOf(now, held))
}

export async function changedSince(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
): Promise<Outcome<never>> {
  const shown = await shownOf(deps, consumers, asker, now)
  if (shown.kind !== 'done') return shown
  return refused({
    ...refusal(
      'changed-since',
      'what is attached changed since you looked',
      'look at what is attached now, and ask again under a new request key',
    ),
    detail: { attached: shown.value as unknown as Json },
  })
}

function nameFor(roots: readonly Readonly<{ directory: string; name: string }>[], now: Now) {
  const [root] = roots
  if (root === undefined) return null
  const taken = now.entries.some(({ member }) => member.role.name === root.name)
  const name = taken || root.name === '' ? root.directory : root.name
  return name.slice(-DEFINITION_LIMITS.roleName)
}

const cannotBeUsed = (reason: string) =>
  refusal('cannot-be-used', `it cannot be used now: ${reason}`, 'attach it once it can be used')

async function resourceEntry(now: Now, what: ResourceRef, called?: Role): Promise<Outcome<Entry>> {
  const { asking } = now.live
  const role = called ?? {
    name: what.identity.slice(-DEFINITION_LIMITS.roleName),
    purpose: '',
  }
  const seen = await placed(asking, [{ ref: what, role }])
  if (seen.kind !== 'done') return seen
  const member = seen.value[0]!
  const entered = await entryOf(now.live, null, member)
  if (called !== undefined && member.directory === undefined) return done(entered)
  const { brings, ...entry } = entered
  const gave = brings[0]?.gave
  if (gave === undefined)
    return refused(
      refusal(
        'no-directory',
        `a ${what.kind} gives no directory to work in`,
        'adjust adds it to a DRB as something to use',
      ),
    )
  if (gave.state === 'unread') return unavailable(`it cannot be told now: ${gave.reason}`)
  if ('reason' in gave) return refused(cannotBeUsed(gave.reason))
  if (called !== undefined) return done(entered)
  const name = nameFor(gave.state === 'given' ? gave.roots : [], now) ?? role.name
  return done({
    ...entry,
    member: { ...member, role: { name, purpose: '' } },
    brings: brings.map(each => ({ ...each, role: { name, purpose: '' } })),
  })
}

export async function drbEntry(
  { live }: Now,
  ref: ResourceRef,
  called?: Role,
): Promise<Outcome<Entry>> {
  const id = ref.identity as DrbId
  const drb = live.tenant.get(id)
  const admission = admit('work', standingOf(drb))
  if (drb === undefined || admission.kind === 'refused')
    return refused(admission.kind === 'refused' ? admission.refusal : cannotBeUsed('it is gone'))
  const name = titleOf(drb.definition).slice(0, DEFINITION_LIMITS.roleName)
  const role = called ?? { name, purpose: '' }
  const brings = await placesUnder(live.asking, live.tenant, id)
  return done({ id: null, member: { ref, role }, brings })
}

export const placesOf = (entries: readonly Entry[]) => entries.flatMap(each => each.brings)

export const newEntry = (now: Now, { ref, role }: NewMember): Promise<Outcome<Entry>> =>
  ref.kind === DRB_KIND ? drbEntry(now, ref, role) : resourceEntry(now, ref, role)

/** Members taken over from a DRB: each stays, whether it can be used now or not. */
export async function takenOver(
  deps: DrbDependencies,
  asker: Asker,
  at: Now,
  members: readonly NewMember[],
): Promise<Outcome<readonly Entry[]>> {
  const live = await liveOf(deps, asker, drbsIn(members))
  if (live.kind !== 'done') return live
  const now = { ...at, live: live.value }
  const { asking } = now.live
  const entries: Entry[] = []
  for (const { ref, role } of members) {
    if (ref.kind === DRB_KIND) {
      const whole = await drbEntry(now, ref, role)
      if (whole.kind !== 'done') return whole
      entries.push(whole.value)
      continue
    }
    const seen = await placed(asking, [{ ref, role }])
    if (seen.kind !== 'done') return seen
    entries.push(await entryOf(now.live, null, seen.value[0]!))
  }
  return done(entries)
}

export async function addedBy(
  now: Now,
  operation: AttachOperation,
): Promise<Outcome<Entry | null>> {
  if (operation.kind !== 'attach' && operation.kind !== 'replace') return done(null)
  const { what } = operation
  if (what.kind === DRB_KIND) return drbEntry(now, what)
  // One that is attached already is not asked whether it can be used: it stays as it is.
  const held = placesOf(now.entries).some(each => placeOf(each.ref) === placeOf(what))
  const role = { name: what.identity, purpose: '' }
  return held
    ? done({ id: null, member: { ref: what, role }, brings: [] })
    : resourceEntry(now, what)
}
