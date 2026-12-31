import type { Written } from './shell-writes.ts'
import { writtenCommands, type WrittenCommand } from './shell-precheck.ts'

export type TestRunner = 'vitest' | 'jest' | 'pytest' | 'cargo' | 'node'

type Words = readonly Written[]
/** Of a program that only starts another: the options it may have before that one, and those that take the next word. */
type Starter = Readonly<{ first?: readonly string[]; flags?: RegExp; valued?: readonly string[] }>
const PLAIN_FLAGS = /^(?:-y|--yes|-s|--silent|--no-install|--)$/u
const STARTERS: ReadonlyMap<string, Starter> = new Map([
  ['npx', {}],
  ['bunx', {}],
  ['pnpm', { first: ['exec'], valued: ['-C', '--dir', '-F', '--filter'] }],
  ['yarn', { first: ['exec', 'run'] }],
  ['uv', { first: ['run'] }],
  ['poetry', { first: ['run'] }],
  ['timeout', { flags: /^\d+[smh]?$/u }],
])

export const nameOf = (word: Written | undefined): string => word?.split('/').at(-1) ?? ''

/** What a starter starts; the words as they are where it is none. */
export function startedBy(words: Words): Words {
  const starter = STARTERS.get(nameOf(words[0]))
  if (starter === undefined) return words
  const { first = [], flags = PLAIN_FLAGS, valued = [] } = starter
  let at = 1
  let isFirst = true
  for (; at < words.length; at += 1) {
    const word = words[at] ?? ''
    if (valued.includes(word)) at += 1
    else if (isFirst && first.includes(word)) isFirst = false
    else if (!flags.test(word)) break
  }
  return startedBy(words.slice(at))
}

function runnerOf(words: Words): TestRunner | null {
  const [program, ...rest] = startedBy(words)
  switch (nameOf(program)) {
    case 'vitest':
      return 'vitest'
    case 'jest':
      return 'jest'
    case 'pytest':
      return 'pytest'
    case 'python':
    case 'python3':
      return rest[0] === '-m' && rest[1] === 'pytest' ? 'pytest' : null
    case 'cargo':
      return rest.find(word => !word?.startsWith('+')) === 'test' ? 'cargo' : null
    case 'node': {
      const at = rest.indexOf('--test')
      return at >= 0 && rest.slice(0, at).every(word => word?.startsWith('-')) ? 'node' : null
    }
    default:
      return null
  }
}

const SILENT = new Set(['cd', 'export', 'set', 'mkdir', 'rm', 'true', ':', 'sleep'])

/** Options of `grep` with which its one operand may be a file, or it needs none. */
const ITS_OWN_INPUT = /^-\w*[efrR]|^--(?:regexp|file|recursive|dereference)/u

/** It only lets through what the command before it in the pipe wrote. */
function isFilter({ before, words }: WrittenCommand): boolean {
  if (before !== '|') return false
  const [program, ...rest] = words
  const operands = rest.filter(word => !word?.startsWith('-'))
  switch (nameOf(program)) {
    case 'cat':
    case 'head':
    case 'tail':
      return operands.every(word => /^\d+$/u.test(word ?? ''))
    case 'grep':
      return operands.length === 1 && !rest.some(word => ITS_OWN_INPUT.test(word ?? ''))
    case 'tee':
      return true
    default:
      return false
  }
}

/** The test programs a script runs. None unless they are all it runs that writes anything: what another program prints may be of an old run. */
export function testsRunBy(script: string): ReadonlySet<TestRunner> {
  const runners = new Set<TestRunner>()
  for (const command of writtenCommands(script) ?? []) {
    const { words } = command
    const runner = runnerOf(words)
    if (runner !== null) runners.add(runner)
    else if (words.length > 0 && !SILENT.has(nameOf(words[0])) && !isFilter(command))
      return new Set()
  }
  return runners
}
