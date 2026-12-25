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
  type Outcome,
  type PlacedMember,
  type Reached,
  type ResourceRef,
  type Seen,
  type Selected,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable } from '../outcome.ts'
import { liveOf, type DrbDependencies, type Live } from './context.ts'
import { isPlace, placesUnder } from './guard.ts'
import { placed } from './placed.ts'
import { GONE, toldMembers } from './told.ts'

/** What is attached to a consumer now, with the DRB it is kept in while that one is in use. */
export type Now = Readonly<{
  consumer: string
  selected: Selected
  live: Live
  drb: Drb | undefined
  entries: readonly Entry[]
  /** The places it had: of a DRB that is not in use any more too, which has no entries. */
  had: readonly SelectedMember[]
}>

/** One member that is written nowhere yet, or was selected by itself, as the walk would reach it. */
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

/** A DRB that is gone cannot say what it kept from being written. */
const gonePlace = (id: DrbId): SelectedMember => ({
  from: [],
  within: null,
  ref: { kind: DRB_KIND, identity: id },
  role: { name: id, purpose: '' },
  directory: true,
  gave: { state: 'unread', reason: GONE },
})

export async function readNow(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  consumer: string,
): Promise<Outcome<Now>> {
  const selected = await consumers.selected(asker.tenant, consumer)
  if (selected.kind === 'unavailable') return unavailable(selected.reason)
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const at = selected.value
  const id = selectedDrb(at)
  const drb = id === null ? undefined : live.value.tenant.get(id)
  const head = { consumer, selected: at, live: live.value, drb }
  if (at.kind === 'resource') {
    const role = { name: at.name.slice(-DEFINITION_LIMITS.roleName), purpose: '' }
    const resolved = await live.value.asking.resolve(at.ref)
    // One that cannot be told now may keep others from being written: it is written down as one that does.
    const open = resolved.state === 'found' && resolved.bars !== true
    const bars = open ? {} : { bars: true as const }
    const member = { ref: at.ref, role, directory: true, ...bars } as const
    const entries = [await entryOf(live.value, null, member)]
    return done({ ...head, entries, had: placesOf(entries) })
  }
  if (id === null) return done({ ...head, entries: [], had: [] })
  if (drb === undefined) return done({ ...head, entries: [], had: [gonePlace(id)] })
  if (drb.life.state === 'open') {
    const entries = await entriesIn(live.value, drb)
    return done({ ...head, entries, had: placesOf(entries) })
  }
  const { asking, tenant } = live.value
  return done({ ...head, entries: [], had: await placesUnder(asking, tenant, id) })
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

export function attachedOf(now: Now): Attached {
  const places = now.entries.flatMap(({ brings }) =>
    brings.map(({ ref, role, within, gave }) => ({
      ref,
      name: role.name,
      purpose: role.purpose,
      brought: within === null || within === now.drb?.id ? null : within,
      readonly: readsOnly(ref),
      gave,
    })),
  )
  return { seen: seenOf(now), places }
}

export const changedSince = (now: Now): Outcome<never> =>
  refused({
    ...refusal(
      'changed-since',
      'what is attached changed since you looked',
      'look at what is attached now, and ask again under a new request key',
    ),
    detail: { attached: attachedOf(now) as unknown as Json },
  })

/** The last directory of a path, or what fits of the whole of it from the end when another member has that name. */
function nameFor(roots: readonly Readonly<{ directory: string; name: string }>[], now: Now) {
  const [root] = roots
  if (root === undefined) return null
  const taken = now.entries.some(({ member }) => member.role.name === root.name)
  const name = taken || root.name === '' ? root.directory : root.name
  return name.slice(-DEFINITION_LIMITS.roleName)
}

const cannotBeUsed = (reason: string) =>
  refusal('cannot-be-used', `it cannot be used now: ${reason}`, 'attach it once it can be used')

async function resourceEntry(now: Now, what: ResourceRef): Promise<Outcome<Entry>> {
  const { asking } = now.live
  const role = { name: what.identity.slice(-DEFINITION_LIMITS.roleName), purpose: '' }
  const seen = await placed(asking, [{ ref: what, role }])
  if (seen.kind !== 'done') return seen
  const member = seen.value[0]!
  const { brings, ...entry } = await entryOf(now.live, null, member)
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
  const name = nameFor(gave.state === 'given' ? gave.roots : [], now) ?? role.name
  return done({
    ...entry,
    member: { ...member, role: { name, purpose: '' } },
    brings: brings.map(each => ({ ...each, role: { name, purpose: '' } })),
  })
}

export async function drbEntry({ live }: Now, ref: ResourceRef): Promise<Outcome<Entry>> {
  const id = ref.identity as DrbId
  const drb = live.tenant.get(id)
  const admission = admit('work', standingOf(drb))
  if (drb === undefined || admission.kind === 'refused')
    return refused(admission.kind === 'refused' ? admission.refusal : cannotBeUsed('it is gone'))
  const role = { name: titleOf(drb.definition).slice(0, DEFINITION_LIMITS.roleName), purpose: '' }
  const brings = await placesUnder(live.asking, live.tenant, id)
  return done({ id: null, member: { ref, role }, brings })
}

export const placesOf = (entries: readonly Entry[]) => entries.flatMap(each => each.brings)

/** What is to be attached or put in, checked now; null for an operation on what is there. */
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
