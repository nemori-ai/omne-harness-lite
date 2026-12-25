import { placeOf } from './attached.ts'
import type { SelectedMember } from './attachment.ts'
import { readsOnly } from './directory.ts'
import type { ResourceRef } from './values.ts'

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

/** What a change keeps of the places for reading only that leave, and forgets of those that may be written: only a person comes to have one of those again. */
export function keepsOf(
  consumers: readonly string[],
  before: readonly SelectedMember[],
  after: readonly SelectedMember[],
): Keeps {
  const stays = new Set(after.map(each => placeOf(each.ref)))
  const left = before.filter(each => readsOnly(each.ref) && !stays.has(placeOf(each.ref)))
  const written = [...writtenIn(before), ...writtenIn(after)]
  return { consumers, put: left.map(keptFrom), drop: written.map(each => each.ref) }
}

/** The places that may be written. One marked for reading only by one member is so for all. */
export function writtenIn<T extends Readonly<{ ref: ResourceRef }>>(
  places: readonly T[],
): readonly T[] {
  const reading = new Set(places.filter(each => readsOnly(each.ref)).map(each => placeOf(each.ref)))
  return places.filter(each => !reading.has(placeOf(each.ref)))
}
