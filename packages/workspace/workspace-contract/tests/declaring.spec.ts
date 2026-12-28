import {
  conventionName,
  conventionsIn,
  declaringStep,
  editedSettings,
  isNotSettings,
  readDeclarations,
  relativePath,
  type DeclareAsked,
  type DeclaringStep,
} from '@omne-harness/workspace-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

const DOCS = relativePath('docs')!
const VAULT = conventionName('obsidian-vault')!
const FILE = { file: 'shared', path: DOCS } as const
const declare = (text: string | null) =>
  editedSettings(text, { ...FILE, kind: 'write', said: VAULT })
const takeOut = (text: string | null) =>
  editedSettings(text, { file: 'shared', kind: 'take-out', paths: [DOCS] })
const declaredIn = (shared: string): Readonly<Record<string, string>> => {
  const read = readDeclarations({ shared, local: null })
  if (read.kind !== 'read') throw new Error(read.reason)
  return Object.fromEntries(read.declared.map(({ path, convention }) => [path, convention]))
}

describe('the text once a directory is declared', () => {
  it.each([
    ['no file', null, '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n'],
    [
      'one line without an end',
      '{}',
      '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}',
    ],
    ['an empty object', '{}\n', '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n'],
    [
      'another section, its order and its last line',
      '{\n    "copies": { "check": "pnpm test" }\n}',
      '{\n    "copies": { "check": "pnpm test" },\n    "conventions": {\n      "docs": "obsidian-vault"\n    }\n}',
    ],
    [
      'another directory',
      '{ "conventions": {\n\t".": "code"\n} }',
      '{ "conventions": {\n\t".": "code",\n\t"docs": "obsidian-vault"\n} }',
    ],
    [
      'a line',
      '{"conventions":{".":"code"},"x":1}',
      '{"conventions":{".":"code","docs": "obsidian-vault"},"x":1}',
    ],
    [
      'a section put in a line',
      '{ "x": 1 }',
      '{ "x": 1, "conventions": { "docs": "obsidian-vault" } }',
    ],
    [
      'another convention there, and a comment behind it',
      '{"conventions": {"docs": "file-drive" /* mine */}}',
      '{"conventions": {"docs": "obsidian-vault" /* mine */}}',
    ],
    [
      'a comment behind the last line, and carriage returns',
      '{\r\n  "conventions": {\r\n    ".": "code" // all of it\r\n  }\r\n}\r\n',
      '{\r\n  "conventions": {\r\n    ".": "code", // all of it\r\n    "docs": "obsidian-vault"\r\n  }\r\n}\r\n',
    ],
    [
      'a trailing comma',
      '{\n  "conventions": {\n    ".": "code",\n  },\n}\n',
      '{\n  "conventions": {\n    ".": "code",\n    "docs": "obsidian-vault",\n  },\n}\n',
    ],
    [
      'a comma, and a comment on the line after it',
      '{\n  "conventions": {\n    ".": "code",\n    // the rest\n  }\n}\n',
      '{\n  "conventions": {\n    ".": "code",\n    "docs": "obsidian-vault",\n    // the rest\n  }\n}\n',
    ],
    [
      'no comma, and a comment on the line after it',
      '{\n  "conventions": {\n    ".": "code"\n    // the rest\n  }\n}\n',
      '{\n  "conventions": {\n    ".": "code",\n    "docs": "obsidian-vault"\n    // the rest\n  }\n}\n',
    ],
    [
      'a comma on a line of its own, with a comment behind it',
      '{\n  "conventions": {\n    ".": "code"\n    , // ours\n  }\n}\n',
      '{\n  "conventions": {\n    ".": "code"\n    , // ours\n    "docs": "obsidian-vault",\n  }\n}\n',
    ],
    [
      'two spaces between those in a line',
      '{"conventions": {  ".": "code"}}',
      '{"conventions": {  ".": "code",  "docs": "obsidian-vault"}}',
    ],
    [
      'an object that opens a line further in',
      '{\n    "conventions": {}\n}\n',
      '{\n    "conventions": {\n      "docs": "obsidian-vault"\n    }\n}\n',
    ],
    [
      'a section that is null',
      '{\n  "conventions": null\n}\n',
      '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n',
    ],
  ])('from %s', (_name, before, after) => {
    expect(declare(before)).toBe(after)
  })

  it('takes a name that is a number, which reads before all others', () => {
    const edit = { file: 'shared', path: relativePath('3')!, kind: 'write', said: VAULT } as const
    expect(editedSettings('{"conventions":{"b":"code","7":"code"}}', edit)).toBe(
      '{"conventions":{"b":"code","7":"code","3": "obsidian-vault"}}',
    )
  })

  it('is the same text when it said so already', () => {
    const text = '{ "conventions" : {"docs":"obsidian-vault"} }'
    expect(declare(text)).toBe(text)
  })

  it.each([
    '{',
    '[]',
    '{"conventions":[]}',
    '{"conventions":{"../x":"code"}}',
    '{"conventions":{"a":1}}',
  ])('is not made from %s, which cannot be read', text => {
    expectNoSettings(text)
  })

  it('is not made from what is nested deeper than anything that reads it has room for', () => {
    expectNoSettings('['.repeat(100_000))
    expectNoSettings(`{"x":${'['.repeat(100_000)}${']'.repeat(100_000)}}`)
  })

  function expectNoSettings(text: string): void {
    let thrown: unknown
    try {
      declare(text)
    } catch (error) {
      thrown = error
    }
    expect(isNotSettings(thrown)).toBe(true)
  }
})

describe('the text once nothing is said of the directory any more', () => {
  it.each([
    [
      'the only one, on lines',
      '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n',
      '{\n  "conventions": {\n  }\n}\n',
    ],
    ['the only one, in a line', '{"conventions":{"docs":"code"}}', '{"conventions":{}}'],
    [
      'the last, and the comma before it',
      '{ "conventions": {\n\t".": "code", // all\n\t"docs": "obsidian-vault"\n} }',
      '{ "conventions": {\n\t".": "code" // all\n} }',
    ],
    [
      'the last with a comma behind it',
      '{"conventions": {\r\n  ".": "code",\r\n  "docs": "x",\r\n}}',
      '{"conventions": {\r\n  ".": "code",\r\n}}',
    ],
    [
      'the first in a line',
      '{ "conventions": { "docs": "x", ".": "code" } }',
      '{ "conventions": { ".": "code" } }',
    ],
    [
      'the last in a line',
      '{ "conventions": { ".": "code", "docs": null } }',
      '{ "conventions": { ".": "code" } }',
    ],
    [
      'one with a comment behind it, which stays',
      '{"conventions": {\n  "docs": "x", // ours\n  ".": "code"\n}}',
      '{"conventions": {\n  // ours\n  ".": "code"\n}}',
    ],
    [
      'one whose comma stands apart from it',
      '{"conventions": {\n  "docs": "x" ,\n  ".": "code"\n}}',
      '{"conventions": {\n  ".": "code"\n}}',
    ],
    [
      'one with a comment before its comma, which stays',
      '{"conventions": { "docs": "x" /* ours */, ".": "code" }}',
      '{"conventions": { /* ours */ ".": "code" }}',
    ],
    [
      'one before the bracket on its line',
      '{"conventions": {\n  ".": "code",\n  "docs": "x" }}',
      '{"conventions": {\n  ".": "code"\n  }}',
    ],
    [
      'one behind the bracket on its line',
      '{"conventions": { "docs": "x",\n  ".": "code"\n}}',
      '{"conventions": { \n  ".": "code"\n}}',
    ],
    [
      'one said twice',
      '{"conventions": { "docs": "x", "a": "code", "docs": "y" }}',
      '{"conventions": { "a": "code" }}',
    ],
  ])('of %s', (_name, before, after) => {
    expect(takeOut(before)).toBe(after)
  })

  it.each(['{ "conventions" : {} } // mine', '{"docs": "x", "conventions": null}'])(
    'is the same where nothing is said of it: %s',
    text => {
      expect(takeOut(text)).toBe(text)
    },
  )
})

it('is not written where it would be read as something else: here it would be a part of the comment', () => {
  const text = '{ "conventions": { ".": "code" // all of it\r} }'
  expect(declare(text)).toBeNull()
})

type Told = 'nothing' | 'null' | 'vault' | 'other'
const TOLD = {
  nothing: '{}',
  null: '{"conventions":{"docs":null}}',
  vault: '{"conventions":{"docs":"obsidian-vault"}}',
  other: '{"conventions":{"docs":"code"}}',
}
const SAID = 'said'
const OVER = 'overridden'
const write = (file: string, said: string | null = VAULT) => ({ kind: 'write', file, said })
const out = (file: string) => ({ kind: 'take-out', file })

describe('the one entry to change', () => {
  it.each<readonly [Told, Told, Record<string, object | string>]>([
    ['nothing', 'nothing', { shared: write('shared'), local: write('local'), notHere: SAID }],
    ['vault', 'nothing', { shared: SAID, local: SAID, notHere: write('local', null) }],
    ['other', 'nothing', { shared: write('shared'), local: write('local'), notHere: SAID }],
    ['nothing', 'null', { shared: OVER, local: write('local'), notHere: SAID }],
    ['vault', 'null', { shared: out('local'), local: out('local'), notHere: SAID }],
    ['nothing', 'vault', { shared: SAID, local: SAID, notHere: write('local', null) }],
    ['vault', 'vault', { shared: SAID, local: SAID, notHere: write('local', null) }],
    ['vault', 'other', { shared: OVER, local: write('local'), notHere: SAID }],
  ])('where the shared file says %s and this machine %s', (shared, local, wanted) => {
    const step = (asked: Pick<DeclareAsked, 'act' | 'into'>): DeclaringStep =>
      declaringStep({ shared: TOLD[shared], local: TOLD[local] }, DOCS, {
        ...asked,
        convention: VAULT,
      })
    const isStep = (found: DeclaringStep, expected: object | string | undefined) =>
      expect(found).toMatchObject(typeof expected === 'string' ? { kind: expected } : expected!)
    isStep(step({ act: 'follow', into: 'shared' }), wanted['shared'])
    isStep(step({ act: 'follow', into: 'local' }), wanted['local'])
    isStep(step({ act: 'not-here', into: 'local' }), wanted['notHere'])
    for (const [into, told] of [
      ['shared', shared],
      ['local', local],
    ] as const)
      isStep(step({ act: 'withdraw', into }), told === 'vault' ? out(into) : SAID)
  })

  it('is in a file that is not there yet, too', () => {
    const none = { shared: null, local: null }
    const asked = { act: 'follow', into: 'shared', convention: VAULT } as const
    expect(declaringStep(none, DOCS, asked)).toMatchObject(write('shared'))
    expect(declaringStep(none, DOCS, { ...asked, act: 'withdraw' })).toEqual({ kind: 'said' })
    expect(takeOut(null)).toBe('{}')
  })

  it('is none while one of the two cannot be read', () => {
    const asked = { act: 'withdraw', into: 'shared', convention: VAULT } as const
    expect(declaringStep({ shared: TOLD.vault, local: '{' }, DOCS, asked)).toMatchObject({
      kind: 'unreadable',
      file: '.omne.local/workspace.json',
    })
  })
})

const comment = fc.constantFrom('/* , } "docs" */', '// "x": { ,\n', '/* two\n  lines */')
const space = fc.stringMatching(/^[ \t]{0,3}(\n[ \t]{0,4})?$/u)
const gap = fc.tuple(space, fc.option(comment, { nil: '' }), space).map(parts => parts.join(''))
const key = fc.constantFrom('.', 'a', 'docs/files', 'b"c', '中文')
const properties = (value: fc.Arbitrary<string>, names: fc.Arbitrary<string>) =>
  fc
    .tuple(
      fc.uniqueArray(names, { maxLength: 4 }),
      fc.infiniteStream(fc.tuple(value, gap, gap, gap, gap)),
      gap,
      fc.boolean(),
    )
    .map(([all, laid, inside, isTrailing]) => {
      const each = all.map(name => {
        const [put, before, colon, behind, end] = laid.next().value
        return `${before}${JSON.stringify(name)}${colon}:${behind}${put}${end}`
      })
      return `{${each.join(',')}${isTrailing && all.length > 0 ? ',' : ''}${inside}}`
    })
const said = fc.constantFrom('"code"', '"file-drive"', 'null')
const section = properties(said, fc.oneof(key, fc.constant('docs')))
const other = fc.constantFrom('1', '"x, }"', '[1, {"docs": 2}]', '{"docs": "no"}', 'null')
const whole = fc
  .tuple(
    fc.boolean(),
    gap,
    fc.option(section, { nil: null }),
    properties(other, fc.constantFrom('copies', 'x', 'docs', 'y')),
    gap,
    fc.boolean(),
  )
  .map(([hasMark, before, conventions, rest, after, isLast]) => {
    const inner = rest.slice(1, -1)
    const mine = conventions === null ? null : `"conventions":${conventions}`
    const hasRest = /"\s*(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*\n|\s)*:/u.test(inner)
    const body =
      mine === null
        ? inner
        : !hasRest
          ? mine
          : isLast
            ? `${closed(inner)}${mine}`
            : `${mine},${inner}`
    return `${hasMark ? '\uFEFF' : ''}${before}{${body}}${after}`
  })
/** The properties, a comma behind the last whether it had one or not. */
const closed = (inner: string) => `${inner.replace(/,(?=(?:\s|\/\*[^,]*?\*\/)*$)/u, '')},`

it('changes nothing of the file but the one declaration, whatever its layout, order, comments and line ends', () => {
  const readable = fc
    .tuple(whole, fc.boolean())
    .map(([text, isCarriage]) => (isCarriage ? text.replaceAll('\n', '\r\n') : text))
    .filter(text => readDeclarations({ shared: text, local: null }).kind === 'read')
  let compared = 0
  fc.assert(
    fc.property(readable, before => {
      const after = declare(before)!
      expect(declaredIn(after)).toEqual({ ...declaredIn(before), docs: VAULT })
      if (before === after) return
      const { was, put } = changeOf(before, after)
      if (was === '')
        expect(PUTS.some(each => isTurned(put.replaceAll(/\s/gu, ''), each))).toBe(true)
      else for (const part of [was, put]) expect(part).toMatch(/^["a-z-]*$/u)
      compared += 1
    }),
    { numRuns: 2_000 },
  )
  expect(compared).toBeGreaterThan(500)
})

const COMMENT = String.raw`/\*(?:[^*]|\*(?!/))*\*/|//[^\n]*\n`
const INSIDE = String.raw`(?:\s|${COMMENT})*`
const ENTRIES = new RegExp(`${COMMENT}|"docs"${INSIDE}:${INSIDE}(?:"code"|"file-drive"|null)`, 'gu')

it('takes out only that, every comment stays, and what was put in comes out again without a trace', () => {
  const readable = whole.filter(
    text => readDeclarations({ shared: text, local: null }).kind === 'read',
  )
  let traced = 0
  const comments = (text: string) => text.match(/\/\* , \} "docs" \*\/|\/\/ "x"|two/gu) ?? []
  fc.assert(
    fc.property(readable, before => {
      const { docs: _, ...others } = declaredIn(before)
      const after = takeOut(before)!
      expect(declaredIn(after)).toEqual(others)
      const [entry, ...more] = (before.match(ENTRIES) ?? []).filter(each => each[0] === '"')
      if (conventionsIn(before).has(DOCS) && more.length === 0)
        expect(comments(after)).toEqual(comments(before.replace(entry ?? '', '')))
      if (conventionsIn(after).size === 0) return
      expect(takeOut(declare(after))!.replaceAll(/\s/gu, '')).toBe(after.replaceAll(/\s/gu, ''))
      traced += 1
    }),
    { numRuns: 2_000 },
  )
  expect(traced).toBeGreaterThan(100)
})

const ENTRY = '"docs":"obsidian-vault"'
const PUTS = [ENTRY, `"conventions":{${ENTRY}}`].flatMap(put => [put, `${put},`])

/** What is put in may as well be taken to begin a little later, where the text goes on as it begins. */
const isTurned = (one: string, other: string): boolean =>
  one.length === other.length && `${other}${other}`.includes(one)

/** The one place where two texts differ; a comma behind the property before it is no part of it. */
function changeOf(before: string, after: string): Readonly<{ was: string; put: string }> {
  let front = 0
  while (front < before.length && before[front] === after[front]) front += 1
  let back = 0
  const most = Math.min(before.length, after.length) - front
  while (back < most && before.at(-1 - back) === after.at(-1 - back)) back += 1
  const change = {
    was: before.slice(front, before.length - back),
    put: after.slice(front, after.length - back),
  }
  return change.was !== '' && after[front] === ','
    ? changeOf(before, after.slice(0, front) + after.slice(front + 1))
    : change
}
