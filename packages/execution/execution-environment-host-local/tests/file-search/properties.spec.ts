import { execFileSync } from 'node:child_process'
import fc from 'fast-check'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  FileSearchPattern,
  FileSearchPosition,
  FileSearchRequest,
} from '@omne-harness/execution-environment-contract'
import { byBytes } from '../../src/file-search/names.ts'
import { TREES, directory, done, join, put, request, rm, searched, type Tree } from './trees.ts'

beforeEach(context => context.skip(process.platform === 'win32'))

const runs = { numRuns: 12 }
/** Two of these names are one where the volume does not tell their case. */
const isCaseless = process.platform === 'darwin'
/** Names around the places where the order of UTF-16 and of UTF-8 part. */
const name = fc
  .constantFrom(
    'a',
    'b',
    'B',
    'a.b',
    'ab',
    'a-',
    '中',
    '\uE000',
    '\uFFFD',
    '😀',
    '😀a',
    '#x',
    '!y',
    'x y',
  )
  .filter(each => !isCaseless || each !== 'B')
const ascii = name.filter(each => /^[ -~]+$/u.test(each))
const words = fc.array(fc.constantFrom('foo', 'bar', 'Foo', 'foobar', ''), { maxLength: 6 })
const filesOf = (names: fc.Arbitrary<string>) =>
  fc.dictionary(
    fc.array(names, { minLength: 1, maxLength: 4 }).map(path => path.join('/')),
    words.map(lines => lines.join('\n')),
    { maxKeys: 14 },
  )

/** The files of a random tree that a real one can hold: no path is both a file and a directory. */
const holdable = (tree: Readonly<Record<string, string>>) => {
  const paths = Object.keys(tree)
  return Object.fromEntries(
    Object.entries(tree).filter(([path]) => !paths.some(other => other.startsWith(`${path}/`))),
  )
}

/** All paths of a tree in the order a search goes: by the bytes of each name, a directory before what it holds. */
function everyPath(tree: Readonly<Record<string, string>>): string[] {
  const all = new Set<string>()
  for (const path of Object.keys(tree)) {
    const names = path.split('/')
    for (let depth = 1; depth <= names.length; depth++) all.add(names.slice(0, depth).join('/'))
  }
  const bytes = (path: string) => path.split('/').map(part => Buffer.from(part))
  return [...all].sort((left, right) => {
    const [a, b] = [bytes(left), bytes(right)]
    for (let at = 0; at < Math.min(a.length, b.length); at++) {
      const order = Buffer.compare(a[at]!, b[at]!)
      if (order !== 0) return order
    }
    return a.length - b.length
  })
}

type Asked = Omit<
  FileSearchRequest<unknown>,
  'requestId' | 'access' | 'origin' | 'binding' | 'path' | 'named'
>

type Look = Readonly<{ asked: FileSearchPattern; matches(subject: string): boolean }>

async function pageByPage(tree: Tree, root: string, asked: Asked) {
  const hits: string[] = []
  const counts: Record<string, number> = {}
  let after: FileSearchPosition | undefined
  for (;;) {
    const found = await searched(tree, root, { ...asked, ...(after && { after }) })
    hits.push(
      ...found.hits.map(hit => `${hit.path.slice(root.length + 1)}:${hit.line?.number ?? ''}`),
    )
    for (const { why, count } of found.skipped) counts[why] = (counts[why] ?? 0) + count
    if (found.end.kind === 'complete') return { hits, counts }
    after = found.end.after
  }
}

it('orders names as their bytes are ordered', () => {
  const any = fc.string({ unit: 'binary' })
  fc.assert(
    fc.property(any, any, (left, right) => {
      const expected = Buffer.compare(Buffer.from(left), Buffer.from(right))
      expect(Math.sign(byBytes(left, right))).toBe(expected)
    }),
  )
})

describe.each(Object.entries(TREES))('%s', (_, treeOf) => {
  it('a list page by page is the whole list, with each entry once and in order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(name),
        fc.integer({ min: 1, max: 5 }),
        async (names, limit) => {
          const root = await directory()
          await put(root, Object.fromEntries(names.map(each => [each, ''])))
          const at = await request(root)
          const listed: (string | undefined)[] = []
          let after: string | undefined
          do {
            const page = done(
              await treeOf().list({ ...at, limit, ...(after !== undefined && { after }) }),
            )
            listed.push(...page.entries.map(entry => entry.name))
            after = page.next
          } while (after !== undefined)
          expect(listed).toEqual(
            names.toSorted((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right))),
          )
        },
      ),
      runs,
    )
  })

  it('a list whose directory changes between pages gives nothing twice and misses nothing that stayed', async () => {
    const few = fc.uniqueArray(name)
    const inputs = fc.tuple(few, few, few, fc.integer({ min: 1, max: 4 }))
    await fc.assert(
      fc.asyncProperty(inputs, async ([names, added, removed, limit]) => {
        const root = await directory()
        await put(root, Object.fromEntries(names.map(each => [each, ''])))
        const changes = [
          ...added.map(each => [each, 'add']),
          ...removed.map(each => [each, 'remove']),
        ]
        const listed: (string | undefined)[] = []
        let after: string | undefined
        do {
          const at = await request(root)
          const page = done(
            await treeOf().list({ ...at, limit, ...(after !== undefined && { after }) }),
          )
          listed.push(...page.entries.map(entry => entry.name))
          after = page.next
          const [each = '', change] = changes.pop() ?? []
          if (change === 'add') await put(root, { [each]: '' })
          if (change === 'remove') await rm(join(root, each), { force: true })
        } while (after !== undefined)
        expect(new Set(listed).size).toBe(listed.length)
        const stayed = names.filter(each => !removed.includes(each))
        expect(listed).toEqual(expect.arrayContaining(stayed))
      }),
      runs,
    )
  })

  it('a search finds what looking at every entry and line finds, in one call and in many', async () => {
    const pattern = fc.constantFrom<Look>(
      { asked: { by: 'text', text: 'foo' }, matches: (line: string) => line.includes('foo') },
      {
        asked: { by: 'regex', regex: '^(foo|bar)$' },
        matches: (line: string) => /^(foo|bar)$/u.test(line),
      },
      { asked: { by: 'name', glob: 'a*' }, matches: (path: string) => /(^|\/)a[^/]*$/u.test(path) },
      {
        asked: { by: 'name', glob: '**/a/{b,中}*' },
        matches: (path: string) => /(^|\/)a\/[b中][^/]*$/u.test(path),
      },
    )
    const bounds = fc.record({
      limit: fc.integer({ min: 1, max: 4 }),
      entries: fc.integer({ min: 1, max: 6 }),
    })
    await fc.assert(
      fc.asyncProperty(
        filesOf(name),
        pattern,
        bounds,
        fc.boolean(),
        async (random, look, bound, late) => {
          const held = holdable(random)
          const root = await directory()
          await put(root, held)
          const expected = everyPath(held).flatMap(path => {
            if (look.asked.by === 'name') return look.matches(path) ? [`${path}:`] : []
            const text = held[path] ?? ''
            const lines = text === '' ? [] : text.replace(/\n$/u, '').split('\n')
            return lines.flatMap((line, at) => (look.matches(line) ? [`${path}:${at + 1}`] : []))
          })
          const asked: Asked = { pattern: look.asked, recursive: true, excludeDirectories: ['B'] }
          const free = expected.filter(hit => !/(^|\/)B\//u.test(hit))
          const whole = await pageByPage(treeOf(), root, asked)
          expect(whole.hits).toEqual(free)
          const limits = { searchEntryBudget: bound.entries, ...(late && { searchTimeMs: 1 }) }
          const pages = await pageByPage(treeOf({ limits }), root, { ...asked, limit: bound.limit })
          expect(pages).toEqual(whole)
        },
      ),
      runs,
    )
  })
})

// Git matches a glob by bytes, a search by characters; for these names that is the same.
it('ignores what git ignores by the same files', async () => {
  const rule = fc.constantFrom(
    'a',
    '/a',
    'a/',
    '!a',
    'b/a',
    '*b',
    '!*b',
    '**/b',
    'a/**',
    'a/**/b',
    '/*',
    '!/ab',
    '[ab]',
    '[!a]',
    '[^b]*',
    'a?',
    'a\\.b',
    '\\#x',
    '#x',
    '\\!y',
    'x y  ',
    'x\\ ',
    '',
    '  ',
    '[a',
    'a/*',
    '*.b\r',
    '[[:upper:]]',
    '[[:punct:]]*',
    '[a-',
    'a**',
    '//a',
    'x\\',
    '*/b',
    '[]a]',
    '[+-0]b',
  )
  const rules = fc.array(rule, { maxLength: 6 }).map(lines => lines.join('\n'))
  await fc.assert(
    fc.asyncProperty(filesOf(ascii), rules, rules, async (random, top, inner) => {
      const held = holdable({ ...random, '.gitignore': top, 'a/.gitignore': inner })
      const root = await directory()
      await put(root, held)
      execFileSync('git', ['init', '-q', root])
      const seen = execFileSync(
        'git',
        [
          '-C',
          root,
          '-c',
          'core.ignorecase=false',
          'ls-files',
          '-o',
          '-z',
          '--exclude-per-directory=.gitignore',
        ],
        { encoding: 'utf8' },
      )
      await rm(join(root, '.git'), { recursive: true })
      const asked = { pattern: { by: 'name', glob: '*' }, ignoreFiles: ['.gitignore'] } as const
      const { hits } = await searched(TREES['by descriptors']!(), root, asked)
      expect(
        hits.flatMap(hit => (hit.type === 'file' ? [hit.path.slice(root.length + 1)] : [])).sort(),
      ).toEqual(seen.split('\0').filter(Boolean).sort())
    }),
    { numRuns: 30 },
  )
}, 60_000)
