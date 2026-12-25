import { RE2JS } from 're2js'

/** `length`: in characters. `size`: in instructions of what it compiles to. */
export type ExpressionLimits = Readonly<{ length: number; size: number }>
export type Expression = Readonly<{
  size: number
  /** Where the match starts, or -1. */
  find(line: string): number
}>

const PIECE =
  /(?<nothing>\\Q(?:\\E|$)|\(\?[\w-]*\))|\\Q(?<quoted>[\s\S]*?)(?:\\E|$)|\\[pPx]\{[^}]*\}|\\[\s\S]|\[\^?\]?(?:\\[\s\S]|\[:\^?\w+:\]|[^\]\\])*\]|\{(?<least>\d+)(?:,(?<most>\d*))?\}|(?<open>\((?:\?(?:P?<\w+>|<?[=!]|[\w-]*:))?)|[\s\S]/gu

/** About how many instructions an expression is once its counted repeats are written out, told without compiling it. */
export function writtenSize(regex: string): number {
  let [size, last] = [0, 0]
  const outer: [size: number, group: number][] = []
  for (const { 0: piece, groups = {} } of regex.matchAll(PIECE)) {
    const { nothing, quoted, least, most, open } = groups
    if (nothing !== undefined) continue
    if (least !== undefined) last *= Math.max(1, Number(least), Number(most ?? 0))
    else if ('*+?'.includes(piece)) last++
    else if (open !== undefined) {
      const captures = open === '(' || open.endsWith('>')
      outer.push([size + last, captures ? 2 : 0])
      ;[size, last] = [0, 0]
    } else if (piece === ')') {
      const [before, group] = outer.pop() ?? [0, 0]
      ;[size, last] = [before, size + last + group]
    } else [size, last] = [size + last + Math.max(0, (quoted?.length ?? 1) - 1), 1]
  }
  return outer.reduce((sum, [before]) => sum + before, size + last)
}

/** To compile takes as long as the expression is large: one that is far too large is not compiled to be told so. */
const COMPILED_AT_MOST = 4

export function compileExpression(
  regex: string,
  ignoreCase: boolean,
  limits: ExpressionLimits,
): Expression | 'invalid' | 'tooLarge' {
  if (regex === '') return 'invalid'
  if (regex.length > limits.length) return 'tooLarge'
  if (writtenSize(regex) > limits.size * COMPILED_AT_MOST) return 'tooLarge'
  let compiled: RE2JS
  try {
    compiled = RE2JS.compile(regex, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  } catch {
    return 'invalid'
  }
  const size = compiled.programSize()
  if (size > limits.size) return 'tooLarge'
  return {
    size,
    find(line) {
      const matcher = compiled.matcher(line)
      return matcher.find() ? matcher.start() : -1
    },
  }
}
