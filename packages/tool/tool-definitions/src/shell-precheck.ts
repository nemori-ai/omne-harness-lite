import { posix } from 'node:path'
import {
  segmentsBelow,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { styleOf } from './files-paths.ts'
import { scopeRefusal, type ScopeRefusal } from './scope-refusal.ts'
import { writeTargets, type WriteTarget } from './shell-writes.ts'

export type ShellWord =
  | Readonly<{ kind: 'literal'; text: string; position: 'command' | 'argument' }>
  | Readonly<{ kind: 'redirect'; effect: FileEffect; text: string }>
  | Readonly<{ kind: 'opaque' }>

const SEPARATORS = new Set([';', '\n', '&', '|'])
const BREAKS = new Set([' ', '\t', ';', '\n', '&', '|', '<', '>', '(', ')'])
const GLOBS = new Set(['*', '?', '[', '{', '}'])
const QUOTED_ESCAPES = new Set(['$', '`', '"', '\\', '\n'])
const OPAQUE: ShellWord = Object.freeze({ kind: 'opaque' })

type Part = Readonly<{ text: string; opaque: boolean; next: number }>

const substitution = (script: string, at: number) =>
  script[at] === '`' || (script[at] === '$' && script[at + 1] === '(')

function doubleQuoted(script: string, at: number): Part | undefined {
  let text = ''
  let opaque = false
  for (let i = at; i < script.length; i += 1) {
    if (script[i] === '"') return { text, opaque, next: i + 1 }
    if (substitution(script, i)) return undefined
    opaque ||= script[i] === '$'
    const escaped = script[i] === '\\' && QUOTED_ESCAPES.has(script[i + 1] ?? '')
    if (escaped) i += 1
    if (!escaped || script[i] !== '\n') text += script[i]
  }
  return undefined
}

/** One part of a word: an escape, a quoted run or a plain character. Undefined: what this does not read. */
function part(script: string, at: number): Part | undefined {
  const char = script[at] ?? ''
  if (char === '\\') {
    const escaped = script[at + 1]
    if (escaped === undefined) return undefined
    return { text: escaped === '\n' ? '' : escaped, opaque: false, next: at + 2 }
  }
  if (char === "'") {
    const close = script.indexOf("'", at + 1)
    return close < 0
      ? undefined
      : { text: script.slice(at + 1, close), opaque: false, next: close + 1 }
  }
  if (char === '"') return doubleQuoted(script, at + 1)
  if (substitution(script, at)) return undefined
  return { text: char, opaque: char === '$' || GLOBS.has(char), next: at + 1 }
}

type Word = Readonly<{ text: string; opaque: boolean }>

function word(script: string, at: number): Readonly<{ value: Word; next: number }> | undefined {
  let text = ''
  let opaque = false
  let i = at
  while (i < script.length && !BREAKS.has(script[i] ?? '')) {
    const next = part(script, i)
    if (next === undefined) return undefined
    // A `~` that is quoted or escaped names a file, not the home: such a word is not judged.
    opaque ||= next.opaque || (i === at && script[i] !== '~' && next.text.startsWith('~'))
    text += next.text
    i = next.next
  }
  if ((text === '{' || text === '}') && i - at === 1) return undefined
  return { value: { text, opaque }, next: i }
}

type Redirect = Readonly<{ effect: FileEffect | 'none' | 'string'; next: number }>

function redirect(script: string, at: number): Redirect | 'none' | undefined {
  let i = at
  while (/[0-9]/u.test(script[i] ?? '')) i += 1
  const rest = script.slice(i, i + 3)
  const op = ['&>>', '<<<', '<<', '>>', '>|', '<>', '&>', '>&', '<&', '>', '<'].find(o =>
    rest.startsWith(o),
  )
  if (op === undefined || (op.startsWith('&') && i !== at)) return 'none'
  if (op === '<<') return undefined
  const next = i + op.length
  const dup = op.endsWith('&') ? /^(?:[0-9]+|-)/u.exec(script.slice(next)) : null
  if (dup !== null) return { effect: 'none', next: next + dup[0].length }
  if (op === '<<<') return { effect: 'string', next }
  return { effect: op === '<' || op === '<&' ? 'read' : 'write', next }
}

type Simple = Readonly<{ before: string; words: ShellWord[] }>

class Words {
  readonly commands: Simple[] = [{ before: '', words: [] }]
  #operators = ''
  #atCommand = true
  #pending: FileEffect | 'string' | undefined

  get done(): boolean {
    return this.#pending === undefined
  }

  redirect(effect: Redirect['effect']): boolean {
    if (!this.done) return false
    if (effect !== 'none') this.#pending = effect
    return true
  }

  separate(operator: string): boolean {
    this.#atCommand = true
    this.#operators += operator
    return this.done
  }

  #put(word: ShellWord): void {
    if (this.#operators !== '') this.commands.push({ before: this.#operators, words: [] })
    this.#operators = ''
    this.commands.at(-1)?.words.push(word)
  }

  add({ text, opaque }: Word): void {
    const pending = this.#pending
    this.#pending = undefined
    if (pending === 'string') return
    if (pending !== undefined)
      this.#put(opaque ? OPAQUE : { kind: 'redirect', effect: pending, text })
    else {
      this.#put(
        opaque
          ? OPAQUE
          : { kind: 'literal', text, position: this.#atCommand ? 'command' : 'argument' },
      )
      this.#atCommand = false
    }
  }
}

function step(script: string, at: number, words: Words): number | undefined {
  const char = script[at] ?? ''
  if (char === ' ' || char === '\t') return at + 1
  if (char === '\\' && script[at + 1] === '\n') return at + 2
  if (char === '#') return script.includes('\n', at) ? script.indexOf('\n', at) : script.length
  if (char === '(' || char === ')') return undefined
  const operator = redirect(script, at)
  if (operator === undefined) return undefined
  if (operator !== 'none') return words.redirect(operator.effect) ? operator.next : undefined
  if (SEPARATORS.has(char)) return words.separate(char) ? at + 1 : undefined
  const scanned = word(script, at)
  if (scanned !== undefined) words.add(scanned.value)
  return scanned?.next
}

function simpleCommands(script: string): readonly Simple[] | undefined {
  const words = new Words()
  for (let i: number | undefined = 0; i < script.length;) {
    i = step(script, i, words)
    if (i === undefined) return undefined
  }
  return words.done ? words.commands : undefined
}

/** The words of a POSIX script, each with where it stands. Undefined: it uses what this does not read. */
export const shellWords = (script: string): readonly ShellWord[] | undefined =>
  simpleCommands(script)?.flatMap(({ words }) => words)

const LEADING = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', 'time'])
const isLeading = (word: string | null) =>
  word !== null && (LEADING.has(word) || /^[A-Za-z_]\w*\+?=/u.test(word))

function writtenIn({ words }: Simple): readonly (string | null)[] {
  const written = words.flatMap(word =>
    word.kind === 'redirect' ? [] : [word.kind === 'literal' ? word.text : null],
  )
  const start = written.findIndex(word => !isLeading(word))
  return start < 0 ? [] : written.slice(start)
}

export type WrittenCommand = Readonly<{ before: string; words: readonly (string | null)[] }>

/** The simple commands of a POSIX script, each with the operators it stands after. Undefined: it uses what this does not read. */
export const writtenCommands = (script: string): readonly WrittenCommand[] | undefined =>
  simpleCommands(script)?.map(command => ({ before: command.before, words: writtenIn(command) }))

type Standing = Readonly<{ cwd: string | undefined; isSure: boolean }>
const UNTOLD: Standing = Object.freeze({ cwd: undefined, isSure: true })
const MOVES = new Set(['cd', 'pushd', 'popd'])

const DEVICES = new Set([
  '/dev/null',
  '/dev/zero',
  '/dev/stdin',
  '/dev/stdout',
  '/dev/stderr',
  '/dev/tty',
])
const device = (path: string) => DEVICES.has(path) || path.startsWith('/dev/fd/')

function resolved(
  text: string,
  cwd: string | undefined,
  home: string | undefined,
): string | undefined {
  if (text === '~' || text.startsWith('~/'))
    return home === undefined ? undefined : posix.resolve(home, `.${text.slice(1)}`)
  if (text.startsWith('~')) return undefined
  if (cwd === undefined) return text.startsWith('/') ? posix.resolve(text) : undefined
  return posix.resolve(cwd, text)
}

function after(
  { cwd, isSure }: Standing,
  command: Simple,
  next: string,
  home: string | undefined,
): Standing {
  const [name, to = '~', ...more] = writtenIn(command)
  const goesOn = next.startsWith('&&')
  if (!MOVES.has(name ?? '')) return isSure || goesOn ? { cwd, isSure } : UNTOLD
  const isPlain = name === 'cd' && more.length === 0 && to !== null && !to.startsWith('-')
  const there = isPlain ? resolved(to, cwd, home) : undefined
  // In a pipe or in the background it moves only itself; what follows `||` runs when it failed.
  if (there === undefined || (!goesOn && /^[&|]/u.test(next))) return UNTOLD
  const first = command.words.find(word => word.kind === 'literal')
  const isAlone = !/&&|\|/u.test(command.before) && first?.text === 'cd'
  return isAlone || goesOn ? { cwd: there, isSure: isAlone } : UNTOLD
}

export type PlacedCommand = Readonly<{
  words: readonly (string | null)[]
  /** Where a path in it starts from. Undefined: that cannot be told from the text. */
  cwd: string | undefined
}>
/** The simple commands of a POSIX script, each with the directory it runs in. Undefined: it uses what this does not read. */
export function placedCommands(
  script: string,
  from: string,
  home: string | undefined,
): readonly PlacedCommand[] | undefined {
  const commands = simpleCommands(script)
  let standing: Standing = { cwd: from, isSure: true }
  return commands?.map((command, index) => {
    const { cwd } = standing
    standing = after(standing, command, commands[index + 1]?.before ?? '', home)
    return { words: writtenIn(command), cwd }
  })
}
/** A path as a command in this directory means it. */
export const pathIn = resolved

function namesPath(text: string, path: string, cwd: string | undefined): boolean {
  if (text.startsWith('/') || text.startsWith('~')) return true
  if (cwd === undefined) return false
  return text.split('/').includes('..') && segmentsBelow(cwd, path, styleOf(path)) === undefined
}

/** The first of its directory and the paths its script names in plain words that the scope of the call does not let a start use; undefined: it may start. A script sent to a terminal starts nothing in `cwd`: that is where the terminal stands. */
export function precheck(
  input: Readonly<{
    scope: FilesScope
    cwd: string
    standsThere?: boolean
    home: string | undefined
    script: string
    posix: boolean
  }>,
): ScopeRefusal | undefined {
  const { scope, cwd, standsThere = false } = input
  const start = standsThere
    ? undefined
    : scopeRefusal(scope, { path: cwd, effect: 'write', whole: false })
  if (start !== undefined) return start
  const commands = (input.posix ? simpleCommands(input.script) : undefined) ?? []
  let standing: Standing = { cwd, isSure: true }
  for (const [index, command] of commands.entries()) {
    const at = { scope, cwd: standing.cwd, home: input.home }
    const refusal = refusedIn(command, at)
    if (refusal !== undefined) return refusal
    standing = after(standing, command, commands[index + 1]?.before ?? '', input.home)
  }
  return undefined
}

type At = Readonly<{ scope: FilesScope; cwd: string | undefined; home: string | undefined }>

function refusedIn(command: Simple, at: At): ScopeRefusal | undefined {
  for (const target of writeTargets(writtenIn(command))) {
    const refusal = unwritable(target, at)
    if (refusal !== undefined) return refusal
  }
  for (const word of command.words) {
    const refusal = judged(word, at)
    if (refusal !== undefined) return refusal
  }
  return undefined
}

function unwritable({ text, whole }: WriteTarget, at: At): ScopeRefusal | undefined {
  const path = resolved(text, at.cwd, at.home)
  if (path === undefined || device(path)) return undefined
  return scopeRefusal(at.scope, { path, effect: 'write', whole })
}

function judged(word: ShellWord, at: At): ScopeRefusal | undefined {
  if (word.kind === 'opaque' || (word.kind === 'literal' && word.position === 'command'))
    return undefined
  const path = resolved(word.text, at.cwd, at.home)
  if (path === undefined || device(path)) return undefined
  if (word.kind === 'literal' && !namesPath(word.text, path, at.cwd)) return undefined
  const effect = word.kind === 'redirect' ? word.effect : 'read'
  return scopeRefusal(at.scope, { path, effect, whole: false })
}

const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'mksh', 'yash'])

export function isPosixShell(executable: string): boolean {
  const name = (executable.split(/[\\/]/u).at(-1) ?? '').toLowerCase().replace(/\.exe$/u, '')
  return POSIX_SHELLS.has(name)
}
