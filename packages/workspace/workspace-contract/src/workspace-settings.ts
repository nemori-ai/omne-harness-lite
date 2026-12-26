import {
  createScanner,
  parseTree,
  printParseErrorCode,
  type Node,
  type ParseError,
  type ParseOptions,
} from 'jsonc-parser'
import type { FileRefusal, RelativePath } from './files.ts'

export const SHARED_SETTINGS = '.omne/workspace.json' as RelativePath
export const LOCAL_SETTINGS = '.omne.local/workspace.json' as RelativePath

/** Each is the text of a file, null when there is none. */
export type SettingsTexts = Readonly<{ shared: string | null; local: string | null }>
export type UnreadableSettings = Readonly<{
  kind: 'unreadable'
  file: RelativePath
  reason: string
}>
/** The file is there, and is not read for what it is: a link, one of another name, one there is no right to. */
export type RefusedSettings = Readonly<{
  kind: 'file-refused'
  file: RelativePath
  refused: FileRefusal
}>

export type Written = Readonly<Record<string, unknown>>
export class NotSettings extends Error {}

const BYTE_ORDER_MARK = '\uFEFF'
const COMMENTS_AND_TRAILING_COMMAS: ParseOptions = { allowTrailingComma: true }

const DEEPEST = 100
type SyntaxKinds = typeof import('jsonc-parser').SyntaxKind
const OPENS: ReadonlySet<number> = new Set([
  1 satisfies SyntaxKinds['OpenBraceToken'],
  3 satisfies SyntaxKinds['OpenBracketToken'],
])
const CLOSES: ReadonlySet<number> = new Set([
  2 satisfies SyntaxKinds['CloseBraceToken'],
  4 satisfies SyntaxKinds['CloseBracketToken'],
])
const END = 17 satisfies SyntaxKinds['EOF']

/** What reads the tree calls itself for each level, and has only so much room. */
function isTooDeep(text: string): boolean {
  const scanner = createScanner(text, true)
  let depth = 0
  for (let kind: number = scanner.scan(); kind !== END; kind = scanner.scan()) {
    if (OPENS.has(kind)) depth += 1
    if (CLOSES.has(kind)) depth -= 1
    if (depth > DEEPEST) return true
  }
  return false
}

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length

export type SettingsTree = Readonly<{ start: number; root: Node }>

/** The tree of a settings text; its offsets count from `start`, past a byte order mark. */
export function settingsTree(text: string): SettingsTree {
  const start = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0
  if (isTooDeep(text.slice(start)))
    throw new NotSettings(`it goes more than ${String(DEEPEST)} levels deep`)
  const errors: ParseError[] = []
  const root = parseTree(text.slice(start), errors, COMMENTS_AND_TRAILING_COMMAS)
  const [first] = errors
  if (first !== undefined)
    throw new NotSettings(
      `${printParseErrorCode(first.error)} in line ${String(lineAt(text, first.offset + start))}`,
    )
  if (root?.type !== 'object') throw new NotSettings('it is not an object')
  return { start, root }
}

export const propertiesOf = (node: Node): readonly (readonly [name: string, value: Node])[] =>
  (node.children ?? []).flatMap(({ children: [name, value] = [] }) =>
    name === undefined || value === undefined ? [] : [[name.value as string, value] as const],
  )

function valueOf(node: Node): unknown {
  if (node.type === 'object')
    return Object.fromEntries(propertiesOf(node).map(([name, value]) => [name, valueOf(value)]))
  return node.type === 'array' ? (node.children ?? []).map(valueOf) : node.value
}

const isObject = (value: unknown): value is Written =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function sectionIn(text: string, name: string): Written {
  const section = (valueOf(settingsTree(text).root) as Written)[name] ?? {}
  if (!isObject(section)) throw new NotSettings(`${name} is not an object`)
  return section
}

/** One file that cannot be read makes both unreadable: neither stands in for the other. */
export function readBoth<T>(
  files: SettingsTexts,
  read: (text: string, of: 'shared' | 'local') => T,
): Readonly<{ kind: 'read'; shared: T | null; local: T | null }> | UnreadableSettings {
  const found: Record<'shared' | 'local', T | null> = { shared: null, local: null }
  for (const [of, file] of [
    ['shared', SHARED_SETTINGS],
    ['local', LOCAL_SETTINGS],
  ] as const) {
    const text = files[of]
    if (text === null) continue
    try {
      found[of] = read(text, of)
    } catch (error) {
      if (!(error instanceof NotSettings)) throw error
      return { kind: 'unreadable', file, reason: error.message }
    }
  }
  return { kind: 'read', ...found }
}
