import {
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
import { askingOf } from '../asking.ts'
import type { DrbDependencies } from './context.ts'
import { gaveByItself } from './told.ts'

/** These DRBs and all they hold or held, the deleted ones too: what is marked in one that is gone is kept from being written yet. */
async function keeping(
  store: DrbStore,
  tenant: TenantId,
  roots: readonly DrbId[],
): Promise<StoreRead<ReadonlyMap<DrbId, Drb>>> {
  const read = await store.around(tenant, roots)
  return read.kind === 'read'
    ? { kind: 'read', value: new Map(read.value.map(drb => [drb.id, drb])) }
    : read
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
  const known = await keeping(
    deps.store,
    asker.tenant,
    marks.map(({ root }) => root),
  )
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
  const roots = [...drbs, ...marks.map(({ root }) => root)]
  const known = await keeping(deps.store, asker.tenant, roots)
  if (known.kind === 'unavailable') return unread(known)
  const asking = askingOf(deps.kinds, asker, known.value, deps.kindTimeoutMs)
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
