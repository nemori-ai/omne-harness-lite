import { createScanner, type Node } from 'jsonc-parser'
import { conventionsIn, type ConventionName } from './conventions.ts'
import type { RelativePath } from './files.ts'
import { NotSettings, propertiesOf, settingsTree } from './workspace-settings.ts'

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

/**
 * The text of a settings file once it says that a directory follows a convention: only that is written, and every
 * other byte stays. The same text when it says so already. Throws what reading it would.
 */
export function withConvention(
  text: string | null,
  path: RelativePath,
  convention: ConventionName,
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

export const isNotSettings = (error: unknown): error is Error => error instanceof NotSettings
