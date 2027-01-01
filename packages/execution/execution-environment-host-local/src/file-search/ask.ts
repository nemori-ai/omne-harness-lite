import {
  withinScope,
  type FacilityResult,
  type FileSearchRejection,
  type FileSearchRequest,
  type FilesScope,
  type PathStyle,
  type TextOfFile,
} from '@omne-harness/execution-environment-contract'
import { excludedObjects, type ObjectOf } from '../excluded-paths.ts'
import type { HostFilesLimits } from '../host-file-tree.ts'
import { parseIgnoreRules } from './ignore-rules.ts'
import { isEntryName } from './names.ts'
import { compilePattern } from './pattern.ts'
import { isSearchPosition, type SearchAsked } from './walk.ts'

const monotonicMs = () =>
  /* wall-clock: operation-timing -- End a search at its time limit. */ performance.now()

export type SearchBounds = Readonly<{
  limits: HostFilesLimits
  scope: FilesScope
  pathStyle: PathStyle
  objectOf: ObjectOf
  now?: () => number
  textOf?: (() => TextOfFile<unknown> | undefined) | undefined
}>

/** How many entries or hits one answer holds, or undefined when the caller asks for a number it cannot have. */
export function pageLimit(asked: number | undefined, most: number): number | undefined {
  const limit = asked ?? most
  return Number.isSafeInteger(limit) && limit >= 1 && limit <= most ? limit : undefined
}

export function isListPosition(after: string | undefined): boolean {
  return after === undefined || isEntryName(after)
}

/** Whether a path below a directory is out of what may be read. The directory itself was already judged by its caller. */
export function outsideReads(
  { scope, pathStyle }: Pick<SearchBounds, 'scope' | 'pathStyle'>,
  directory: string,
): (path: string) => boolean {
  // A root given by a link is entered by its real path, which the text of the scope does not hold.
  const judged = withinScope(scope, 'read', directory, pathStyle)
  return path => judged && !withinScope(scope, 'read', path, pathStyle)
}

/** The same for an entry looked at, which may be a root left out under a name the scope does not hold. */
function excludedReads(bounds: SearchBounds, directory: string): SearchAsked['outside'] {
  const { scope, objectOf } = bounds
  const outside = outsideReads(bounds, directory)
  let objects: ReturnType<typeof excludedObjects> | undefined
  return async (path, object) => {
    if (outside(path)) return true
    objects ??= excludedObjects(scope, 'read', objectOf)
    return (await objects)(object)
  }
}

/** The port as this search asks it: for its asker, and none where the assembly supplies none. */
function readingOut(
  { access, plainOnly }: FileSearchRequest<unknown>,
  { textOf }: SearchBounds,
): Pick<SearchAsked, 'textOf'> {
  const port = plainOnly === true ? undefined : textOf?.()
  if (port === undefined) return {}
  return {
    textOf: {
      takes: name => port.takes(name),
      read: (name, bytes, withinMs) => port.read({ access, name, bytes, withinMs }),
    },
  }
}

/** What a search is asked, made ready to walk, or why it cannot be. */
export function searchAsked(
  request: FileSearchRequest<unknown>,
  bounds: SearchBounds,
): SearchAsked | FacilityResult<never> | FileSearchRejection {
  const { limits } = bounds
  const refusal = {
    kind: 'rejected',
    requestId: request.requestId,
    reason: 'invalidInput',
  } as const
  const hits = pageLimit(request.limit, limits.listPageLimit)
  const pattern = compilePattern(request.pattern, request.ignoreCase ?? false, {
    length: limits.searchExpressionLength,
    size: limits.searchExpressionSize,
  })
  const after = request.after && { ...request.after }
  if (typeof pattern === 'string') return { ...refusal, pattern }
  if (hits === undefined || (after !== undefined && !isSearchPosition(after))) return refusal
  return {
    path: request.path,
    pattern,
    recursive: request.recursive,
    exclude: new Set(request.excludeDirectories),
    ignoreFiles: [...(request.ignoreFiles ?? [])],
    ignoreAbove: (request.ignoreAbove ?? []).map(({ start, text }) => ({
      below: path => `${start}/${path}`,
      rules: parseIgnoreRules(text),
    })),
    after,
    outside: excludedReads(bounds, request.path),
    limits: {
      hits,
      entries: limits.searchEntryBudget,
      timeMs: limits.searchTimeMs,
      fileBytes: limits.searchFileBytes,
    },
    now: bounds.now ?? monotonicMs,
    ...readingOut(request, bounds),
  }
}
