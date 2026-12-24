import { RE2JS } from 're2js'
import type { FileSearchPattern } from '@omne-harness/execution-environment-contract'
import { compileGlob } from './glob.ts'

/** Lines are looked for with `find`, which gives where the match starts, or -1. `mayHold` answers for a whole text at once.
 *  `longest`: so many characters may be looked through before others get their turn, and no line may be longer. */
export type LinePattern = Readonly<{
  kind: 'line'
  longest: number
  mayHold(text: string): boolean
  find(line: string): number
}>
export type NamePattern = Readonly<{ kind: 'name'; matches(path: string, name: string): boolean }>
export type CompiledPattern = NamePattern | LinePattern

/** The steps an expression may take at a time: at worst each instruction of it once for each character. */
const STEPS = 2 ** 22
const LONGEST = 2 ** 15
const LONGEST_AT_LEAST = 2 ** 10

/** Without the case, every letter as long as it was: only the dotted capital I is not of itself. */
const fold = (text: string): string => text.replaceAll('İ', 'i').toLowerCase().replaceAll('ς', 'σ')
const asWritten = (text: string): string => text

function expression(regex: string, ignoreCase: boolean): LinePattern | undefined {
  let compiled: RE2JS
  try {
    compiled = RE2JS.compile(regex, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  } catch {
    return undefined
  }
  return {
    kind: 'line',
    longest: Math.max(LONGEST_AT_LEAST, Math.min(LONGEST, STEPS / compiled.programSize())),
    mayHold: () => true,
    find(line) {
      const matcher = compiled.matcher(line)
      return matcher.find() ? matcher.start() : -1
    },
  }
}

/** Undefined for what no search can be made of: an empty pattern, words over two lines, a glob or an expression not well written. */
export function compilePattern(
  pattern: FileSearchPattern,
  ignoreCase: boolean,
): CompiledPattern | undefined {
  const cased = ignoreCase ? fold : asWritten
  switch (pattern.by) {
    case 'name': {
      const glob = compileGlob(pattern.glob, { braces: true, ignoreCase })
      if (pattern.glob === '' || glob === undefined) return undefined
      const whole = pattern.glob.includes('/')
      return { kind: 'name', matches: (path, name) => glob(whole ? path : name) }
    }
    case 'part': {
      const { part } = pattern
      if (part === '') return undefined
      const sought = cased(part)
      const glob = part.includes('*') ? compileGlob(part, { braces: true, ignoreCase }) : undefined
      const whole = part.includes('/')
      return {
        kind: 'name',
        matches(path, name) {
          const subject = whole ? path : name
          return cased(subject).includes(sought) || glob?.(subject) === true
        },
      }
    }
    case 'text': {
      const { text } = pattern
      if (text === '' || /[\n\r]/u.test(text)) return undefined
      const sought = cased(text)
      return {
        kind: 'line',
        longest: Number.POSITIVE_INFINITY,
        mayHold: whole => cased(whole).includes(sought),
        find: line => cased(line).indexOf(sought),
      }
    }
    case 'regex':
      return pattern.regex === '' ? undefined : expression(pattern.regex, ignoreCase)
  }
}
