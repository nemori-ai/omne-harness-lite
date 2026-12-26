import {
  conventionName,
  isNotSettings,
  readDeclarations,
  relativePath,
  withConvention,
} from '@omne-harness/workspace-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

const DOCS = relativePath('docs')!
const VAULT = conventionName('obsidian-vault')!
const declare = (text: string | null) => withConvention(text, DOCS, VAULT)
const declaredIn = (shared: string): Readonly<Record<string, string>> => {
  const read = readDeclarations({ shared, local: null })
  if (read.kind !== 'read') throw new Error(read.reason)
  return Object.fromEntries(read.declared.map(({ path, convention }) => [path, convention]))
}

describe('the text once a directory is declared', () => {
  it.each([
    ['no file', null, '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n'],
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
      'a section that is null',
      '{\n  "conventions": null\n}\n',
      '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n',
    ],
  ])('from %s', (_name, before, after) => {
    expect(declare(before)).toBe(after)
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
    let thrown: unknown
    try {
      declare(text)
    } catch (error) {
      thrown = error
    }
    expect(isNotSettings(thrown)).toBe(true)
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
      const after = declare(before)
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
