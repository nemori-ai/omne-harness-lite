import { createScanner, type Node } from 'jsonc-parser'
import {
  asWritten,
  conventionsIn,
  type ConventionName,
  type Spelled,
  type WrittenConventions,
} from './conventions.ts'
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

const isBlank = (sign: string | undefined): boolean => sign === ' ' || sign === '\t'

function blanksBefore(text: string, at: number): number {
  let from = at
  while (isBlank(text[from - 1])) from -= 1
  return from
}

function blanksBehind(text: string, at: number): number {
  let to = at
  while (isBlank(text[to])) to += 1
  return to
}

function lineIndent({ text }: Laid, offset: number): string {
  const begins = text.lastIndexOf('\n', offset) + 1
  return text.slice(begins, blanksBehind(text, begins))
}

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
    const gap = text.slice(blanksBefore(text, begins), begins)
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

function commaAfter(text: string, ends: number): number | null {
  const scanner = createScanner(text, true)
  scanner.setPosition(ends)
  const kind: number = scanner.scan()
  return kind === COMMA ? scanner.getTokenOffset() : null
}

/** A property and its comma, and the line they had to themselves. What else stands there, a comment, stays. */
function takenOut(text: string, { at: begins, to: ends }: Range, comma: number | null): Range {
  const isJoined = comma !== null && text.slice(ends, comma).trim() === ''
  const to = blanksBehind(text, isJoined ? comma + 1 : ends)
  const line = blanksBefore(text, begins)
  const isLine = text[line - 1] === '\n' && /^\r?\n/u.test(text.slice(to))
  if (!isLine) return { at: begins, to }
  return { at: text[line - 2] === '\r' ? line - 2 : line - 1, to }
}

function withoutConventions(text: string, paths: readonly RelativePath[]): string {
  const { start, root } = settingsTree(text)
  const ranges: Range[] = []
  let stays: number | null = null
  for (const each of valueAt(root, SECTION)?.children ?? []) {
    const range = { at: start + each.offset, to: start + each.offset + each.length }
    if (!paths.includes(each.children?.[0]?.value as RelativePath)) {
      stays = range.to
      continue
    }
    const comma = commaAfter(text, range.to)
    ranges.push(takenOut(text, range, comma))
    if (comma !== null) ranges.push({ at: comma, to: comma + 1 })
    const before = comma === null && stays !== null ? commaAfter(text, stays) : null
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

export type DeclarationEdit = Readonly<{ file: SettingsFile }> &
  (
    | Readonly<{ kind: 'write'; path: RelativePath; said: ConventionName | null }>
    | Readonly<{ kind: 'take-out'; paths: readonly RelativePath[] }>
  )

/** Null when it cannot be written so that it says just that, and all it said of other directories. */
export function editedSettings(text: string | null, edit: DeclarationEdit): string | null {
  const said = new Map(text === null ? [] : conventionsIn(text))
  if (edit.kind === 'write') said.set(edit.path, edit.said)
  else for (const path of edit.paths) said.delete(path)
  const next =
    edit.kind === 'write'
      ? withConvention(text, edit.path, edit.said)
      : withoutConventions(text ?? '{}', edit.paths)
  return isSaying(next, said) ? next : null
}

const textOf = (said: WrittenConventions): string => JSON.stringify([...said].toSorted())

function isSaying(text: string, said: WrittenConventions): boolean {
  try {
    return textOf(conventionsIn(text)) === textOf(said)
  } catch (error) {
    if (error instanceof NotSettings) return false
    throw error
  }
}

export type DeclaringStep =
  | Readonly<{ kind: 'said' }>
  | Readonly<{ kind: 'overridden' }>
  | DeclarationEdit
  | UnreadableSettings

const SAID = { kind: 'said' } as const

type SaidThere = Readonly<{
  paths: readonly RelativePath[]
  said: ConventionName | null | undefined
}>

/** What each file says of one directory, and by which spellings; the last one counts. */
export function saidOf(
  files: SettingsTexts,
  directory: RelativePath,
  spelled: Spelled = asWritten,
): UnreadableSettings | Readonly<{ kind: 'read' } & Record<SettingsFile, SaidThere>> {
  const read = readBoth(files, conventionsIn)
  if (read.kind === 'unreadable') return read
  const there = (written: WrittenConventions | null): SaidThere => {
    const paths = [...(written?.keys() ?? [])].filter(path => spelled(path) === directory)
    const last = paths.at(-1)
    return { paths, said: last === undefined ? undefined : written?.get(last) }
  }
  return { kind: 'read', shared: there(read.shared), local: there(read.local) }
}

/** The one entry to change so that the two files say together what is asked. */
export function declaringStep(
  files: SettingsTexts,
  directory: RelativePath,
  asked: Pick<DeclareAsked, 'act' | 'convention' | 'into'>,
  spelled: Spelled = asWritten,
): DeclaringStep {
  const read = saidOf(files, directory, spelled)
  if (read.kind === 'unreadable') return read
  const { convention, into } = asked
  const { shared, local } = { shared: read.shared.said, local: read.local.said }
  const takenOut = (file: SettingsFile) =>
    ({ kind: 'take-out', file, paths: read[file].paths }) as const
  const written = (file: SettingsFile, said: ConventionName | null) =>
    ({ kind: 'write', file, path: read[file].paths.at(-1) ?? directory, said }) as const
  const follows = (local === undefined ? shared : local) === convention
  switch (asked.act) {
    case 'follow':
      if (follows) return SAID
      if (local === null && shared === convention) return takenOut('local')
      return into === 'shared' && local !== undefined
        ? { kind: 'overridden' }
        : written(into, convention)
    case 'withdraw':
      return (into === 'shared' ? shared : local) === convention ? takenOut(into) : SAID
    case 'not-here':
      return follows ? written('local', null) : SAID
  }
}

export const isNotSettings = (error: unknown): error is Error => error instanceof NotSettings
