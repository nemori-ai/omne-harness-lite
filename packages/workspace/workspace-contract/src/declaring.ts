import { createScanner, type Node } from 'jsonc-parser'
import { conventionsIn, type ConventionName } from './conventions.ts'
import type { DeclareAsked, SettingsFile } from './convention-service.ts'
import type { RelativePath } from './files.ts'
import {
  NotSettings,
  propertiesOf,
  readBoth,
  settingsTree,
  type SettingsTexts,
  type UnreadableSettings,
} from './workspace-settings.ts'

type SyntaxKinds = typeof import('jsonc-parser').SyntaxKind

const COMMA = 5 satisfies SyntaxKinds['CommaToken']
const LINE_COMMENT = 12 satisfies SyntaxKinds['LineCommentTrivia']
const BLOCK_COMMENT = 13 satisfies SyntaxKinds['BlockCommentTrivia']
const LINE_BREAK = 14 satisfies SyntaxKinds['LineBreakTrivia']
const SPACE = 15 satisfies SyntaxKinds['Trivia']

const SECTION = 'conventions'
const STEP = '  '
type Laid = Readonly<{ text: string; start: number; eol: string }>
type Splice = Readonly<{ at: number; to: number; put: string }>

const lineIndent = ({ text }: Laid, offset: number): string =>
  /^[ \t]*/u.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1))?.[0] ?? ''

const property = (name: string, value: string): string => `${JSON.stringify(name)}: ${value}`

/** Behind a property: its comma, when there is one, and a comment on the same line. */
function behind({ text }: Laid, ends: number): Readonly<{ comma: boolean; at: number }> {
  const scanner = createScanner(text)
  let found = { comma: false, at: ends }
  let isSameLine = true
  scanner.setPosition(ends)
  for (;;) {
    const kind: number = scanner.scan()
    const at = scanner.getPosition()
    switch (kind) {
      case SPACE:
        continue
      case LINE_BREAK:
        if (found.comma) return found
        isSameLine = false
        continue
      case LINE_COMMENT:
      case BLOCK_COMMENT:
        if (isSameLine) found = { ...found, at }
        continue
      case COMMA:
        found = { comma: true, at }
        isSameLine = true
        continue
      default:
        return found
    }
  }
}

/** Puts a property behind the last one of an object, laid out as that one is: `indent` is null within a line. */
function appended(
  laid: Laid,
  object: Node,
  put: (indent: string | null) => string,
): readonly Splice[] {
  const { text, start, eol } = laid
  const open = start + object.offset
  const close = open + object.length - 1
  const last = object.children?.at(-1)
  const isInLines = text.slice(open, close).includes('\n')
  if (last === undefined) {
    const outer = lineIndent(laid, open)
    const end = isInLines ? '' : eol + outer
    return [{ at: open + 1, to: open + 1, put: `${eol}${outer}${STEP}${put(outer + STEP)}${end}` }]
  }
  const begins = start + last.offset
  const ends = begins + last.length
  const { comma, at } = behind(laid, ends)
  if (!isInLines) {
    const gap = /[ \t]*$/u.exec(text.slice(open + 1, begins))?.[0] ?? ''
    return [{ at, to: at, put: `${comma ? '' : ','}${gap}${put(null)}` }]
  }
  const indent = lineIndent(laid, begins)
  const line = `${eol}${indent}${put(indent)}`
  if (comma) return [{ at, to: at, put: `${line},` }]
  return [
    { at: ends, to: ends, put: ',' },
    { at, to: at, put: line },
  ]
}

const spliced = (text: string, splices: readonly Splice[]): string =>
  splices
    .toReversed()
    .reduce((now, { at, to, put }) => now.slice(0, at) + put + now.slice(to), text)

const valueAt = (node: Node, name: string): Node | undefined =>
  propertiesOf(node).findLast(([each]) => each === name)?.[1]

function withConvention(
  text: string | null,
  path: RelativePath,
  convention: ConventionName | null,
): string {
  const said = JSON.stringify(convention)
  if (text === null) return `${JSON.stringify({ [SECTION]: { [path]: convention } }, null, STEP)}\n`
  if (conventionsIn(text).get(path) === convention) return text
  const { start, root } = settingsTree(text)
  const laid = { text, start, eol: /\r?\n/u.exec(text)?.[0] ?? '\n' }
  const section = valueAt(root, SECTION)
  const whole = (indent: string | null) =>
    indent === null
      ? `{ ${property(path, said)} }`
      : `{${laid.eol}${indent}${STEP}${property(path, said)}${laid.eol}${indent}}`
  if (section === undefined)
    return spliced(
      text,
      appended(laid, root, indent => property(SECTION, whole(indent))),
    )
  const here = section.type === 'object' ? valueAt(section, path) : section
  if (here === undefined)
    return spliced(
      text,
      appended(laid, section, () => property(path, said)),
    )
  const at = start + here.offset
  const put = here === section ? whole(lineIndent(laid, at)) : said
  return spliced(text, [{ at, to: at + here.length, put }])
}

type Range = Readonly<{ at: number; to: number }>

function commaAfter({ text }: Laid, ends: number): number | null {
  const scanner = createScanner(text, true)
  scanner.setPosition(ends)
  const kind: number = scanner.scan()
  return kind === COMMA ? scanner.getTokenOffset() : null
}

/** A property and its comma, and the line they had to themselves. What else stands there, a comment, stays. */
function takenOut({ text }: Laid, { at: begins, to: ends }: Range, comma: number | null): Range {
  const isJoined = comma !== null && /^\s*$/u.test(text.slice(ends, comma))
  const last = isJoined ? comma + 1 : ends
  const lead = /(\r?\n)?[ \t]*$/u.exec(text.slice(0, begins))
  const hasLineBefore = lead?.[1] !== undefined
  const next = last + (/^[ \t]*/u.exec(text.slice(last))?.[0].length ?? 0)
  const isLineEnd = next === text.length || /^\r?\n/u.test(text.slice(next))
  if (hasLineBefore && isLineEnd) return { at: lead?.index ?? begins, to: next }
  const isLast = isLineEnd || text[next] === '}'
  return isLast && !hasLineBefore
    ? { at: lead?.index ?? begins, to: last }
    : { at: begins, to: next }
}

function withoutConvention(text: string, path: RelativePath): string {
  if (!conventionsIn(text).has(path)) return text
  const { start, root } = settingsTree(text)
  const laid = { text, start, eol: '' }
  const ranges: Range[] = []
  let stays: number | null = null
  for (const each of valueAt(root, SECTION)?.children ?? []) {
    const range = { at: start + each.offset, to: start + each.offset + each.length }
    if (each.children?.[0]?.value !== path) {
      stays = range.to
      continue
    }
    const comma = commaAfter(laid, range.to)
    ranges.push(takenOut(laid, range, comma))
    if (comma !== null) ranges.push({ at: comma, to: comma + 1 })
    const before = comma === null && stays !== null ? commaAfter(laid, stays) : null
    if (before !== null) ranges.push({ at: before, to: before + 1 })
  }
  let kept = ''
  let from = 0
  for (const { at, to } of ranges.toSorted((one, other) => one.at - other.at)) {
    kept += text.slice(from, Math.max(from, at))
    from = Math.max(from, to)
  }
  return kept + text.slice(from)
}

export type DeclarationEdit = Readonly<{ file: SettingsFile; path: RelativePath }> &
  (Readonly<{ kind: 'write'; said: ConventionName | null }> | Readonly<{ kind: 'take-out' }>)

/** Null when it cannot be written so that it says just that, and all it said of other directories. */
export function editedSettings(text: string | null, edit: DeclarationEdit): string | null {
  const { path } = edit
  const said = new Map(text === null ? [] : conventionsIn(text))
  if (edit.kind === 'write') said.set(path, edit.said)
  else said.delete(path)
  const next =
    edit.kind === 'write'
      ? withConvention(text, path, edit.said)
      : withoutConvention(text ?? '{}', path)
  return isSaying(next, said) ? next : null
}

function isSaying(text: string, said: ReadonlyMap<RelativePath, ConventionName | null>): boolean {
  try {
    const now = conventionsIn(text)
    return now.size === said.size && [...said].every(([path, each]) => now.get(path) === each)
  } catch (error) {
    if (error instanceof NotSettings) return false
    throw error
  }
}

export type DeclaringStep =
  | Readonly<{ kind: 'said' }>
  /** This machine says something else of it, which goes first. */
  | Readonly<{ kind: 'overridden' }>
  | DeclarationEdit
  | UnreadableSettings

const SAID = { kind: 'said' } as const

/** The one entry to change so that the two files say together what is asked. */
export function declaringStep(
  files: SettingsTexts,
  path: RelativePath,
  asked: Pick<DeclareAsked, 'act' | 'convention' | 'into'>,
): DeclaringStep {
  const read = readBoth(files, conventionsIn)
  if (read.kind === 'unreadable') return read
  const { convention, into } = asked
  const shared = read.shared?.get(path)
  const local = read.local?.get(path)
  const follows = (local === undefined ? shared : local) === convention
  switch (asked.act) {
    case 'follow':
      if (follows) return SAID
      if (local === null && shared === convention) return { kind: 'take-out', file: 'local', path }
      return into === 'shared' && local !== undefined
        ? { kind: 'overridden' }
        : { kind: 'write', file: into, path, said: convention }
    case 'withdraw':
      return (into === 'shared' ? shared : local) === convention
        ? { kind: 'take-out', file: into, path }
        : SAID
    case 'not-here':
      return follows ? { kind: 'write', file: 'local', path, said: null } : SAID
  }
}

export const isNotSettings = (error: unknown): error is Error => error instanceof NotSettings
