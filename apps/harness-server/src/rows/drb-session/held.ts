import { parseMark, type Given, type GivenMark, type HeldMark } from '@omne-harness/drb-contract'
import {
  segmentsBelow,
  withinScope,
  type ExcludedRoot,
} from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import type { CarriedMark, FilesReach } from '@omne-harness/session-adapters'
import type { Unwritable } from '@omne-harness/session-access'
import type { SinceLastStep, Standing } from '@omne-harness/session-adapters/cordis'
import { reachOf } from './places.ts'

/** Above this many marks from elsewhere a session writes nothing until a person lets go of some. */
export const CARRIED_LIMIT = 256

const covers = (outer: string, inner: string): boolean =>
  segmentsBelow(outer, inner, hostPathStyle()) !== undefined
const coveredBy = (outers: readonly string[] | undefined, inner: string): boolean =>
  (outers ?? []).some(outer => covers(outer, inner))
const barsOf = (mark: string): boolean => parseMark(mark)?.no === 'bars'
const once = (all: readonly string[]): readonly string[] => [...new Set(all)]
const listed = <K extends string>(key: K, all: readonly string[]) =>
  (all.length === 0 ? {} : { [key]: once(all) }) as Readonly<{ [Key in K]?: readonly string[] }>

type Root = NonNullable<CarriedMark['roots']>[number]
const directoriesOf = (gave: Given): readonly string[] =>
  gave.state === 'given' ? gave.roots.map(({ directory }) => directory) : []

/** Where a mark is now: the directory of its place, or those a place keeps from being written by what it is. Undefined: it does not say now. */
function rootsNow({ mark, gave }: GivenMark): readonly Root[] | undefined {
  if (gave.state !== 'given') return undefined
  if (!barsOf(mark)) return directoriesOf(gave).map(root => ({ root }))
  return gave.roots.flatMap(({ scope }) =>
    (reachOf(scope)?.except?.write ?? []).map(each => {
      const { why, instead } = each.below === 'all' ? each : {}
      return {
        root: each.root,
        ...(why === undefined ? {} : { why }),
        ...(instead === undefined ? {} : { instead }),
      }
    }),
  )
}

function isFreed(mark: string, before: boolean, moves: SinceLastStep['moves']): boolean {
  const root = parseMark(mark)?.root
  return moves.reduce((freed, { drb, entered, frees }) => {
    if (entered && drb === root) return false
    return freed || frees.some(each => each.mark === mark && each.allows === null)
  }, before)
}

/** The marks as the session carries them on: each that still stands, with where it was last told, what may be written in it, and what a person let go of here. */
export function carriedOn(
  given: readonly GivenMark[],
  { carried, moves }: Pick<SinceLastStep, 'carried' | 'moves'>,
  drb: string | null,
  writes: readonly string[],
): readonly CarriedMark[] {
  return given.map((each): CarriedMark => {
    const { mark, name, attached, lets } = each
    const before = carried.find(one => one.mark === mark)
    const roots = rootsNow(each) ?? before?.roots
    const now = moves.flatMap(({ frees }) => frees).filter(one => one.mark === mark)
    const allows = [
      ...(before?.allows ?? []),
      ...now.flatMap(one => (one.allows === null ? [] : [one.allows])),
    ]
    const whole =
      isFreed(mark, before?.freed === true, moves) ||
      (roots !== undefined &&
        roots.length > 0 &&
        roots.every(({ root }) => coveredBy(allows, root)))
    const here = attached && parseMark(mark)?.root === drb
    const within = (roots ?? []).map(({ root }) => root)
    // A place that keeps its source from being written gives way to the source attached by its own name, once it is not attached itself.
    const open = barsOf(mark)
      ? writes.filter(directory => !here && coveredBy(within, directory))
      : lets.flatMap(directoriesOf).filter(at => coveredBy(within, at) && !within.includes(at))
    return {
      mark,
      name,
      ...(roots === undefined ? {} : { roots }),
      ...listed('lets', open),
      ...listed('allows', allows),
      ...(whole ? { freed: true } : {}),
      ...(here ? { attached: true } : {}),
    }
  })
}

const lets = ({ lets: open, allows }: CarriedMark, directory: string): boolean =>
  coveredBy(open, directory) || coveredBy(allows, directory)
const letGo = ({ mark, freed, attached }: CarriedMark): boolean =>
  freed === true && !(attached === true && barsOf(mark))
const keeps = (mark: CarriedMark, directory: string): boolean =>
  !letGo(mark) &&
  (mark.roots ?? []).some(({ root }) => covers(root, directory)) &&
  !lets(mark, directory)

const keepingRoots = (mark: CarriedMark): readonly Root[] =>
  (mark.roots ?? []).filter(({ root }) => !lets(mark, root))

export function whyUnwritable(
  marks: readonly CarriedMark[],
  drb: string | null,
): Unwritable | undefined {
  const active = marks.filter(each => !letGo(each))
  const untold = active.find(({ roots }) => roots === undefined)
  if (untold !== undefined) return { why: 'untold', name: untold.name }
  const kept = carriedFrom(active, drb).length
  return kept <= CARRIED_LIMIT ? undefined : { why: 'too-many', kept, most: CARRIED_LIMIT }
}

const carriedFrom = (marks: readonly CarriedMark[], drb: string | null): readonly CarriedMark[] =>
  marks.filter(each => !letGo(each) && parseMark(each.mark)?.root !== drb)

function whyNothing(marks: readonly CarriedMark[], drb: string | null): string | undefined {
  const cause = whyUnwritable(marks, drb)
  if (cause === undefined) return undefined
  if (cause.why === 'untold')
    return `nothing may be written now: which directory ${cause.name} keeps from being written cannot be told, and it never could`
  const over = cause.kept - cause.most
  const some = carriedFrom(marks, drb).slice(0, Math.min(over, 10))
  return `nothing may be written now: this session keeps ${String(cause.kept)} places for reading only that it no longer has attached, and at most ${String(cause.most)} can be kept; a person lets go of ${String(over)} of them, for example ${some.map(({ name }) => name).join(', ')}`
}

const sideOf = (side: FilesReach['write']): readonly string[] | undefined =>
  side === undefined ? undefined : [side].flat()

/** Takes the marks out of what may be written, and out of what each place lets be. A root inside one gives nothing back unless every mark over it lets it be written. */
export function withheld(
  standing: Standing,
  marks: readonly CarriedMark[],
  drb: string | null,
): Standing {
  const { files } = standing
  const style = hostPathStyle()
  const nothing = whyNothing(marks, drb)
  const active = marks.filter(each => !letGo(each))
  const settled = (reach: FilesReach, left: (of: FilesReach) => FilesReach) =>
    standing.places.map(place => {
      if (place.state !== 'usable') return place
      const writable = withinScope(reach, 'write', place.directory, style)
      return { ...place, writable, files: left(place.files) }
    })
  if (nothing === undefined && active.length === 0)
    return { ...standing, places: settled(files, same => same) }
  const kept = (directory: string) => active.some(mark => keeps(mark, directory))
  const open = once(active.flatMap(({ lets: some = [], allows = [] }) => [...some, ...allows]))
    .filter(directory => !kept(directory))
    .filter(directory => withinScope(files, 'write', directory, style))
  const side = sideOf(files.write)
  const left = ({ write: given, ...reach }: FilesReach): FilesReach => {
    if (nothing !== undefined) return { ...reach, write: [] }
    const roots = sideOf(given)
    if (roots === undefined) return reach
    const back = open.filter(directory => coveredBy(roots, directory))
    return { ...reach, write: once([...roots.filter(root => !kept(root)), ...back]) }
  }
  const excluded = active.flatMap(mark =>
    keepingRoots(mark).map(({ root, ...said }): ExcludedRoot => {
      const back = open.filter(directory => directory !== root && covers(root, directory))
      if (back.length === 0 && (said.why ?? said.instead) !== undefined)
        return { root, below: 'all', ...said }
      const but = side === undefined && back.length > 0 ? { but: back } : {}
      return { root, below: 'deepest', ...but }
    }),
  )
  const { except = {} } = files
  const notWrite = [...(except.write ?? []), ...excluded]
  const reach = { ...left(files), except: { ...except, write: onceExcluded(notWrite) } }
  const why = nothing === undefined ? {} : { unwritable: nothing }
  return { ...standing, files: reach, places: settled(reach, left), ...why }
}

const onceExcluded = (roots: readonly ExcludedRoot[]): readonly ExcludedRoot[] =>
  roots.filter(
    (each, at) =>
      roots.findIndex(other => other.root === each.root && other.below === each.below) === at,
  )

/** The marks as DRB and a person are told of them; `over`: which of these directories each keeps from being written now. */
export function heldBy(
  marks: readonly CarriedMark[],
  over: readonly string[],
): readonly HeldMark[] {
  return marks
    .filter(each => !letGo(each))
    .map((each): HeldMark => {
      const { mark, name, roots = [], attached } = each
      const directories = roots.map(({ root }) => root)
      const said = roots.find(({ why, instead }) => (why ?? instead) !== undefined)
      return {
        mark,
        name,
        directories,
        attached: attached === true,
        over: over
          .filter(directory => keeps(each, directory))
          .map(directory => ({ directory, whole: directories.includes(directory) })),
        ...(said?.why === undefined ? {} : { why: said.why }),
        ...(said?.instead === undefined ? {} : { instead: said.instead }),
      }
    })
}
