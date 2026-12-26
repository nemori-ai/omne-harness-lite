import {
  parseTree,
  printParseErrorCode,
  type Node,
  type ParseError,
  type ParseOptions,
} from 'jsonc-parser'
import type { RelativePath } from './files.ts'

export const SHARED_SETTINGS = '.omne/workspace.json' as RelativePath
export const LOCAL_SETTINGS = '.omne.local/workspace.json' as RelativePath

/** Each is the text of a file, null when there is none. */
export type SettingsTexts = Readonly<{ shared: string | null; local: string | null }>
export type UnreadableSettings = Readonly<{
  kind: 'unreadable'
  file: RelativePath
  reason: string
}>

export type Written = Readonly<Record<string, unknown>>
export class NotSettings extends Error {}

const BYTE_ORDER_MARK = '\uFEFF'
const COMMENTS_AND_TRAILING_COMMAS: ParseOptions = { allowTrailingComma: true }

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length

export type SettingsTree = Readonly<{ start: number; root: Node }>

/** The tree of a settings text; its offsets count from `start`, past a byte order mark. */
export function settingsTree(text: string): SettingsTree {
  const start = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0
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
