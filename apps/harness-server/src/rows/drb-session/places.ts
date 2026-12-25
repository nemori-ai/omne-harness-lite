import {
  readsOnly,
  type MemberPath,
  type SelectedMember,
  type Selection,
} from '@omne-harness/drb-contract'
import type { ExcludedRoot, FileEffect } from '@omne-harness/execution-environment-contract'
import { filesReachSchema, type DrbPlace, type FilesReach } from '@omne-harness/session-adapters'
import type { DrbDirectories } from '@omne-harness/session-adapters/cordis'

type Selected = Extract<Selection, { state: 'usable' }>
type Except = NonNullable<FilesReach['except']>
type Usable = Extract<DrbPlace, { state: 'usable' }>
type Lacking = Exclude<DrbPlace, Usable>

export const pathText = (path: MemberPath): string => path.join('/')

/** The reach of one root as its member gave it; null when the member gave no such shape. */
export function reachOf(scope: unknown): FilesReach | null {
  const parsed = filesReachSchema.safeParse(scope)
  return parsed.success ? parsed.data : null
}

const leftOut = (place: DrbPlace, effect: FileEffect): readonly ExcludedRoot[] =>
  (place.state === 'usable' ? place.files.except : place.except)?.[effect] ?? []

const once = (roots: readonly ExcludedRoot[]): readonly ExcludedRoot[] =>
  roots.filter(
    (each, at) =>
      roots.findIndex(other => other.root === each.root && other.below === each.below) === at,
  )

/** What a place keeps from being read, as it was last told: it still does while the place does not answer. What it keeps from being written is among the marks the session carries. */
function keptFromReading(last: readonly DrbPlace[]): Readonly<{ except?: Except }> {
  const read = once(last.flatMap(place => leftOut(place, 'read')))
  return read.length === 0 ? {} : { except: { read } }
}

function placesOf(
  { from, ref, role, gave }: SelectedMember,
  main: boolean,
  before: readonly DrbPlace[],
): readonly DrbPlace[] {
  const member = pathText(from)
  const readonly = readsOnly(ref)
  const head = { member, name: role.name, purpose: role.purpose, main, writable: !readonly }
  const lacking = (state: Lacking['state'], reason: string): readonly DrbPlace[] => {
    const last = before.filter(place => place.member === member)
    return [{ ...head, state, reason, ...keptFromReading(last) }]
  }
  if (gave.state === 'nothing') return lacking('unread', 'it gives no directory')
  if (gave.state !== 'given') return lacking(gave.state, gave.reason)
  const places: DrbPlace[] = []
  const { kind, identity, scope: covers } = ref
  const is = { kind, identity, ...(covers === undefined ? {} : { scope: covers }) }
  for (const { directory, name, writable, scope, within } of gave.roots) {
    const given = reachOf(scope)
    if (given === null)
      return lacking('unread', `it gave ${directory} with a file reach that is none`)
    const now = { main: main && places.length === 0, writable: writable && !readonly }
    const files = readonly ? { ...given, write: [] } : given
    const part = within === undefined ? {} : { within }
    places.push({ ...head, name, ...now, state: 'usable', directory, files, ref: is, ...part })
  }
  return places
}

/** The directory members of a selection in their order, the first of them the main one whatever it gives now. */
export function placedBy(
  members: Selected['members'],
  before: readonly DrbPlace[],
): readonly DrbPlace[] {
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

const isUsable = (place: DrbPlace): place is Usable => place.state === 'usable'

/** The reach of several places together, before any mark is taken out of it. A side is what the places give of it, and is not limited when one gives it so. What a place keeps out of a side is out of it for all. No place at all reaches nothing. */
export function joinedReach(places: readonly DrbPlace[]): FilesReach {
  const usable = places.filter(isUsable).map(({ files }) => files)
  const read = joinedSide(usable, 'read')
  const write = joinedSide(usable, 'write')
  const out = (effect: FileEffect) => once(places.flatMap(place => leftOut(place, effect)))
  const except = { read: out('read'), write: out('write') }
  return {
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
    ...(except.read.length + except.write.length === 0
      ? {}
      : {
          except: {
            ...(except.read.length === 0 ? {} : { read: except.read }),
            ...(except.write.length === 0 ? {} : { write: except.write }),
          },
        }),
  }
}

/** What a selected DRB comes to for the working directory of a session, before any mark is taken out of it. */
export function directoriesOf(
  { members }: Pick<Selected, 'members'>,
  before: readonly DrbPlace[],
): DrbDirectories {
  const places = placedBy(members, before)
  const unanswered = members.flatMap(({ from, role, directory, gave }) =>
    directory === undefined && gave.state === 'unread'
      ? [{ member: pathText(from), name: role.name, reason: gave.reason }]
      : [],
  )
  return { places, unanswered, files: joinedReach(places) }
}
