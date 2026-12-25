import { expect, it } from 'vitest'
import { compileGlob } from '../../src/file-search/glob.ts'
import { compilePattern } from '../../src/file-search/pattern.ts'

type Case = readonly [glob: string, matched: readonly string[], not: readonly string[]]

const split = (glob: string, [, matched, not]: Case, matches: (subject: string) => boolean) => [
  glob,
  matched.filter(matches),
  not.filter(matches),
]

const IN_CLASSES: readonly Case[] = [
  ['[[:alpha:]]', ['a', 'Z'], ['1', '-', ':', 'alpha']],
  ['[[:digit:][:blank:]]', ['7', ' ', '\t'], ['a', ':']],
  ['[[:alnum:]_]', ['a', 'Z', '0', '_'], ['-', '[']],
  ['[[:lower:]]', ['a'], ['1']],
  ['[[:upper:]]', ['A'], ['1']],
  ['[[:space:]]', [' ', '\n'], ['s']],
  ['[[:cntrl:]]', ['\x01'], ['c']],
  ['[[:xdigit:]]', ['f', 'A', '9'], ['g', 'x']],
  ['[[:punct:]]', ['!', '-', '.', ':', '@', '[', '`', '~'], ['/', 'a', '0', ' ']],
  ['[[:graph:]]', ['!', '.', '0', '~'], ['/', ' ', '\x7f']],
  ['[[:print:]]', [' ', '.', '0', '~'], ['/', '\t']],
  ['[+-9]', ['+', '.', '0', '9'], ['/', ':', '*']],
  ['[!+-9]', ['a', ':'], ['+', '/', '5']],
  ['[^b]', ['a', '^'], ['b', '/']],
  ['[.-0]', ['.', '0'], ['/', '1', '-']],
  ['[/-0]', ['0'], ['/', '.', '-']],
  ['[.-/]', ['.'], ['/', '0', '-']],
  ['[0-9]', ['0', '5', '9'], ['/', '-', 'a']],
  ['[c-a]', [], ['a', 'b', 'c', '-']],
  ['[/]', [], ['/', 'a']],
  ['[]-]', [']', '-'], ['a']],
  ['[!]a]', ['b', '!'], [']', 'a']],
  ['[a-]', ['a', '-'], ['b']],
  ['[\\]\\-x]', [']', '-', 'x'], ['\\']],
  ['[a\\-c]', ['a', '-', 'c'], ['b', '\\']],
]

it('a class takes one character it names, and never the slash', () => {
  for (const each of IN_CLASSES) {
    const [glob] = each
    const matches = compileGlob(glob, { braces: false, ignoreCase: false })!
    expect(split(glob, each, matches)).toEqual([glob, each[1], []])
  }
})

const OVER_PATHS: readonly Case[] = [
  ['**', ['a', 'a/b/c'], []],
  ['**/x', ['x', 'a/x', 'a/b/x'], ['ax', 'a/bx', 'x/a']],
  ['a/**', ['a/b', 'a/b/c'], ['a', 'b/a/c']],
  ['a/**/z', ['a/z', 'a/b/z', 'a/b/c/z'], ['az', 'a/bz']],
  ['a**', ['a', 'abc'], ['a/b', 'ab/c']],
  ['a/**b', ['a/b', 'a/cb'], ['a/c/b']],
  ['*/b', ['a/b'], ['b', 'a/c/b']],
  ['*b', ['b', 'ab'], ['a/b', 'ba']],
  ['*a?', ['ab', 'xab'], ['a', 'x/ab', 'a/']],
  ['a?c', ['abc', 'a中c'], ['ac', 'a/c', 'abbc']],
  ['{a,b/**}/x', ['a/x', 'b/c/x', 'b/c/d/x'], ['b', 'c/x']],
  ['{src/**,test/**}', ['src/a', 'src/a/b', 'test/a/b/c'], ['src', 'lib/a']],
  ['{**/a,b}.ts', ['a.ts', 'x/a.ts', 'b.ts'], ['x/b.ts', 'a,b.ts']],
  ['{a,{b,c}d}', ['a', 'bd', 'cd'], ['b', 'ad', 'c,d']],
  ['a,b}', ['a,b}'], ['a', 'b']],
  ['\\*\\{', ['*{'], ['a{', '\\*\\{']],
  ['a.c+', ['a.c+'], ['abc+', 'a.cc']],
]

it('a star stays within one name; two that fill a name go over any number of them', () => {
  for (const each of OVER_PATHS)
    for (const ignoreCase of [false, true]) {
      const [glob] = each
      const matches = compileGlob(glob, { braces: true, ignoreCase })!
      expect(split(glob, each, matches)).toEqual([glob, each[1], []])
    }
})

it('the case counts unless told otherwise, and braces are plain where they are not asked for', () => {
  const made = (glob: string, braces: boolean, ignoreCase: boolean) =>
    compileGlob(glob, { braces, ignoreCase })!
  expect(made('*.TS', true, false)('a.ts')).toBe(false)
  expect(made('*.TS', true, true)('a.ts')).toBe(true)
  expect(made('{a,b}', false, false)('{a,b}')).toBe(true)
  expect(made('{a,b}*', false, false)('a')).toBe(false)
  expect(made('a,**', false, false)('a,b/c')).toBe(false)
})

it('is not a glob when a class, a brace or an escape is left open', () => {
  for (const glob of [
    '[a',
    '[',
    '[]',
    '[!]',
    '[[:]',
    '[[:nope:]]',
    '[[:alpha:',
    '[a-\\',
    'x\\',
    '{a',
    '{a,{b}',
  ])
    expect([glob, compileGlob(glob, { braces: true, ignoreCase: false })]).toEqual([
      glob,
      undefined,
    ])
})

const NAMES: readonly Case[] = [
  ['a*b', ['ab', 'aXb', 'abab'], ['a', 'b', 'ba', 'abc']],
  ['a*a', ['aa', 'aba'], ['a']],
  ['*a*b*', ['ab', 'xaybz'], ['ba', 'a']],
  ['a*bc*c', ['abcc', 'aXbcYc'], ['abc', 'abXc']],
  ['ab*ab*b', ['ababb', 'abXabYb'], ['abab', 'abb']],
]

it('a name with stars in it is told part by part, none of them used twice', () => {
  for (const each of NAMES) {
    const [glob] = each
    const pattern = compilePattern({ by: 'part', part: glob }, false, { length: 512, size: 1024 })
    if (typeof pattern === 'string' || pattern.kind !== 'name') throw new Error('not about names')
    expect(split(glob, each, name => pattern.matches(name, name))).toEqual([glob, each[1], []])
  }
})
