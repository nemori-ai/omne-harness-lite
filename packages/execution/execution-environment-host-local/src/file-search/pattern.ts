import { RE2JS } from 're2js'
import type { FileSearchPattern } from '@omne-harness/execution-environment-contract'
import { compileGlob } from './glob.ts'

/** Lines are looked for with `find`, which gives where the match starts, or -1. `mayHold` answers for a whole text at once. */
export type LinePattern = Readonly<{
  kind: 'line'
  mayHold(text: string): boolean
  find(line: string): number
}>
export type NamePattern = Readonly<{ kind: 'name'; matches(path: string, name: string): boolean }>
export type CompiledPattern = NamePattern | LinePattern

function expression(regex: string, ignoreCase: boolean): LinePattern | undefined {
  let compiled: RE2JS
  try {
    compiled = RE2JS.compile(regex, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  } catch {
    return undefined
  }
  return {
    kind: 'line',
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
  switch (pattern.by) {
    case 'name': {
      const glob = compileGlob(pattern.glob, { braces: true, ignoreCase })
      if (pattern.glob === '' || glob === undefined) return undefined
      const whole = pattern.glob.includes('/')
      return { kind: 'name', matches: (path, name) => glob(whole ? path : name) }
    }
    case 'text': {
      const { text } = pattern
      if (text === '' || /[\n\r]/u.test(text)) return undefined
      if (ignoreCase) return expression(RE2JS.quote(text), true)
      return {
        kind: 'line',
        mayHold: whole => whole.includes(text),
        find: line => line.indexOf(text),
      }
    }
    case 'regex':
      return pattern.regex === '' ? undefined : expression(pattern.regex, ignoreCase)
  }
}
