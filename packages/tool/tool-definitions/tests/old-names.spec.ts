import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { posix } from 'node:path'
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import {
  oldNamesBrief,
  oldNamesData,
  oldNamesOf,
  oldNamesText,
  type OldNames,
} from '../src/old-names.ts'

const made: string[] = []
afterEach(() => made.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))

/** The files of a real directory; the search reads them as the one of the host does, a line at a time. */
function world(texts: Readonly<Record<string, string>>, ends: object = { kind: 'complete' }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'old-names-')))
  made.push(root)
  for (const [path, text] of Object.entries(texts)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const files = {
    stat: async ({ path }: { path: string }) => {
      const found = statSync(path, { throwIfNoEntry: false })
      if (found === undefined) return { kind: 'rejected', reason: 'notFound' }
      return { kind: 'done', value: { type: found.isDirectory() ? 'directory' : 'file' } }
    },
    search: async (asked: { path: string; pattern: { regex: string }; after?: object }) => {
      const { path: from, pattern, after } = asked
      if (after !== undefined) return { kind: 'done', value: { hits: [], skipped: [], end: ends } }
      const wanted = new RegExp(pattern.regex, 'u')
      const hits = readdirSync(from, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name))
        .toSorted()
        .flatMap(path =>
          readFileSync(path, 'utf8')
            .split('\n')
            .flatMap((excerpt, at) =>
              wanted.test(excerpt) ? [{ path, line: { number: at + 1, excerpt } }] : [],
            ),
        )
      return { kind: 'done', value: { hits, skipped: [], end: ends } }
    },
  }
  const ask = (path: string, target: string) =>
    oldNamesOf(files as never, { path, target, directory: { path: root, flavor: posix } })
  const where = async (path: string, target: string) => {
    const names = await ask(path, target)
    return names?.kind === 'looked' ? names.lines.map(at => `${at.path}:${at.line}`) : names
  }
  return { ask, where, files, root }
}

describe('where the name a file had is still written', () => {
  it('is told of the links of notes, however they are written, and of the file itself where it went', async () => {
    const { where } = world({
      'docs/定价规则.md': '# 定价规则\n见 [自己](定价规则.md)\n',
      'docs/首页.md':
        '先看[[定价规则]]。\n[[定价规则|价]]\n[[定价规则#税]]\n![[定价规则]]\n没有链接的定价规则\n[[定价规则.md]]\n',
      'docs/Shipping Notes.md':
        'See [pricing](%E5%AE%9A%E4%BB%B7%E8%A7%84%E5%88%99.md) or %e5%ae%9a%e4%bb%b7%e8%a7%84%e5%88%99.md\n',
      'README.md': '见 [定价](docs/定价规则.md)\n',
      'src/cart.ts': '// 规则在 docs/定价规则.md\n',
    })
    expect(await where('docs/定价规则.md', 'docs/价格怎么算.md')).toEqual([
      'README.md:1',
      'docs/Shipping Notes.md:1',
      'docs/价格怎么算.md:2',
      'docs/首页.md:1',
      'docs/首页.md:2',
      'docs/首页.md:3',
      'docs/首页.md:4',
      'docs/首页.md:6',
      'src/cart.ts:1',
    ])
  })

  it('is told of imports, also by what a file compiles to, and not of the word alone', async () => {
    const { where } = world({
      'src/price.ts': 'export const price = 1\n',
      'src/cart.ts': "import { price } from './price'\nconst price2 = price\n// the price of it\n",
      'src/tax.ts': "import { price } from './price.js'\nimport './price.css'\nimport './prices'\n",
      'tests/a.spec.ts': "import { price } from '../src/price.ts'\nimport '../other/price.ts'\n",
      'app/page.tsx': "import { price } from '@/src/price'\nconst s = 'price'\n",
      'tsconfig.json': '{ "files": ["src/price.ts"] }\n',
    })
    expect(await where('src/price.ts', 'src/cost.ts')).toEqual([
      'app/page.tsx:1',
      'src/cart.ts:1',
      'src/tax.ts:1',
      'tests/a.spec.ts:1',
      'tsconfig.json:1',
    ])
  })

  it('is not told where a file of the same name is meant', async () => {
    const { where } = world({
      '商品/README.md': '# 商品\n',
      'README.md': '见 [商品](商品/README.md)，本页是 README.md\n',
      '售后/README.md': '这里是 README.md\n',
      '售后/a.md': '[本组](README.md)\n[[商品/README]]\n[那边](../商品/README.md)\n',
      '别处/商品/README.md': 'x\n',
      '别处/b.md': '[它](商品/README.md)\n',
    })
    expect(await where('商品/README.md', '商品/商品说明.md')).toEqual([
      'README.md:1',
      '售后/a.md:2',
      '售后/a.md:3',
    ])
  })

  it('leaves out links by name where only the directory is another', async () => {
    const { where } = world({
      'docs/a.md': 'x\n',
      'docs/b.md': '[[a]] stays\n[a](a.md)\n',
      'README.md': '[a](docs/a.md)\n',
      'other/c.md': 'see a.md\n',
    })
    expect(await where('docs/a.md', 'notes/a.md')).toEqual(['README.md:1', 'docs/b.md:2'])
  })

  it('is told for a directory too, by the paths that go through it', async () => {
    const { where } = world({
      'docs/售后/退货.md': '[一样](../售后/换货.md)\n',
      'docs/售后/换货.md': 'x\n',
      'docs/首页.md': '[[售后/退货]]\n[退](售后/退货.md)\n售后很重要\n',
      'README.md': '`docs/售后/`\n',
    })
    expect(await where('docs/售后', 'docs/退换')).toEqual([
      'README.md:1',
      'docs/退换/退货.md:1',
      'docs/首页.md:1',
      'docs/首页.md:2',
    ])
  })
})

it('one outside of the working directory is looked for where it was, and told by whole paths', async () => {
  const { files, root } = world({ 'out/a.md': '', 'out/b.md': '[a](a.md)\n' })
  const asked: unknown[] = []
  const search = (request: Parameters<typeof files.search>[0]) => {
    asked.push(request)
    return files.search(request)
  }
  const directory = { path: join(root, 'here'), flavor: posix }
  const places = { path: '../out/a.md', target: '../out/c.md', directory }
  expect(await oldNamesOf({ ...files, search } as never, places)).toEqual({
    kind: 'looked',
    lines: [{ path: join(root, 'out/b.md'), line: 1, text: '[a](a.md)' }],
    isWhole: true,
  })
  expect(asked).toMatchObject([
    { excludeDirectories: ['.git', 'node_modules'], ignoreFiles: ['.gitignore'] },
  ])
})

describe('of many lines', () => {
  const lines = Array.from({ length: 22 }, (_, n) => ({ path: `${n}.md`, line: 1, text: 'x' }))
  const names = { kind: 'looked', lines, isWhole: true } as const
  const NONE: OldNames = { kind: 'looked', lines: [], isWhole: false }

  it('a receipt shows twenty and counts the others', () => {
    const text = oldNamesText(names)
    expect(text.split('\n')).toHaveLength(23)
    expect(text).toMatch(/still written in 22 lines:\n"0\.md":1: x\n/u)
    expect(text).toMatch(/\n"19\.md":1: x\n\[2 more lines\]$/u)
    expect(oldNamesText(null)).toBe('')
  })

  it('the person reads how many, and whether that is all', () => {
    expect(oldNamesBrief(names)).toBe('还有 22 处写着旧名字')
    expect(oldNamesBrief({ ...names, isWhole: false })).toBe('还有 22 处写着旧名字，没找完')
    expect([NONE, null, { kind: 'not-looked' } as const].map(oldNamesBrief)).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('a program gets every line, and over how much it was looked', () => {
    expect(oldNamesData(names)).toEqual({ still_named: lines, looked: 'whole' })
    expect(oldNamesData(NONE)).toEqual({ still_named: [], looked: 'part' })
    expect(oldNamesData({ kind: 'not-looked' })).toEqual({ still_named: [], looked: 'none' })
  })
})

it('a receipt says nothing where nothing is left, and says how far it was looked', async () => {
  const [none, part] = [
    world({ 'a.md': '' }),
    world({ 'a.md': '', 'b.md': '[[a]]' }, { kind: 'more', after: { path: 'z' } }),
  ]
  expect(oldNamesText(await none.ask('a.md', 'c.md'))).toBe('')
  expect(oldNamesText(await part.ask('a.md', 'c.md'))).toBe(
    '\nThe old name is still written in 1 line:\n"b.md":1: [[a]]\n[not every file was looked through for the old name]',
  )
  const { files, root } = none
  const search = async () => ({ kind: 'unknown' })
  const asked = { path: 'a.md', target: 'c.md', directory: { path: root, flavor: posix } }
  const failed = await oldNamesOf({ ...files, search } as never, asked)
  expect(oldNamesText(failed)).toContain('could not be looked for')
  expect(await none.ask('gone.md', 'c.md')).toBeNull()
})

it('of links written from where they stand, exactly those that lead to the file are told', async () => {
  const names = ['a.md', '价 格.md', 'x.ts', '100%.md', 'b(1).md', 'README.md', 'a.b.md', '.env']
  const place = fc.record({
    at: fc.constantFrom('', 'd', 'd/e', '目录'),
    name: fc.constantFrom(...names),
  })
  const pathOf = ({ at, name }: { at: string; name: string }) => join(at, name)
  const link = fc.record({
    from: place,
    to: place,
    form: fc.constantFrom('plain', 'dotted', 'encoded'),
  })
  await fc.assert(
    fc.asyncProperty(place, fc.array(link, { maxLength: 12 }), async (moved, links) => {
      const texts: Record<string, string> = { [pathOf(moved)]: '' }
      const meant: string[] = []
      for (const [n, { from, to, form }] of links.entries()) {
        const page = join(from.at, `page-${n}.txt`)
        const way = relative(from.at === '' ? '.' : from.at, pathOf(to))
        const written = form === 'dotted' && !way.startsWith('.') ? `./${way}` : way
        texts[page] = `see "${form === 'encoded' ? encodeURI(way) : written}" there`
        texts[pathOf(to)] ??= ''
        if (pathOf(to) === pathOf(moved)) meant.push(`${page}:1`)
      }
      const { where } = world(texts)
      expect(await where(pathOf(moved), join('elsewhere', 'new.md'))).toEqual(meant.toSorted())
    }),
    { numRuns: 300 },
  )
})

describe('where one search does not get through every file', () => {
  const hit = (path: string) => ({ path, line: { number: 1, excerpt: '[[定价规则]]' } })
  const paged = async (pages: number, fails?: number) => {
    const { files, root } = world({ '定价规则.md': '' })
    const asked: unknown[] = []
    const search = async ({ after }: { after?: { path: string } }) => {
      asked.push(after?.path)
      const page = asked.length
      if (page === fails) return { kind: 'unknown' }
      const end =
        page < pages
          ? { kind: 'more', after: { path: `${page}.md` }, stopped: 'entries' }
          : { kind: 'complete' }
      return { kind: 'done', value: { hits: [hit(`${page}.md`)], skipped: [], end } }
    }
    const directory = { path: root, flavor: posix }
    const places = { path: '定价规则.md', target: '价格.md', directory }
    return { asked, names: await oldNamesOf({ ...files, search } as never, places) }
  }

  it('it goes on from where it stopped, and what every part found is told', async () => {
    const { asked, names } = await paged(3)
    expect(asked).toEqual([undefined, '1.md', '2.md'])
    expect(names).toMatchObject({
      isWhole: true,
      lines: [{ path: '1.md' }, { path: '2.md' }, { path: '3.md' }],
    })
  })

  it('it tells what it found before a part that failed, and says that it is not all', async () => {
    const { names } = await paged(3, 2)
    expect(names).toMatchObject({ isWhole: false, lines: [{ path: '1.md' }] })
  })

  it('it stops after five parts, and says that it is not all', async () => {
    const { asked, names } = await paged(6)
    expect(asked).toHaveLength(5)
    expect(names).toMatchObject({ isWhole: false, lines: { length: 5 } })
  })
})

it('goes on for no more lines than it has room for', async () => {
  const { files, root } = world({ '定价规则.md': '' })
  const limits: number[] = []
  const search = async ({ limit }: { limit: number }) => {
    limits.push(limit)
    const hits = Array.from({ length: 150 }, (_, at) => ({
      path: 'a.md',
      line: { number: at + 1, excerpt: '[[定价规则]]' },
    })).slice(0, limit)
    const end = { kind: 'more', after: { path: 'a.md' }, stopped: 'hits' }
    return { kind: 'done', value: { hits, skipped: [], end } }
  }
  const directory = { path: root, flavor: posix }
  const places = { path: '定价规则.md', target: '价格.md', directory }
  const names = await oldNamesOf({ ...files, search } as never, places)
  expect(limits).toEqual([200, 50])
  expect(names).toMatchObject({ isWhole: false, lines: { length: 200 } })
})
