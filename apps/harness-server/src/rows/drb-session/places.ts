import {
  DRB_KIND,
  readsOnly,
  type MemberPath,
  type SelectedMember,
  type Selection,
} from '@omne-harness/drb-contract'
import {
  segmentsBelow,
  withinScope,
  type ExcludedRoot,
  type FileEffect,
} from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import { filesReachSchema, type DrbPlace, type FilesReach } from '@omne-harness/session-adapters'
import type { DrbDirectories } from '@omne-harness/session-adapters/cordis'

type Selected = Extract<Selection, { state: 'usable' }>
type Except = NonNullable<FilesReach['except']>
type Usable = Extract<DrbPlace, { state: 'usable' }>
type Lacking = Exclude<DrbPlace, Usable>
/** A place with whether its member is marked for reading only, which the definition says whether it answers or not, and whether what it keeps from being written was ever told. A DRB that is gone counts as one never told: what was marked in it is not known. */
export type Placed = Readonly<{ place: DrbPlace; readonly: boolean; told: boolean }>

export const pathText = (path: MemberPath): string => path.join('/')

/** The reach of one root as its member gave it; null when the member gave no such shape. */
export function reachOf(scope: unknown): FilesReach | null {
  const parsed = filesReachSchema.safeParse(scope)
  return parsed.success ? parsed.data : null
}

export const leftOut = (place: DrbPlace, effect: FileEffect): readonly ExcludedRoot[] =>
  (place.state === 'usable' ? place.files.except : place.except)?.[effect] ?? []

const ownDirectory = (place: DrbPlace, readonly: boolean): readonly ExcludedRoot[] =>
  readonly && place.state === 'usable' ? [{ root: place.directory, below: 'deepest' }] : []

const saysWhere = (place: DrbPlace): boolean =>
  place.state === 'usable' ||
  (!place.writable && leftOut(place, 'write').some(each => each.below === 'deepest'))
const saysWhat = (place: DrbPlace): boolean =>
  place.state === 'usable' || leftOut(place, 'write').length > 0

function keptSince(last: readonly DrbPlace[], readonly: boolean): Readonly<{ except?: Except }> {
  const read = once(last.flatMap(place => leftOut(place, 'read')))
  const write = once(
    last.flatMap(place => [...ownDirectory(place, readonly), ...leftOut(place, 'write')]),
  )
  return exceptOf(read, write)
}

const exceptOf = (read: readonly ExcludedRoot[], write: readonly ExcludedRoot[]) =>
  read.length + write.length === 0
    ? {}
    : {
        except: {
          ...(read.length === 0 ? {} : { read }),
          ...(write.length === 0 ? {} : { write }),
        },
      }

const once = (roots: readonly ExcludedRoot[]): readonly ExcludedRoot[] =>
  roots.filter(
    (each, at) =>
      roots.findIndex(other => other.root === each.root && other.below === each.below) === at,
  )

function placesOf(
  { from, ref, role, bars, gave }: SelectedMember,
  main: boolean,
  before: readonly DrbPlace[],
): readonly Placed[] {
  const member = pathText(from)
  const readonly = readsOnly(ref) || ref.kind === DRB_KIND
  const head = { member, name: role.name, purpose: role.purpose, main, writable: !readonly }
  const lacking = (state: Lacking['state'], reason: string): readonly Placed[] => {
    const last = before.filter(place => place.member === member)
    const place = { ...head, state, reason, ...keptSince(last, readonly) }
    const told = (!readonly || last.some(saysWhere)) && (bars !== true || last.some(saysWhat))
    return [{ place, readonly, told }]
  }
  if (gave.state === 'nothing') return lacking('unread', 'it gives no directory')
  if (gave.state !== 'given') return lacking(gave.state, gave.reason)
  const places: Placed[] = []
  const { kind, identity, scope: covers } = ref
  const is = { kind, identity, ...(covers === undefined ? {} : { scope: covers }) }
  for (const { directory, name, writable, scope, within } of gave.roots) {
    const files = reachOf(scope)
    if (files === null)
      return lacking('unread', `it gave ${directory} with a file reach that is none`)
    const now = { main: main && places.length === 0, writable: writable && !readonly }
    const place = { ...head, name, ...now, state: 'usable', directory, files, ref: is } as const
    const part = within === undefined ? {} : { within }
    places.push({ place: { ...place, ...part }, readonly, told: true })
  }
  return places
}

/** The directory members of a selection in their order, the first of them the main one whatever it gives now. */
export function placedBy(
  members: Selected['members'],
  before: readonly DrbPlace[],
): readonly Placed[] {
  return members
    .filter(member => member.directory === true)
    .flatMap((member, at) => placesOf(member, at === 0, before))
}

function joinedSide(reaches: readonly FilesReach[], effect: FileEffect) {
  const joined: string[] = []
  for (const reach of reaches) {
    const given = reach[effect]
    if (given === undefined) return undefined
    for (const root of [given].flat()) if (!joined.includes(root)) joined.push(root)
  }
  return joined
}

const isUsable = (each: Placed): each is Placed & Readonly<{ place: Usable }> =>
  each.place.state === 'usable'

/** An ordinary root left out of a side that is not limited names the directories below it that may be written: the side lists none that could give them back. */
function givingBack(excluded: readonly ExcludedRoot[], writable: readonly string[]) {
  return excluded.map((each): ExcludedRoot => {
    if (each.below === 'all') return each
    const but = writable.filter(
      path => (segmentsBelow(each.root, path, hostPathStyle())?.length ?? 0) > 0,
    )
    return but.length === 0 ? each : { ...each, but }
  })
}

const NOT_TOLD = ({ name, ...place }: DrbPlace): string =>
  `nothing may be written now: which directory ${name} keeps from being written cannot be told (${'reason' in place ? place.reason : 'it never answered'})`

/** The reach of several places together. A side is what the places give of it, those for reading only adding nothing to the writes, and is not limited when one gives it so. What a place keeps out of a side is out of it for all, answering or not; one that keeps something out and never told what leaves nothing to write. No place at all reaches nothing. */
export function joinedReach(
  placed: readonly Placed[],
): Pick<DrbDirectories, 'files' | 'unwritable'> {
  const usable = placed.filter(isUsable)
  const read = joinedSide(
    usable.map(({ place }) => place.files),
    'read',
  )
  const untold = placed.find(({ told }) => !told)
  const write =
    untold === undefined
      ? joinedSide(
          usable.flatMap(({ place, readonly }) => (readonly ? [] : [place.files])),
          'write',
        )
      : []
  const out = (effect: FileEffect) => placed.flatMap(({ place }) => leftOut(place, effect))
  const notRead = once(out('read'))
  const own = placed.flatMap(({ place, readonly }) => ownDirectory(place, readonly))
  const notWrite = once([...own, ...out('write')])
  const writable = usable.flatMap(({ place }) => (place.writable ? [place.directory] : []))
  return {
    files: {
      ...(read === undefined ? {} : { read }),
      ...(write === undefined ? {} : { write }),
      ...exceptOf(notRead, write === undefined ? givingBack(notWrite, writable) : notWrite),
    },
    ...(untold === undefined ? {} : { unwritable: NOT_TOLD(untold.place) }),
  }
}

/** What a selected DRB comes to for the working directory of a session. A place says it can be written only when all of them together let it. */
export function directoriesOf(
  { members }: Pick<Selected, 'members'>,
  before: readonly DrbPlace[],
): DrbDirectories {
  const placed = placedBy(members, before)
  const unanswered = members.flatMap(({ from, role, directory, gave }) =>
    directory === undefined && gave.state === 'unread'
      ? [{ member: pathText(from), name: role.name, reason: gave.reason }]
      : [],
  )
  const joined = joinedReach(placed)
  const places = placed.map(({ place }) =>
    place.state === 'usable' &&
    !withinScope(joined.files, 'write', place.directory, hostPathStyle())
      ? { ...place, writable: false }
      : place,
  )
  return { places, unanswered, ...joined }
}
