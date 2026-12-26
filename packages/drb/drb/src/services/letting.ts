import {
  markReadonly,
  parseMark,
  placeOf,
  readsOnly,
  type Actor,
  type Asker,
  type AttachOperation,
  type Consumers,
  type DrbId,
  type Entry,
  type Freed,
  type HeldMark,
  type Outcome,
  type ResourceRef,
  type StillReading,
} from '@omne-harness/drb-contract'
import { done, unavailable } from '../outcome.ts'
import { placesOf, type Now } from './attached-now.ts'
import type { DrbDependencies } from './context.ts'
import { byItsPlace, markedPlaces } from './marks.ts'
import { gaveByItself } from './told.ts'

/** A mark a person lets go of with what they do. `own`: it is on a member of the DRB they change, where the change itself takes it off. */
export type LetGo = Freed & Readonly<{ name: string; own: boolean }>

async function directoryOf(now: Now, ref: ResourceRef): Promise<string | null> {
  const known = placesOf(now.entries).find(each => placeOf(each.ref) === placeOf(ref))?.gave
  const bare = markReadonly(ref, false)
  const gave =
    known?.state === 'given'
      ? known
      : await gaveByItself(now.live.asking, bare, { name: ref.identity, purpose: '' })
  return gave.state === 'given' ? (gave.roots[0]?.directory ?? null) : null
}

/** The person has the session select `to` in place of everything: nothing, or this DRB. */
export type Whole = Readonly<{ kind: 'whole'; to: DrbId | null }>
/** `writes`: a place a person says may be written, `leaves`: one they take away, which opens nothing around it. */
type Letting = Readonly<{ ref: ResourceRef; how: 'writes' | 'leaves' }>
function letBy(now: Now, { kind, what, ...rest }: AttachOperation): readonly Letting[] {
  if (kind === 'detach') return [{ ref: what, how: 'leaves' }]
  if (kind === 'make-main') return []
  const reads = 'readonly' in rest ? rest.readonly : readsOnly(what)
  const main = kind === 'replace' ? now.entries.find(({ brings }) => brings.length > 0) : undefined
  return [
    ...(reads ? [] : [{ ref: what, how: 'writes' } as const]),
    ...(main === undefined ? [] : [{ ref: main.member.ref, how: 'leaves' } as const]),
  ]
}

/** Which of the marks a person saw keep what they let be written: every one over it, whatever DRB and by whatever name it came. Those made since are not among them. */
export async function lettingGo(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  now: Now,
  operation: AttachOperation | Whole,
  seen: readonly string[],
): Promise<Outcome<readonly LetGo[]>> {
  if (by.kind !== 'person' || seen.length === 0) return done([])
  const isWhole = operation.kind === 'whole'
  // Selected again as it is, the DRB still marks what is attached in it.
  const stays = isWhole && operation.to !== null && operation.to === now.drb?.id
  const lets = isWhole ? [] : letBy(now, operation)
  const directories = await Promise.all(lets.map(({ ref }) => directoryOf(now, ref)))
  const over = directories.filter(each => each !== null)
  const inside = new Set(directories.filter((_each, at) => lets[at]!.how === 'writes'))
  const held = await consumers.held(asker, now.consumer, over)
  if (held.kind === 'unavailable') return unavailable(held.reason)
  const places = new Set(lets.map(({ ref }) => placeOf(ref)))
  const goes = (mark: string) => isWhole || byItsPlace(mark)
  const shown = held.value.filter(
    ({ mark, attached }) => seen.includes(mark) && goes(mark) && !(stays && attached),
  )
  const marked = await markedPlaces(
    deps,
    asker,
    shown.map(({ mark }) => mark),
  )
  if (marked.kind !== 'done') return marked
  return done(
    shown.flatMap(({ mark, name, over: kept }): readonly LetGo[] => {
      const on = marked.value.get(mark)
      const whole = isWhole || (on !== undefined && places.has(placeOf(on)))
      const own = ownOf(now, mark)
      if (whole || kept.some(each => each.whole)) return [{ mark, name, allows: null, own }]
      return kept
        .filter(({ directory }) => inside.has(directory))
        .map(({ directory }) => ({ mark, name, allows: directory, own }))
    }),
  )
}

function ownOf({ drb }: Now, text: string): boolean {
  const mark = parseMark(text)
  const [member, ...deeper] = mark?.path ?? []
  return (
    mark?.root === drb?.id &&
    deeper.length === 0 &&
    drb?.definition.members.some(({ id }) => id === member) === true
  )
}

const writes = (entries: readonly Entry[]) =>
  placesOf(entries).filter(({ ref, gave }) => !readsOnly(ref) && gave.state === 'given')

/** What is attached to be written and still is not: what keeps each, for who asked to say so. */
export async function stillReading(
  consumers: Consumers,
  asker: Asker,
  consumer: string,
  named: readonly Entry[],
): Promise<Outcome<readonly StillReading[]>> {
  const places = writes(named).flatMap(({ role, gave }) =>
    gave.state === 'given'
      ? gave.roots.map(({ directory }) => ({ directory, place: role.name }))
      : [],
  )
  if (places.length === 0) return done([])
  const over = places.map(each => each.directory)
  const held = await consumers.held(asker, consumer, over)
  if (held.kind === 'unavailable') return unavailable(held.reason)
  const said = (directory: string, mark: HeldMark) => mark.over.some(o => o.directory === directory)
  return done(
    places.flatMap(({ directory, place }) =>
      held.value
        .filter(mark => said(directory, mark))
        .map(({ mark, name, why, instead }) => ({
          place,
          mark,
          marked: name,
          ...(why === undefined ? {} : { why }),
          ...(instead === undefined ? {} : { instead }),
        })),
    ),
  )
}

export const keptIn = ({ drb }: Now, what: ResourceRef) =>
  (drb?.definition.kept ?? []).find(({ ref }) => placeOf(ref) === placeOf(what))
