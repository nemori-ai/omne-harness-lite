import {
  CODE_CONVENTION,
  conventionName,
  conventionStanding,
  declarationOver,
  offerOf,
  pathBelow,
  readDeclarations,
  relativePath,
  type ConventionName,
  type DeclaredConvention,
  type Interpretation,
  type Present,
  type RelativePath,
  type Said,
} from '@omne-harness/workspace-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

const SHARED = '.omne/workspace.json'
const LOCAL = '.omne.local/workspace.json'
const said = (conventions: unknown) => JSON.stringify({ conventions })
const at = (path: string) => relativePath(path)!
const named = (name: string) => conventionName(name)!
const declared = (
  all: Readonly<Record<string, string>>,
  locally: readonly string[] = [],
): readonly DeclaredConvention[] =>
  Object.entries(all).map(([path, convention]) => ({
    path: at(path),
    convention: named(convention),
    writtenIn: locally.includes(path) ? 'local' : 'shared',
  }))

it.each(['code', 'obsidian-vault', 'a', 'x1-'])('%j names a convention', name => {
  expect(conventionName(name)).toBe(name)
})
it.each(['', 'Code', '1a', '-a', 'a_b', 'a b', 'a\n', null, 3, true, ['code']])(
  '%j names none',
  name => {
    expect(conventionName(name)).toBeNull()
  },
)

describe('what two files declare', () => {
  it('tells of them by their paths, whatever their order in the files', () => {
    const shared = said({ docs: 'code', b: 'code', '.': 'code' })
    const read = readDeclarations({ shared, local: said({ a: 'code' }) })
    expect(read.kind === 'read' && read.declared.map(({ path }) => path)).toEqual([
      '.',
      'a',
      'b',
      'docs',
    ])
  })

  it.each([
    ['a word', '"code"'],
    ['a number', '3'],
    ['a list', '["code"]'],
  ])('has none that can be read where conventions is %s', (_name, conventions) => {
    expect(readDeclarations({ shared: `{"conventions":${conventions}}`, local: null })).toEqual({
      kind: 'unreadable',
      file: SHARED,
      reason: 'conventions is not an object',
    })
  })

  it.each([
    ['the third line', '{\n"a": 1,\n"b" 2\n}', 'ColonExpected in line 3'],
    ['the start of a line, behind a mark', '\uFEFF{"a": 1,\n2}', 'PropertyNameExpected in line 2'],
    ['nowhere: there is nothing', '', 'ValueExpected in line 1'],
    ['no object', '[]', 'it is not an object'],
    [
      'more than a hundred levels',
      `{"x":${'['.repeat(100)}${']'.repeat(100)}}`,
      'it goes more than 100 levels deep',
    ],
  ])('says where it cannot be read: %s', (_name, shared, reason) => {
    expect(readDeclarations({ shared, local: null })).toMatchObject({ reason })
  })

  it('reads a hundred levels, and any number beside each other', () => {
    const deep = `{"x":${'['.repeat(99)}${']'.repeat(99)}}`
    const wide = `{"x":[${'[],{},'.repeat(200)}0]}`
    for (const shared of [deep, wide])
      expect(readDeclarations({ shared, local: null }).kind).toBe('read')
  })

  it('takes what is written locally before what is shared, path by path, and null takes it back', () => {
    const shared = said({ '.': 'code', docs: 'obsidian-vault', 'docs/files': 'file-drive' })
    expect(readDeclarations({ shared, local: null })).toEqual({
      kind: 'read',
      declared: declared({ '.': 'code', docs: 'obsidian-vault', 'docs/files': 'file-drive' }),
    })
    const local = said({ docs: null, notes: 'obsidian-vault', '.': 'file-drive' })
    expect(readDeclarations({ shared, local })).toEqual({
      kind: 'read',
      declared: declared(
        { '.': 'file-drive', 'docs/files': 'file-drive', notes: 'obsidian-vault' },
        ['.', 'notes'],
      ),
    })
  })

  it.each([
    ['no file', null],
    ['a file that says other things', JSON.stringify({ copies: { check: 'pnpm test' } })],
    ['a file whose copies cannot be read', JSON.stringify({ copies: 'x' })],
  ])('has none with %s', (_name, shared) => {
    expect(readDeclarations({ shared, local: null })).toEqual({ kind: 'read', declared: [] })
  })

  it('reads a file with comments, trailing commas and a byte order mark', () => {
    const shared = '\uFEFF{\n  // the notes\n  "conventions": { "docs": "obsidian-vault", },\n}\n'
    expect(readDeclarations({ shared, local: null })).toEqual({
      kind: 'read',
      declared: declared({ docs: 'obsidian-vault' }),
    })
  })

  it.each([
    ['no JSON', '{', /line 1/u],
    ['an empty text', '', /./u],
    ['a list', '[]', /not an object/u],
    ['conventions that are a list', said([]), /not an object/u],
    ['a path upward', said({ docs: 'code', '../x': 'code' }), /"\.\.\/x"/u],
    ['a path from the root', said({ '/etc': 'code' }), /"\/etc"/u],
    ['an empty segment', said({ 'docs/': 'code' }), /"docs\/"/u],
    ['a name that is none', said({ docs: 'Obsidian' }), /"Obsidian" of docs/u],
    ['a value that is no name', said({ docs: 3 }), /3 of docs/u],
  ])('does not read %s, whichever file it is in, and falls back to neither', (_name, bad, why) => {
    const good = said({ docs: 'obsidian-vault' })
    expect(readDeclarations({ shared: bad, local: good })).toEqual({
      kind: 'unreadable',
      file: SHARED,
      reason: expect.stringMatching(why),
    })
    expect(readDeclarations({ shared: good, local: bad })).toMatchObject({
      kind: 'unreadable',
      file: LOCAL,
    })
  })
})

const segment = fc.constantFrom('a', 'ab', 'b', 'docs', 'docs-old')
const path = fc
  .array(segment, { maxLength: 4 })
  .map(parts => parts.reduce(pathBelow, at('.')) as RelativePath)
const name = fc.constantFrom('code', 'obsidian-vault', 'file-drive').map(named)
const declarations = fc.uniqueArray(fc.record({ path, convention: name }), {
  selector: each => each.path,
  maxLength: 8,
})

describe('the convention of a path', () => {
  const isOver = (directory: string, below: string): boolean =>
    directory === '.' || below === directory || below.startsWith(`${directory}/`)

  it('is that of the nearest directory over it, by the segments of its name', () => {
    fc.assert(
      fc.property(declarations, path, (all, asked) => {
        const found = declarationOver(all, asked)
        const over = all.filter(each => isOver(each.path, asked))
        expect(over.length === 0).toBe(found === null)
        for (const each of over) expect(isOver(each.path, found!.path)).toBe(true)
      }),
    )
  })

  it('is the same in whatever order the declarations come', () => {
    const shuffled = declarations.chain(all =>
      fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length })),
    )
    fc.assert(
      fc.property(shuffled, path, ([all, other], asked) => {
        expect(declarationOver(other, asked)).toEqual(declarationOver(all, asked))
      }),
    )
  })

  it('goes by the declaration nearest, not by the first that holds the path', () => {
    const first = (all: readonly DeclaredConvention[], asked: string) =>
      all.find(each => isOver(each.path, asked)) ?? null
    const all = declared({ '.': 'file-drive', docs: 'obsidian-vault' })
    expect(first(all, 'docs/a.md')?.path).toBe('.')
    expect(first(all.toReversed(), 'docs/a.md')?.path).toBe('docs')
    expect(declarationOver(all, at('docs/a.md'))?.path).toBe('docs')
    expect(declarationOver(all.toReversed(), at('docs/a.md'))?.path).toBe('docs')
    expect(declarationOver(all, at('docs-old/a.md'))?.path).toBe('.')
  })
})

const VAULT: Interpretation = { title: 'Obsidian 库', says: '这里是笔记' }
const docs = (isThere: boolean): Said => ({
  kind: 'declared',
  convention: named('obsidian-vault'),
  isThere,
})
const NOTHING: Said = { kind: 'nothing' }
const BAD: Said = { kind: 'unreadable', file: at(SHARED), reason: 'line 1' }
const PRESENT = {
  one: { kind: 'one', interpretation: VAULT },
  none: { kind: 'none' },
  conflict: { kind: 'conflict', by: ['a', 'b'] },
  unreadable: { kind: 'unreadable', reason: 'undeclared' },
} as const satisfies Record<string, Present>
const convention = 'obsidian-vault'
const CODE = { kind: 'code' }
const UNDECLARED = { kind: 'undeclared', file: SHARED, reason: 'line 1' }
const CONFLICT = { kind: 'conflict', convention, by: ['a', 'b'] }
const UNINTERPRETED = { kind: 'uninterpreted', convention, reason: 'undeclared' }

describe('how a directory stands, for every cell of what is said and what is there', () => {
  it.each([
    [NOTHING, 'one', CODE],
    [NOTHING, 'none', CODE],
    [NOTHING, 'conflict', CODE],
    [NOTHING, 'unreadable', CODE],
    [docs(true), 'one', { kind: 'in-effect', convention, isThere: true, interpretation: VAULT }],
    [docs(true), 'none', { kind: 'not-installed', convention, isThere: true }],
    [docs(true), 'conflict', CONFLICT],
    [docs(true), 'unreadable', UNINTERPRETED],
    [docs(false), 'one', { kind: 'in-effect', convention, isThere: false, interpretation: VAULT }],
    [docs(false), 'none', { kind: 'not-installed', convention, isThere: false }],
    [docs(false), 'conflict', CONFLICT],
    [docs(false), 'unreadable', UNINTERPRETED],
    [BAD, 'one', UNDECLARED],
    [BAD, 'none', UNDECLARED],
    [BAD, 'conflict', UNDECLARED],
    [BAD, 'unreadable', UNDECLARED],
  ] as const)('%j with %s', (what, present, stands) => {
    const asked: ConventionName[] = []
    const answer = conventionStanding(what, each => {
      asked.push(each)
      return PRESENT[present]
    })
    expect(answer).toEqual(stands)
    expect(asked).toEqual(what.kind === 'declared' ? [convention] : [])
  })

  it('has code for a path of which nothing is said', () => {
    expect(CODE_CONVENTION).toBe('code')
    expect(offerOf(VAULT)).toBe('按 Obsidian 库 看')
    expect(offerOf({ ...VAULT, offer: '按知识库看' })).toBe('按知识库看')
  })
})
