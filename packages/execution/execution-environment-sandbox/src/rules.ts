import {
  excludedRoots,
  scopeRoots,
  scopeStanding,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'

/** What a program in the sandbox meets at a place: `refused` and `absent` are both out of its sight, and differ in what it is told. */
export type Treatment = 'write' | 'read' | 'refused' | 'absent'
/** One place and everything below it. The deepest that holds a path decides; where none does, it is read and not written. */
export type Area = Readonly<{ path: string; as: Treatment }>

/** Out of sight for whatever runs confined, whatever its placement allows. */
export type HiddenPlace = Readonly<{
  root: string
  as: 'refused' | 'absent'
  /** Read all the same. */
  shown?: readonly string[]
  /** Where a root of a placement may lie, and is then taken as one. */
  mayHold?: readonly string[]
}>

/** Every path is a real one. */
export type RulesInput = Readonly<{
  scope: FilesScope | undefined
  hidden: readonly HiddenPlace[]
  /** The system, the tools installed, the settings in the home. */
  readable: readonly string[]
  /** Its own temporary directory and the cache of downloads. */
  own: readonly string[]
  /** The git directory of the repository it starts in, where that lies outside the tree. */
  repositories: readonly string[]
  /** Read, never written, below any root: what other programs run by themselves. */
  kept: readonly string[]
}>

export type Rules = Readonly<{
  areas: readonly Area[]
  /** Roots it was to write and does not get. */
  withheld: readonly string[]
}>

/** Whether a real path is another or lies below it. */
export const holds = (root: string, path: string): boolean =>
  root === '/' || path === root || path.startsWith(`${root}/`)
const isHeld = (roots: readonly string[], path: string) => roots.some(root => holds(root, path))
export const depthOf = (path: string): number => (path === '/' ? 0 : path.split('/').length - 1)

const deepest = <T>(each: readonly T[], pathOf: (one: T) => string, path: string) =>
  each
    .filter(one => holds(pathOf(one), path))
    .reduce<T | undefined>(
      (found, one) =>
        found === undefined || depthOf(pathOf(one)) > depthOf(pathOf(found)) ? one : found,
      undefined,
    )

/** The place that decides about a path. Undefined: none does. */
export const areaOf = (areas: readonly Area[], path: string): Area | undefined =>
  deepest(areas, area => area.path, path)

const EFFECTS: readonly FileEffect[] = ['read', 'write']
const depthIn = (roots: readonly string[], path: string) =>
  depthOf(deepest(roots, root => root, path) ?? '/')

/** What one path meets. It turns only on which of the places given hold it. */
function treatmentOf(input: RulesInput, scope: FilesScope, path: string): Treatment {
  const writes = scopeRoots(scope, 'write')
  const roots = EFFECTS.flatMap(effect => scopeRoots(scope, effect) ?? [])
  let isOnlyShown = false
  for (const { root, as, shown = [], mayHold = [] } of input.hidden) {
    if (!holds(root, path)) continue
    const taken = [...roots, ...input.repositories].filter(each => isHeld(mayHold, each))
    if (isHeld([...input.own.filter(each => holds(root, each)), ...taken], path)) continue
    if (!isHeld(shown, path)) return as
    isOnlyShown = true
  }
  if (isOnlyShown) return 'read'
  const isUnseen = scopeStanding(scope, 'read', path, 'posix').kind === 'excluded'
  if (isHeld(input.kept, path)) return isUnseen ? 'refused' : 'read'
  if (isHeld([...input.own, ...input.repositories], path)) return 'write'
  if (isUnseen) return 'refused'
  const isReadable = isHeld(input.readable, path)
  const isWritten =
    scopeStanding(scope, 'write', path, 'posix').kind === 'inside' &&
    (!isReadable || depthIn(writes ?? [], path) > depthIn(input.readable, path))
  if (isWritten) return 'write'
  const isRead = scopeStanding(scope, 'read', path, 'posix').kind === 'inside'
  return isRead || isReadable ? 'read' : 'refused'
}

/** A root of the placement that lies where nothing may be seen, and not where one may lie. */
function rootOutOfSight(hidden: readonly HiddenPlace[], scope: FilesScope): string | undefined {
  const isTaken = (effect: FileEffect, root: string) =>
    hidden.every(
      ({ root: place, shown = [], mayHold = [] }) =>
        !holds(place, root) || isHeld(effect === 'read' ? [...mayHold, ...shown] : mayHold, root),
    )
  return EFFECTS.flatMap(effect =>
    (scopeRoots(scope, effect) ?? []).filter(root => !isTaken(effect, root)),
  )[0]
}

/** Pure. Refused: a root of the placement cannot be told apart from what must stay out of sight, so nothing starts in it. */
export function confinementRulesOf(input: RulesInput): Rules | Readonly<{ refused: string }> {
  const scope = input.scope ?? {}
  const refused = rootOutOfSight(input.hidden, scope)
  if (refused !== undefined) return { refused }
  const named = [
    '/',
    ...EFFECTS.flatMap(effect => [
      ...(scopeRoots(scope, effect) ?? []),
      ...excludedRoots(scope, effect).flatMap(each => [
        each.root,
        ...(each.below === 'deepest' ? (each.but ?? []) : []),
      ]),
    ]),
    ...input.hidden.flatMap(({ root, shown = [], mayHold = [] }) => [root, ...shown, ...mayHold]),
    ...input.readable,
    ...input.own,
    ...input.repositories,
    ...input.kept,
  ]
  const areas: Area[] = []
  for (const path of [...new Set(named)].toSorted((a, b) => depthOf(a) - depthOf(b))) {
    const as = treatmentOf(input, scope, path)
    if (as !== (areaOf(areas, path)?.as ?? 'read')) areas.push({ path, as })
  }
  const withheld = (scopeRoots(scope, 'write') ?? []).filter(
    root => (areaOf(areas, root)?.as ?? 'read') !== 'write',
  )
  return { areas, withheld }
}
