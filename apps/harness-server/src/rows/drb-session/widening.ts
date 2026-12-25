import {
  DRB_KIND,
  placeOf,
  readsOnly,
  writtenIn,
  type Opened,
  type SelectedMember,
  type WriteChange,
} from '@omne-harness/drb-contract'
import {
  scopeStanding,
  segmentsBelow,
  withinScope,
} from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import type { FilesReach } from '@omne-harness/session-adapters'
import { joinedReach, leftOut, placedBy, type Placed } from './places.ts'

const named = ({ place }: Placed): string => place.name
const directoryIn = ({ place }: Placed): string | null =>
  place.state === 'usable' ? place.directory : null

/** One path for each part of the machine these reaches tell apart: a reach answers alike below the deepest root it names, so each root stands for what lies under it, and one path under none for the rest. */
function eachPart(reaches: readonly FilesReach[], more: readonly string[]): readonly string[] {
  const roots = reaches.flatMap(({ write, except }) => [
    ...(write === undefined ? [] : [write].flat()),
    ...(except?.write ?? []).flatMap(each => [
      each.root,
      ...(each.below === 'deepest' ? (each.but ?? []) : []),
    ]),
  ])
  const parts = [...new Set([...roots, ...more])]
  const drive = [...'ZYXWVUTSRQPONMLKJIHGFEDCBA'].find(
    letter => !parts.some(part => part.toUpperCase().startsWith(`${letter}:`)),
  )
  return [...parts, hostPathStyle() === 'windows' ? `${drive ?? 'Z'}:\\` : '/']
}

/** The reach these places come to when none of them holds the writes back for want of an answer: judged by what is there now, a place that answers later would let more be written than was seen. */
const reachOnceTold = (members: readonly SelectedMember[]): FilesReach =>
  joinedReach(placedBy(members, []).map(each => ({ ...each, told: true }))).files

const NOT_TOLD_WHAT = (name: string) =>
  `${name} is gone, and what it kept from being written cannot be told`
const NOT_TOLD_WHERE = (name: string) => `where ${name} is cannot be told now`

/** Whether a change lets a path be written that could not be. What the places named reach is new by being asked for, but never inside a place for reading only, attached or left, and never where that cannot be told: then it opens. */
export function opens({ before, after, named: asked, kept }: WriteChange): Opened {
  const then = reachOnceTold(after)
  const added = placedBy(asked, [])
  const shut = shutBy(then, added)
  if (shut !== null) return { kind: 'shut', reason: shut }
  if (before === null) return { kind: 'no' }
  const gone = goneFrom(before, after)
  if (gone !== undefined) return { kind: 'opens', reason: NOT_TOLD_WHAT(named(gone)) }
  const old = reachOnceTold(before)
  const writable = writtenIn(before).map(({ ref }) => placeOf(ref))
  const guarded = [...before, ...kept].filter(
    ({ ref }) => readsOnly(ref) && !writable.includes(placeOf(ref)),
  )
  const places = guarded.map(({ ref }) => placeOf(ref))
  const again = writtenIn(after).find(({ ref }) => places.includes(placeOf(ref)))
  if (again !== undefined)
    return { kind: 'opens', reason: `${again.role.name} is there for reading only` }
  const guards = placedBy(guarded, [])
  const lost = guards.find(each => directoryIn(each) === null)
  const unsure = unsureIn(before, after, guards)
  if (unsure !== undefined) return { kind: 'opens', reason: NOT_TOLD_WHERE(unsure) }
  const reached = joinedReach(added).files
  const style = hostPathStyle()
  for (const path of eachPart(
    [old, then, reached],
    guards.flatMap(each => directoryIn(each) ?? []),
  )) {
    const standing = scopeStanding(old, 'write', path, style)
    if (standing.kind === 'inside' || !withinScope(then, 'write', path, style)) continue
    if (lost !== undefined) return { kind: 'opens', reason: NOT_TOLD_WHERE(named(lost)) }
    const held = guards.find(each => within(directoryIn(each), path))
    if (held !== undefined)
      return {
        kind: 'opens',
        reason: `${named(held)} is there for reading only, and ${path} is in it`,
      }
    if (standing.kind === 'excluded' || !withinScope(reached, 'write', path, style))
      return { kind: 'opens', reason: `${path} could not be written before` }
  }
  return { kind: 'no' }
}

const goneFrom = (before: readonly SelectedMember[], after: readonly SelectedMember[]) => {
  const stays = after.map(({ ref }) => placeOf(ref))
  const left = before.filter(({ ref }) => ref.kind === DRB_KIND && !stays.includes(placeOf(ref)))
  return placedBy(left, [])[0]
}

const marked = ({ ref }: SelectedMember): string => `${placeOf(ref)} ${String(readsOnly(ref))}`
const without = (members: readonly SelectedMember[], others: readonly SelectedMember[]) => {
  const held = others.map(marked)
  return members.filter(each => !held.includes(marked(each)))
}
/** Members that let something be written, if only beside their own directory: another may keep that one for reading. */
const letWrite = (members: readonly SelectedMember[]) =>
  members.filter(({ ref }) => !readsOnly(ref))

/** The place whose directory would have to be told to know what the change opens once it answers: one that comes to be written beside one for reading only, or one that stays when what may keep it from being written leaves. */
function unsureIn(
  before: readonly SelectedMember[],
  after: readonly SelectedMember[],
  guards: readonly Placed[],
): string | undefined {
  const come = letWrite(without(after, before))
  const left = placedBy(without(before, after), [])
  const silent = placedBy(before, []).filter(each => !each.told)
  const untold = [
    ...(come.length > 0 ? [...guards, ...silent] : []),
    ...(letWrite(after).length > 0 ? left.filter(each => each.readonly || !each.told) : []),
  ].find(each => directoryIn(each) === null)
  if (untold !== undefined) return named(untold)
  const opens = left.some(each => each.readonly || leftOut(each.place, 'write').length > 0)
  const asked = opens ? letWrite(after) : guards.length > 0 ? come : []
  return asked.find(({ gave }) => gave.state !== 'given')?.role.name
}

const within = (directory: string | null, path: string): boolean =>
  directory !== null && segmentsBelow(directory, path, hostPathStyle()) !== undefined

/** Why a place to be written lies where another keeps everything from being written, as the source of a copy is. */
function shutBy(files: FilesReach, added: readonly Placed[]): string | null {
  for (const each of added) {
    const directory = directoryIn(each)
    if (each.readonly || directory === null) continue
    const standing = scopeStanding(files, 'write', directory, hostPathStyle())
    if (standing.kind !== 'excluded' || standing.by.below !== 'all') continue
    const { why, instead } = standing.by
    const change = instead === undefined ? '' : `; change it in ${instead}`
    return `${why ?? `${named(each)} is kept from being written`}${change}`
  }
  return null
}
