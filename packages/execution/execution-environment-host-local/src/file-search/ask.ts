import {
  withinScope,
  type FileSearchRejection,
  type FileSearchRequest,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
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
  now?: () => number
}>

type Unasked = Extract<ReturnType<typeof compilePattern>, string>

export function rejectSearch(requestId: string, why: Unasked): FileSearchRejection {
  return {
    kind: 'rejected',
    requestId,
    reason: 'invalidInput',
    ...(why === 'tooLarge' && { pattern: why }),
  }
}

/** How many entries or hits one answer holds, or undefined when the caller asks for a number it cannot have. */
export function pageLimit(asked: number | undefined, most: number): number | undefined {
  const limit = asked ?? most
  return Number.isSafeInteger(limit) && limit >= 1 && limit <= most ? limit : undefined
}

export function isListPosition(after: string | undefined): boolean {
  return after === undefined || isEntryName(after)
}

/** Whether a path below a directory is out of what may be read. The directory itself was already judged by its caller. */
export function outsideReads(scope: FilesScope, directory: string): (path: string) => boolean {
  // A root given by a link is entered by its real path, which the text of the scope does not hold.
  const judged = withinScope(scope, 'read', directory)
  return path => judged && !withinScope(scope, 'read', path)
}

/** What a search is asked, made ready to walk, or why it cannot be. */
export function searchAsked(
  request: FileSearchRequest<unknown>,
  bounds: SearchBounds,
): SearchAsked | Unasked {
  const { limits, scope } = bounds
  const hits = pageLimit(request.limit, limits.listPageLimit)
  const pattern = compilePattern(request.pattern, request.ignoreCase ?? false, {
    length: limits.searchExpressionLength,
    size: limits.searchExpressionSize,
  })
  const after = request.after && { ...request.after }
  if (typeof pattern === 'string') return pattern
  if (hits === undefined || (after !== undefined && !isSearchPosition(after))) return 'invalid'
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
    outside: outsideReads(scope, request.path),
    limits: {
      hits,
      entries: limits.searchEntryBudget,
      timeMs: limits.searchTimeMs,
      fileBytes: limits.searchFileBytes,
    },
    now: bounds.now ?? monotonicMs,
  }
}
