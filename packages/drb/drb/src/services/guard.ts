import {
  decideAdjust,
  DRB_KIND,
  keepsOf,
  markReadonly,
  membersReached,
  placeOf,
  reachedFrom,
  readsOnly,
  refusal,
  selectedDrb,
  type Actor,
  type Asker,
  type Consumers,
  type DrbId,
  type Given,
  type Keeps,
  type Kept,
  type Member,
  type MemberId,
  type NamedChange,
  type Outcome,
  type PlacedChange,
  type ResourceRef,
  type Role,
  type SelectedMember,
  type Tenant,
  type WriteChange,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { adjustRefused, done, refused, unavailable, unread } from '../outcome.ts'
import { lineOf, type DrbDependencies, type Live } from './context.ts'
import { toldMembers } from './told.ts'

export const isPlace = (member: SelectedMember): boolean => member.directory === true

export async function placesUnder(
  asking: Asking,
  tenant: Tenant,
  id: DrbId,
): Promise<readonly SelectedMember[]> {
  const told = await toldMembers(asking, membersReached(tenant, id))
  return told.map(each => each.selected).filter(isPlace)
}

const ONLY_A_PERSON = (reason: string) =>
  refusal(
    'only-a-person',
    `this would let files be written that could not be: ${reason}`,
    'ask the person to change it in the interface; attached for reading only it stays readable',
  )
const SHUT = (reason: string) =>
  refusal(
    'kept-from-writing',
    `nothing may be written there: ${reason}`,
    'attach it for reading only',
  )

async function gaveByItself(asking: Asking, ref: ResourceRef, role: Role): Promise<Given> {
  const member = { id: 'm1' as MemberId, ref, role, directory: true } as const
  const told = await toldMembers(asking, [{ path: [], member, within: '' as DrbId, state: 'open' }])
  return told[0]!.selected.gave
}

const stillThere = (asking: Asking, places: readonly SelectedMember[]) =>
  Promise.all(
    places.map(async each =>
      each.gave.state === 'unavailable' && readsOnly(each.ref)
        ? { ...each, gave: await gaveByItself(asking, each.ref, each.role) }
        : each,
    ),
  )

/** A place that left, as good as attached for reading only: where it is now, or where it was. */
async function keptPlace(asking: Asking, { ref, name, directory }: Kept): Promise<SelectedMember> {
  const reading = markReadonly(ref, true)
  const role = { name, purpose: '' }
  const place = { from: [], within: null, ref: reading, role, directory: true } as const
  const gave = await gaveByItself(asking, reading, role)
  const now = gave.state === 'given' ? gave.roots : []
  const last = { name, writable: false, scope: { read: [], write: [] } }
  const known = directory === null || now.some(each => each.directory === directory)
  const roots = known || directory === null ? now : [...now, { ...last, directory }]
  if (roots.length > 0) return { ...place, gave: { state: 'given', roots } }
  return { ...place, gave }
}

/** What a change keeps and forgets, for the work of each of these: a mark goes on with the work, and only the one at it now ends one. */
export async function keptByLine(
  deps: DrbDependencies,
  asker: Asker,
  { consumers, put, drop }: Keeps,
): Promise<Outcome<readonly Keeps[]>> {
  if (put.length + drop.length === 0) return done([])
  const keeps: Keeps[] = []
  for (const consumer of consumers) {
    const at = await lineOf(deps, asker.tenant, consumer)
    if (at.kind === 'unavailable') return unavailable(at.reason)
    const { line, head } = at.value
    keeps.push({ consumers: [line], put, drop: head === consumer ? drop : [] })
  }
  return done(keeps)
}

export type Widening = Omit<WriteChange, 'kept'>

/** Whether this actor may make the change: an agent never lets more be written than before, but in what it names, and nobody lets a place be written that another keeps from it. */
export async function admitChange(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  asking: Asking,
  affected: readonly string[],
  change: Widening,
): Promise<Outcome<null>> {
  const kept = new Map<string, Kept>()
  if (by.kind === 'agent')
    for (const consumer of affected) {
      const at = await lineOf(deps, asker.tenant, consumer)
      if (at.kind === 'unavailable') return unavailable(at.reason)
      const read = await deps.store.kept(asker.tenant, at.value.line)
      if (read.kind === 'unavailable') return unread(read)
      for (const each of read.value) kept.set(placeOf(each.ref), each)
    }
  const places = await Promise.all([...kept.values()].map(each => keptPlace(asking, each)))
  const before = change.before === null ? null : await stillThere(asking, change.before)
  const opened = consumers.opens({ ...change, before, kept: places })
  if (opened.kind === 'shut') return refused(SHUT(opened.reason))
  if (opened.kind === 'opens' && by.kind === 'agent') return refused(ONLY_A_PERSON(opened.reason))
  return done(null)
}

function askingOnce(asking: Asking): Asking {
  const once = <T>(ask: (ref: ResourceRef) => Promise<T>) => {
    const asked = new Map<string, Promise<T>>()
    return (ref: ResourceRef) => {
      const key = JSON.stringify(ref)
      const found = asked.get(key) ?? ask(ref)
      asked.set(key, found)
      return found
    }
  }
  return {
    ...asking,
    contributes: once(ref => asking.contributes(ref)),
    availability: once(ref => asking.availability(ref)),
  }
}

type Rooted = ReadonlyMap<DrbId, readonly string[]>

/** Each DRB that sessions selected and that reaches this one, with those sessions; the DRB itself for the one that asks when it is none of them. */
async function rootsOf(
  consumers: Consumers,
  asker: Asker,
  asks: string | null,
  tenant: Tenant,
  id: DrbId,
): Promise<Outcome<Rooted>> {
  const using = await consumers.using(asker.tenant, reachedFrom(tenant, id))
  if (using.kind === 'unavailable') return unavailable(using.reason)
  const roots = new Map<DrbId, string[]>()
  const under = (root: DrbId, consumer: string) =>
    roots.set(root, [...(roots.get(root) ?? []), consumer])
  const users = new Set(using.value.map(each => each.ref))
  for (const consumer of users) {
    const selected = await consumers.selected(asker.tenant, consumer)
    if (selected.kind === 'unavailable') return unavailable(selected.reason)
    under(selectedDrb(selected.value) ?? id, consumer)
  }
  if (asks !== null && !users.has(asks)) under(id, asks)
  return done(roots)
}

const writtenDown = (tenant: Tenant, id: DrbId) =>
  membersReached(tenant, id).filter(({ member }) => member.directory === true)

export const touchesPlaces = ({ add, remove, readonly }: NamedChange): boolean =>
  [add, remove, readonly].some(each => (each ?? []).length > 0)

/** What an adjustment of a DRB does to the places of every session that reaches it: refused where it may not be, else what is kept of the places for reading only that leave. `asks`: the session it is for. */
export async function judgeAdjust(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  live: Live,
  adjust: Readonly<{ id: DrbId; expected: number; change: PlacedChange; asks: string | null }>,
): Promise<Outcome<readonly Keeps[]>> {
  const { id, expected, change, asks } = adjust
  if (!touchesPlaces(change)) return done([])
  const now = decideAdjust(live.tenant, id, expected, change, deps.clock.now())
  if (now.kind === 'refused') return adjustRefused(now)
  const changed = new Map(live.tenant).set(id, now.drb)
  const roots = await rootsOf(consumers, asker, asks, live.tenant, id)
  if (roots.kind !== 'done') {
    const stays = new Set(writtenDown(changed, id).map(({ member }) => placeOf(member.ref)))
    const leaves = writtenDown(live.tenant, id).some(
      ({ member }) => readsOnly(member.ref) && !stays.has(placeOf(member.ref)),
    )
    return by.kind === 'agent' || leaves ? roots : done([])
  }
  const asking = askingOnce(live.asking)
  const keeps: Keeps[] = []
  for (const [root, sessions] of roots.value) {
    const before = await placesUnder(asking, live.tenant, root)
    const after = await placesUnder(asking, changed, root)
    const was = new Set(before.map(each => placeOf(each.ref)))
    const named = after.filter(each => !was.has(placeOf(each.ref)))
    const admitted = await admitChange(deps, consumers, asker, by, asking, sessions, {
      before,
      after,
      named,
    })
    if (admitted.kind !== 'done') return admitted
    const kept = await keptByLine(deps, asker, keepsOf(sessions, before, after))
    if (kept.kind !== 'done') return kept
    keeps.push(...kept.value)
  }
  return done(keeps)
}

/** An agent takes over a member for reading only as it is: writing it again is for a person to say. */
export function unmarkedBy(
  by: Actor,
  from: readonly Readonly<{ ref: ResourceRef }>[],
  to: readonly Readonly<{ ref: ResourceRef }>[],
): ReturnType<typeof ONLY_A_PERSON> | null {
  if (by.kind !== 'agent') return null
  const reading = new Set(from.filter(({ ref }) => readsOnly(ref)).map(({ ref }) => placeOf(ref)))
  const again = to.find(({ ref }) => !readsOnly(ref) && reading.has(placeOf(ref)))
  return again === undefined
    ? null
    : ONLY_A_PERSON(`${again.ref.kind} ${again.ref.identity} is there for reading only`)
}

export function placesBy(tenant: Tenant, selected: ResourceRef | null): readonly Member[] {
  if (selected === null) return []
  if (selected.kind !== DRB_KIND)
    return [{ id: 'm1' as MemberId, ref: selected, role: { name: '', purpose: '' } }]
  return writtenDown(tenant, selected.identity as DrbId).map(({ member }) => member)
}

export function leftWith(
  tenant: Tenant,
  left: readonly DrbId[],
  now: readonly Member[],
): readonly Kept[] {
  const stays = new Set(now.map(({ ref }) => placeOf(ref)))
  return left
    .flatMap(id => writtenDown(tenant, id))
    .filter(({ member }) => readsOnly(member.ref) && !stays.has(placeOf(member.ref)))
    .map(({ member }) => ({ ref: member.ref, name: member.role.name, directory: null }))
}
