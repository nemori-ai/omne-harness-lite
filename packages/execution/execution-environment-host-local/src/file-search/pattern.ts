import type { FileSearchPattern } from '@omne-harness/execution-environment-contract'
import { compileExpression, type ExpressionLimits } from './expression.ts'
import { compileGlob } from './glob.ts'

/** Lines are looked for with `find`, which gives where the match starts, or -1. `mayHold` answers for a whole text at once.
 *  `steps`: how much work a line can be at worst. */
export type LinePattern = Readonly<{
  kind: 'line'
  steps(line: string): number
  mayHold(text: string): boolean
  find(line: string): number
}>
export type NamePattern = Readonly<{ kind: 'name'; matches(path: string, name: string): boolean }>
export type CompiledPattern = NamePattern | LinePattern

/** What each character costs beside the instructions it is given to. */
const EACH_CHARACTER = 4

/** Without the case, every letter as long as it was: only the dotted capital I is not of itself. */
const fold = (text: string): string => text.replaceAll('İ', 'i').toLowerCase().replaceAll('ς', 'σ')
const asWritten = (text: string): string => text

/** The parts between the stars stand in this order, the first at the start and the last at the end. */
function starred(typed: string): (subject: string) => boolean {
  const [first = '', ...others] = typed.split('*')
  const last = others.pop() ?? ''
  return subject => {
    const end = subject.length - last.length
    if (!subject.startsWith(first) || !subject.endsWith(last)) return false
    let at = first.length
    for (const part of others) {
      const found = subject.indexOf(part, at)
      if (found < 0) return false
      at = found + part.length
    }
    return at <= end
  }
}

/** `invalid`: an empty pattern, words over two lines, a glob or an expression not well written. */
export function compilePattern(
  pattern: FileSearchPattern,
  ignoreCase: boolean,
  expressions: ExpressionLimits,
): CompiledPattern | 'invalid' | 'tooLarge' {
  const cased = ignoreCase ? fold : asWritten
  switch (pattern.by) {
    case 'name': {
      const glob = compileGlob(pattern.glob, { braces: true, ignoreCase })
      if (pattern.glob === '' || glob === undefined) return 'invalid'
      const whole = pattern.glob.includes('/')
      return { kind: 'name', matches: (path, name) => glob(whole ? path : name) }
    }
    case 'part': {
      const { part } = pattern
      if (part === '') return 'invalid'
      const sought = cased(part)
      const like = part.includes('*') ? starred(sought) : () => false
      const whole = part.includes('/')
      return {
        kind: 'name',
        matches(path, name) {
          const subject = cased(whole ? path : name)
          return subject.includes(sought) || like(subject)
        },
      }
    }
    case 'text': {
      const { text } = pattern
      if (text === '' || /[\n\r]/u.test(text)) return 'invalid'
      const sought = cased(text)
      return {
        kind: 'line',
        steps: () => 0,
        mayHold: whole => cased(whole).includes(sought),
        find: line => cased(line).indexOf(sought),
      }
    }
    case 'regex': {
      const expression = compileExpression(pattern.regex, ignoreCase, expressions)
      if (typeof expression === 'string') return expression
      return {
        kind: 'line',
        steps: line => (line.length + 1) * (expression.size + EACH_CHARACTER),
        mayHold: () => true,
        find: expression.find,
      }
    }
  }
}
