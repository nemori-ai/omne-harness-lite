import { placeOf } from './attached.ts'
import type { SelectedMember } from './attachment.ts'
import { readsOnly } from './directory.ts'
import type { Actor, ResourceRef } from './values.ts'

/** A change of what is attached, by the places it goes from and to: whether it lets more be written is the consumer's to say, who puts the reach of the places together. */
export type WriteChange = Readonly<{
  /** Null: nothing was ever attached, so nothing limits what may be written. */
  before: readonly SelectedMember[] | null
  after: readonly SelectedMember[]
  /** The places the asker named to be attached: only what those reach may be new. */
  named: readonly SelectedMember[]
  kept: readonly SelectedMember[]
}>
/** `opens`: something may be written that could not be. `shut`: a place it names lies where nothing may be written whoever asks. */
export type Opened = Readonly<{ kind: 'no' }> | Readonly<{ kind: 'opens' | 'shut'; reason: string }>

/** A place that was for reading only when it left a consumer: an agent does not attach it to be written again. `directory` is where it was, null when that was not told. */
export type Kept = Readonly<{ ref: ResourceRef; name: string; directory: string | null }>

export type Keeps = Readonly<{
  consumers: readonly string[]
  put: readonly Kept[]
  drop: readonly ResourceRef[]
}>

const keptFrom = ({ ref, role, gave }: SelectedMember): Kept => ({
  ref,
  name: role.name,
  directory: gave.state === 'given' ? (gave.roots[0]?.directory ?? null) : null,
})

export function keepsOf(
  consumers: readonly string[],
  by: Actor,
  before: readonly SelectedMember[],
  after: readonly SelectedMember[],
): Keeps {
  const stays = new Set(after.map(each => placeOf(each.ref)))
  const left = before.filter(each => readsOnly(each.ref) && !stays.has(placeOf(each.ref)))
  const written = by.kind === 'person' ? newlyWritten(before, after) : []
  return { consumers, put: left.map(keptFrom), drop: written.map(each => each.ref) }
}

/** The places that may be written after a change and were not there to be written before. A place marked for reading only by one member is so for all. */
export function newlyWritten(
  before: readonly SelectedMember[],
  after: readonly SelectedMember[],
): readonly SelectedMember[] {
  const old = new Set(writtenIn(before).map(each => placeOf(each.ref)))
  return writtenIn(after).filter(each => !old.has(placeOf(each.ref)))
}
export function writtenIn(places: readonly SelectedMember[]): readonly SelectedMember[] {
  const reading = new Set(places.filter(each => readsOnly(each.ref)).map(each => placeOf(each.ref)))
  return places.filter(each => !reading.has(placeOf(each.ref)))
}
