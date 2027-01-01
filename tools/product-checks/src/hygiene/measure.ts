import { isTestPath } from '@omne-harness/repo-toolchain/core/rule'
import type { Band, HygieneBaseline, HygieneLimits } from './baseline.ts'
import { outsideAllowlist } from './documents.ts'
import { measureSource, type CommentMeasure } from './source.ts'
import { measureSpec } from './spec.ts'

export interface TextFile {
  readonly path: string
  readonly text: string
}

export interface BandMeasure extends Band {
  /** The line the longest stands on. */
  readonly longestLine: number
}

export interface Measurements {
  readonly documentPaths: ReadonlySet<string>
  readonly sourcePaths: ReadonlySet<string>
  readonly documents: readonly string[]
  readonly comments: ReadonlyMap<string, CommentMeasure>
  readonly files: ReadonlyMap<string, number>
  readonly functions: ReadonlyMap<string, BandMeasure>
  readonly specPaths: ReadonlySet<string>
  readonly specChars: ReadonlyMap<string, number>
  readonly specLongLines: ReadonlyMap<string, BandMeasure>
}

const SOURCE_ROOTS = /^(packages|apps|tools)\//u
const SOURCE_EXTENSION = /\.(ts|tsx|mts|mjs)$/u
const SKIPPED_SEGMENT = /(^|\/)(node_modules|dist)\//u

export function isCheckedSource(path: string): boolean {
  return (
    SOURCE_ROOTS.test(path) &&
    path.includes('/src/') &&
    SOURCE_EXTENSION.test(path) &&
    !SKIPPED_SEGMENT.test(path) &&
    !/\.d\.[cm]?ts$/u.test(path) &&
    !/\.generated\./u.test(path) &&
    !isTestPath(path)
  )
}

export function measure(
  documentPaths: readonly string[],
  isPrivateMember: (directory: string) => boolean,
  sources: readonly TextFile[],
  specs: readonly TextFile[],
  limits: HygieneLimits,
): Measurements {
  const comments = new Map<string, CommentMeasure>()
  const files = new Map<string, number>()
  const functions = new Map<string, BandMeasure>()
  const sourcePaths = new Set<string>()
  const specChars = new Map<string, number>()
  const specLongLines = new Map<string, BandMeasure>()
  for (const source of sources) {
    if (!isCheckedSource(source.path)) continue
    sourcePaths.add(source.path)
    const result = measureSource(source.path, source.text, limits)
    if (result.comments.count > 0) comments.set(source.path, result.comments)
    if (result.lines > limits.fileLines) files.set(source.path, result.lines)
    if (result.functions.count > 0) functions.set(source.path, result.functions)
  }
  for (const spec of specs) {
    const { chars, longLines } = measureSpec(spec.text, limits.specLineChars)
    if (chars > limits.specChars) specChars.set(spec.path, chars)
    if (longLines.count > 0) specLongLines.set(spec.path, longLines)
  }
  return {
    documentPaths: new Set(documentPaths),
    sourcePaths,
    documents: outsideAllowlist(documentPaths, isPrivateMember),
    comments,
    files,
    functions,
    specPaths: new Set(specs.map(({ path }) => path)),
    specChars,
    specLongLines,
  }
}

const bandsOf = (found: ReadonlyMap<string, BandMeasure>): Record<string, Band> =>
  Object.fromEntries([...found].map(([path, { count, longest }]) => [path, { count, longest }]))

export function baselineOf(current: Measurements, limits: HygieneLimits): HygieneBaseline {
  return {
    limits,
    documents: [...current.documents],
    comments: Object.fromEntries([...current.comments].map(([path, value]) => [path, value.count])),
    sizes: {
      files: Object.fromEntries(current.files),
      functions: bandsOf(current.functions),
    },
    specs: {
      chars: Object.fromEntries(current.specChars),
      longLines: bandsOf(current.specLongLines),
    },
  }
}
