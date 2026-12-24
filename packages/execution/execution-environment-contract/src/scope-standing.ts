import {
  pathParts,
  segmentsBelow,
  type ExcludedRoot,
  type FileEffect,
  type FilesScope,
} from './files-scope.ts'

export type ScopeStanding =
  | Readonly<{ kind: 'inside' }>
  | Readonly<{ kind: 'outside' }>
  | Readonly<{ kind: 'excluded'; by: ExcludedRoot }>

export function scopeRoots(scope: FilesScope, effect: FileEffect): readonly string[] | undefined {
  const side = scope[effect]
  if (side === undefined) return undefined
  return typeof side === 'string' ? [side] : [...new Set(side)]
}

export function excludedRoots(scope: FilesScope, effect: FileEffect): readonly ExcludedRoot[] {
  return scope.except?.[effect] ?? []
}

function deepestHolding<T>(
  roots: readonly T[],
  rootOf: (each: T) => string,
  path: string,
  platform: NodeJS.Platform,
): Readonly<{ each: T; left: number }> | undefined {
  let found: Readonly<{ each: T; left: number }> | undefined
  for (const each of roots) {
    const left = segmentsBelow(rootOf(each), path, platform)?.length
    if (left !== undefined && (found === undefined || left < found.left)) found = { each, left }
  }
  return found
}

const INSIDE: ScopeStanding = Object.freeze({ kind: 'inside' })
const OUTSIDE: ScopeStanding = Object.freeze({ kind: 'outside' })
const itself = (root: string) => root
const rootOfExcluded = (excluded: ExcludedRoot) => excluded.root
const givenBack = (excluded: ExcludedRoot) =>
  excluded.below === 'deepest' ? (excluded.but ?? []) : []

/** Where a path stands on a side. As deep as an allowed root, an excluded one wins. An excluded root that is no plain absolute path takes the whole side out; a path that is none gets through only a side that leaves nothing out. */
export function scopeStanding(
  scope: FilesScope,
  effect: FileEffect,
  path: string,
  platform: NodeJS.Platform = process.platform,
): ScopeStanding {
  const excluded = excludedRoots(scope, effect)
  const untold = excluded.find(each => pathParts(each.root, platform) === undefined)
  if (untold !== undefined) return { kind: 'excluded', by: untold }
  const whole = excluded.filter(each => each.below === 'all')
  const by = deepestHolding(whole, rootOfExcluded, path, platform)
  if (by !== undefined) return { kind: 'excluded', by: by.each }
  const roots = scopeRoots(scope, effect)
  const allowed = deepestHolding(roots ?? excluded.flatMap(givenBack), itself, path, platform)
  const out = deepestHolding(excluded, rootOfExcluded, path, platform)
  if (out !== undefined && (allowed === undefined || out.left <= allowed.left))
    return { kind: 'excluded', by: out.each }
  if (allowed !== undefined) return INSIDE
  const free =
    roots === undefined && (excluded.length === 0 || pathParts(path, platform) !== undefined)
  return free ? INSIDE : OUTSIDE
}

/** The allowed root a path is inside by, the deepest when several hold it. Undefined: by none. */
export function scopeRootOf(
  scope: FilesScope,
  effect: FileEffect,
  path: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (scopeStanding(scope, effect, path, platform).kind !== 'inside') return undefined
  return deepestHolding(scopeRoots(scope, effect) ?? [], itself, path, platform)?.each
}

export function withinScope(
  scope: FilesScope,
  effect: FileEffect,
  path: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return scopeStanding(scope, effect, path, platform).kind === 'inside'
}

/** A root excluded from the side that lies below a path or is it: what takes the whole path reaches into it. */
export function excludedBelow(
  scope: FilesScope,
  effect: FileEffect,
  path: string,
  platform: NodeJS.Platform = process.platform,
): ExcludedRoot | undefined {
  return excludedRoots(scope, effect).find(
    each => segmentsBelow(path, each.root, platform) !== undefined,
  )
}

type SideKey = string | readonly string[] | null
const sideKey = (roots: readonly string[] | undefined): SideKey => {
  if (roots === undefined) return null
  const [only] = roots
  return roots.length === 1 && only !== undefined ? only : roots.toSorted()
}

type ExcludedKey = Readonly<Record<ExcludedRoot['below'] | 'but', readonly string[]>> | null
const excludedKey = (excluded: readonly ExcludedRoot[]): ExcludedKey => {
  if (excluded.length === 0) return null
  const set = (roots: readonly string[]) => [...new Set(roots)].sort()
  const named = (below: ExcludedRoot['below']) =>
    set(excluded.filter(each => each.below === below).map(rootOfExcluded))
  return { deepest: named('deepest'), all: named('all'), but: set(excluded.flatMap(givenBack)) }
}

type FilesScopeKey = readonly [
  read: SideKey,
  write: SideKey,
  notRead: ExcludedKey,
  notWrite: ExcludedKey,
]

/** Tells two scopes apart by what they let through; the words an excluded root carries are not part of that. */
export function filesScopeKey(scope: FilesScope | undefined): FilesScopeKey | null {
  if (scope === undefined) return null
  return [
    sideKey(scopeRoots(scope, 'read')),
    sideKey(scopeRoots(scope, 'write')),
    excludedKey(excludedRoots(scope, 'read')),
    excludedKey(excludedRoots(scope, 'write')),
  ]
}
