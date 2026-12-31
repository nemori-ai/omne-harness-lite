import { nestedIn } from './shell-nested.ts'
import { MOVES, pathIn, placedCommands, type PlacedCommand } from './shell-precheck.ts'
import type { Written } from './shell-writes.ts'
import { nameOf, startedBy } from './tests-run.ts'

type Words = readonly Written[]

/** A script a command line runs, as it names it. `path` and `cwd` null: which one that is cannot be told from the text. */
export type ScriptRun =
  | Readonly<{ kind: 'file'; named: string; path: string | null }>
  /** An entry under `scripts` of a package. `isSure` false: the word may also be a command of the package manager. */
  | Readonly<{ kind: 'package'; name: string; cwd: string | null; isSure: boolean }>
  | Readonly<{ kind: 'make'; targets: readonly string[]; file: string | null; cwd: string | null }>

export type RemoteUsed = Readonly<{ name: string | null; cwd: string | null }>

const SHELLS = /^(?:ba|z|da|k)?sh$/u
const INTERPRETERS: ReadonlyMap<string, Readonly<{ valued: RegExp; inline: RegExp }>> = new Map(
  (
    [
      [['python', 'python3'], /^-[WXQ]$/u, /^-[a-zA-Z]*[cm]$/u],
      [
        ['node', 'bun', 'deno', 'tsx', 'ts-node'],
        /^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--env-file|--tsconfig|-P|--project)$/u,
        /^(?:-[ep]+|--eval|--print)$/u,
      ],
      [['ruby', 'perl'], /^-[rI]$/u, /^-[a-zA-Z]*[eE]$/u],
      [['php'], /^-[dc]$/u, /^-r$/u],
      [['osascript'], /^-l$/u, /^-e$/u],
    ] as const
  ).flatMap(([names, valued, inline]) => names.map(name => [name, { valued, inline }] as const)),
)
const INSTALLED = /^\/(?:usr|bin|sbin|opt|System|Library)\/|(?:^|\/)node_modules\//u
const OWN_WORDS = new Set(
  'add audit cache ci config create dedupe deploy dlx doctor env exec fetch help i import info init install licenses link list login logout ls outdated pack patch prune publish rebuild remove root search store unlink up update upgrade version view why x whoami'.split(
    ' ',
  ),
)
const PREFIXES = new Set(['sudo', 'exec', 'command', 'nohup', 'env', 'nice', 'builtin'])
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn'])
const PACKAGE_DIR = /^(?:-C|--dir|--prefix|--cwd)$/u
const PACKAGE_VALUED = /^(?:-C|--dir|--prefix|--cwd|-F|--filter|-w|--workspace)$/u

function operand(words: Words, valued: RegExp): Readonly<{ first: Written; rest: Words }> | null {
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? null
    if (word === null || !word.startsWith('-')) return { first: word, rest: words.slice(at + 1) }
    if (valued.test(word)) at += 1
  }
  return null
}

function bare(words: Words): Words {
  const isPackages = PACKAGE_MANAGERS.has(nameOf(words[0]))
  const [, ...given] = words
  if (isPackages && operand(given, PACKAGE_VALUED)?.first !== 'exec') return words
  const started = startedBy(words)
  if (!PREFIXES.has(nameOf(started[0]))) return started
  const rest = started.slice(1)
  const at = rest.findIndex(word => word === null || !/^-|^\w+=/u.test(word))
  return at < 0 ? [] : bare(rest.slice(at))
}

type At = Readonly<{ cwd: string | undefined; home: string | undefined }>
const NOTHING = /^$/u

const fileRun = (word: Written, { cwd, home }: At): ScriptRun =>
  word === null
    ? { kind: 'file', named: '(a name worked out as it runs)', path: null }
    : { kind: 'file', named: word, path: pathIn(word, cwd, home) ?? null }

function movedBy(words: Words, option: RegExp, { cwd, home }: At): string | null {
  const at = words.findIndex(word => word !== null && option.test(word))
  if (at < 0) return cwd ?? null
  const to = words[at + 1]
  return typeof to === 'string' ? (pathIn(to, cwd, home) ?? null) : null
}

function packageRun(rest: Words, at: At): readonly ScriptRun[] {
  const said = operand(rest, PACKAGE_VALUED)
  if (said === null) return []
  const isRun = said.first === 'run' || said.first === 'run-script'
  const entry = isRun ? operand(said.rest, PACKAGE_VALUED) : said
  if (entry === null) return []
  const { first: name } = entry
  if (name === null) return isRun ? [fileRun(null, at)] : []
  if (!isRun && OWN_WORDS.has(name)) return []
  const isSure = isRun || ['test', 't', 'start', 'stop', 'restart'].includes(name)
  // In a package picked by a filter it is another package.json than the one here.
  const isPicked = rest.some(word =>
    /^(?:-F|--filter|-w|--workspace|-r|--recursive)/u.test(word ?? ''),
  )
  const cwd = isPicked ? null : movedBy(rest, PACKAGE_DIR, at)
  return [{ kind: 'package', name: name === 't' ? 'test' : name, cwd, isSure }]
}

function makeRun(rest: Words, at: At): ScriptRun {
  const valued = /^-[CfIojl]$|^--(?:directory|file|makefile|jobs)$/u
  const cwd = movedBy(rest, /^(?:-C|--directory|-d|--working-directory)$/u, at)
  const named = rest.findIndex(word => /^(?:-f|--file|--makefile|--justfile)$/u.test(word ?? ''))
  const file = named < 0 ? null : (rest[named + 1] ?? null)
  const targets = rest.filter(
    (word, index): word is string =>
      word !== null && !/^-|=/u.test(word) && !valued.test(rest[index - 1] ?? ''),
  )
  return { kind: 'make', targets, file, cwd }
}

function shellRun(rest: Words, at: At): readonly ScriptRun[] {
  if (rest.some(word => /^-[a-zA-Z]*c$/u.test(word ?? ''))) return []
  const file = operand(rest, /^[-+][oO]$/u)
  return file === null ? [] : [fileRun(file.first, at)]
}

function interpreterRun(
  name: string,
  { valued, inline }: Readonly<{ valued: RegExp; inline: RegExp }>,
  rest: Words,
  at: At,
): readonly ScriptRun[] {
  const until = rest.findIndex(word => word !== null && !word.startsWith('-'))
  const options = rest.slice(0, until < 0 ? undefined : until)
  const file = operand(rest, valued)
  if (options.some(word => inline.test(word ?? '')) || file === null || file.first === '-')
    return []
  if (file.first !== 'run') return [fileRun(file.first, at)]
  const entry = operand(file.rest, NOTHING)
  if (entry === null) return []
  return name === 'bun' && entry.first !== null && !/[./]/u.test(entry.first)
    ? [{ kind: 'package', name: entry.first, cwd: at.cwd ?? null, isSure: true }]
    : [fileRun(entry.first, at)]
}

const MAKERS = new Set(['make', 'gmake', 'just'])

function runIn({ words, cwd }: PlacedCommand, home: string | undefined): readonly ScriptRun[] {
  const [program, ...rest] = bare(words)
  const at = { cwd, home }
  if (program === undefined) return []
  if (program === null) return [fileRun(null, at)]
  const name = nameOf(program)
  if (program === '.' || name === 'source') return rest.slice(0, 1).map(word => fileRun(word, at))
  if (SHELLS.test(name)) return shellRun(rest, at)
  if (PACKAGE_MANAGERS.has(name)) return packageRun(rest, at)
  if (MAKERS.has(name)) return [makeRun(rest, at)]
  const interpreter = INTERPRETERS.get(name)
  if (interpreter !== undefined) return interpreterRun(name, interpreter, rest, at)
  return program.includes('/') && !INSTALLED.test(program) ? [fileRun(program, at)] : []
}

type Read = Readonly<{ commands: readonly PlacedCommand[]; isWhole: boolean }>
const DEEPEST = 8
const UNREAD: Read = { commands: [], isWhole: false }

/** Every command of a line, those inside of others too: what is read of it, and whether that is all. */
function commandsOf(
  script: string,
  from: string | undefined,
  home: string | undefined,
  deep = 0,
): Read {
  const nested = deep > DEEPEST ? undefined : nestedIn(script)
  const own = nested === undefined ? undefined : placedCommands(nested.plain, from, home)
  if (nested === undefined || own === undefined) return UNREAD
  // Where a line moves, one inside of another may stand before or after that.
  const there = own.some(({ words: [name] }) => MOVES.has(name ?? '')) ? undefined : from
  const inner = nested.inner.map(each => commandsOf(each, there, home, deep + 1))
  return {
    commands: [...own, ...inner.flatMap(({ commands }) => commands)],
    isWhole: inner.every(({ isWhole }) => isWhole),
  }
}

const LOOKS_LIKE_ONE =
  /(?:^|[\s;&|(`/])(?:(?:ba|z|da|k)?sh|source|python3?|node|bun|deno|tsx|ruby|perl|php|osascript)\s+(?!-\w*[cep]\b|-\s|<)\S|(?:^|[\s;&|(`])(?:npm|pnpm|yarn|make|gmake|just|\.)\s+\S|(?:^|[;&|(`)])\s*\.{0,2}~?\/\S/u
const UNTOLD: ScriptRun = {
  kind: 'file',
  named: '(what this line runs could not be told)',
  path: null,
}

/** The scripts a POSIX command line runs, as far as a program can tell from its words; where it cannot, that it may run one. */
export function scriptsRunBy(script: string, from: string, home?: string): readonly ScriptRun[] {
  const { commands, isWhole } = commandsOf(script, from, home)
  const runs = commands.flatMap(command => runIn(command, home))
  return isWhole || !LOOKS_LIKE_ONE.test(script) ? runs : [...runs, UNTOLD]
}

const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/u
const PUSH_VALUED = /^(?:-o|--push-option|--receive-pack|--exec|--repo|--upload-pack|--depth|-j)$/u
const GOES_OUT = new Set(['push', 'fetch', 'pull', 'ls-remote'])
const IS_ADDRESS = /[:/]/u

const UNREAD_GIT =
  /\bgit\b[^;&|\n]*?\b(?:push|fetch|pull|ls-remote)\b((?:\s+-\S+)*)(?:\s+([\w.-]+))?/gu

export function remotesUsedBy(script: string, from: string, home?: string): readonly RemoteUsed[] {
  const { commands, isWhole } = commandsOf(script, from, home)
  const used = commands.flatMap(({ words, cwd }): readonly RemoteUsed[] => {
    const [program, ...rest] = bare(words)
    if (nameOf(program) !== 'git') return []
    const verb = operand(rest, GIT_VALUED)
    if (verb === null || !GOES_OUT.has(verb.first ?? '')) return []
    const name = operand(verb.rest, PUSH_VALUED)?.first ?? null
    if (name !== null && IS_ADDRESS.test(name)) return []
    return [{ name, cwd: movedBy(rest, /^-C$/u, { cwd, home }) }]
  })
  if (isWhole || used.length > 0) return used
  return [...script.matchAll(UNREAD_GIT)].map(([, , name]) => ({ name: name ?? null, cwd: null }))
}
