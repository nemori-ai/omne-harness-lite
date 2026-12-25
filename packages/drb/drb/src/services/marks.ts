import {
  DRB_KIND,
  marksIn,
  markText,
  parseMark,
  placeOf,
  standingMark,
  type Asker,
  type Drb,
  type DrbId,
  type FoundMark,
  type Given,
  type GivenMark,
  type Outcome,
  type ResourceRef,
  type TenantId,
} from '@omne-harness/drb-contract'
import { done, unread } from '../outcome.ts'
import type { DrbStore, StoreRead } from '../store.ts'
import { liveOf, type DrbDependencies } from './context.ts'
import { gaveByItself } from './told.ts'

/** These DRBs and all they hold or held, the deleted ones too. */
async function under(
  store: DrbStore,
  tenant: TenantId,
  live: ReadonlyMap<DrbId, Drb>,
  roots: readonly DrbId[],
): Promise<StoreRead<ReadonlyMap<DrbId, Drb>>> {
  const known = new Map<DrbId, Drb>()
  const seen = new Set(roots)
  for (const id of seen) {
    const drb = live.get(id)
    const read = drb === undefined ? await store.get(tenant, id) : { kind: 'read', value: drb }
    if (read.kind === 'unavailable') return { kind: 'unavailable' }
    const { value } = read as Extract<StoreRead<Drb | null>, { kind: 'read' }>
    if (value === null) continue
    known.set(id, value)
    for (const { ref } of [...value.definition.members, ...(value.definition.kept ?? [])])
      if (ref.kind === DRB_KIND) seen.add(ref.identity as DrbId)
  }
  return { kind: 'read', value: known }
}

/** Whether naming the place a mark is on lets go of it. What a copy keeps from being written goes only with all the rest: naming its source is enough once the copy is gone, and not before. */
export const byItsPlace = (mark: string): boolean => parseMark(mark)?.no !== 'bars'

/** What each of these marks is on, by the mark, as far as it stands. */
export async function markedPlaces(
  deps: DrbDependencies,
  asker: Asker,
  texts: readonly string[],
): Promise<Outcome<ReadonlyMap<string, ResourceRef>>> {
  const marks = texts.flatMap(text => parseMark(text) ?? [])
  const live = await deps.store.live(asker.tenant)
  if (live.kind === 'unavailable') return unread(live)
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const roots = marks.map(({ root }) => root)
  const known = await under(deps.store, asker.tenant, tenant, roots)
  if (known.kind === 'unavailable') return unread(known)
  const places = new Map<string, ResourceRef>()
  for (const mark of marks) {
    const found = standingMark(id => known.value.get(id), mark)
    if (found !== null) places.set(markText(mark), found.ref)
  }
  return done(places)
}

/** The marks of these DRBs and the ones carried so far, as far as they stand, each with where it is now. */
export async function marksOf(
  deps: DrbDependencies,
  asker: Asker,
  drbs: readonly DrbId[],
  carried: readonly string[],
): Promise<Outcome<readonly GivenMark[]>> {
  const marks = carried.flatMap(text => parseMark(text) ?? [])
  if (drbs.length + marks.length === 0) return done([])
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const { tenant, asking } = live.value
  const roots = [...drbs, ...marks.map(({ root }) => root)]
  const known = await under(deps.store, asker.tenant, tenant, roots)
  if (known.kind === 'unavailable') return unread(known)
  const find = (id: DrbId) => known.value.get(id)
  const found = new Map<string, FoundMark>()
  for (const mark of marks) {
    const each = standingMark(find, mark)
    if (each !== null) found.set(markText(mark), each)
  }
  for (const id of new Set(drbs))
    for (const each of marksIn(find, id)) found.set(markText(each.mark), each)

  const asked = new Map<string, Promise<Given>>()
  const gives = (ref: ResourceRef, name: string) => {
    const key = placeOf(ref)
    const gave = asked.get(key) ?? gaveByItself(asking, ref, { name, purpose: '' })
    asked.set(key, gave)
    return gave
  }
  return done(
    await Promise.all(
      [...found].map(async ([mark, { ref, name, attached, lets }]) => ({
        mark,
        ref,
        name,
        attached,
        gave: await gives(ref, name),
        lets: await Promise.all(lets.map(each => gives(each, each.identity))),
      })),
    ),
  )
}
