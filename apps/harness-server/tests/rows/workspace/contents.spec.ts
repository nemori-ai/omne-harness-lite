import { createHash } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ContentsAnswer, FilesPage, RelativePath } from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import { TENANT } from './tenant.ts'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'

const LATER = 60_000
const sha = (bytes: string | Uint8Array) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

function shop() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'contents-')))
  const root = join(base, 'shop')
  const put = (path: string, content: string | Uint8Array) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  put('README.md', '# shop\n')
  put('src/cart.ts', 'const total = 1\nconst discount = 0\n')
  put('src/debug.log', 'discount\n')
  put('src/pages/.gitignore', 'draft.md\n')
  put('src/pages/draft.md', 'discount\n')
  put('src/pages/pay.md', 'Discount\n')
  put('.gitignore', '*.log\nnode_modules/\n')
  put('.git/config', 'discount\n')
  put('node_modules/dep/index.js', 'discount\n')
  put('image.bin', new Uint8Array([0, 1, 2, 255]))
  const { dev, ino } = statSync(root, { bigint: true })
  const at = (path: string) => ({
    tenant: TENANT,
    root,
    rootIdentity: `${dev}:${ino}`,
    path: path as RelativePath,
  })
  return { base, root, put, at, contents: createHostContents({ now: () => Date.now() + LATER }) }
}

const read = async <T>(answer: Promise<ContentsAnswer<T>>): Promise<T> => {
  const settled = await answer
  if (settled.kind !== 'read') throw new Error(JSON.stringify(settled))
  return settled.value
}
const ALL = { from: 0, bytes: 1_000 }
const ANY = { pattern: { by: 'name', name: 'a' }, limit: 100 } as const
type Shop = ReturnType<typeof shop>

/** Each of the five operations on one place. */
const every = ({ contents, at }: Shop, path: string) =>
  Promise.all([
    contents.list(at(path), { limit: 100 }),
    contents.look(at(path)),
    contents.read(at(path), ALL),
    contents.find(at(path), ANY),
    contents.stat(at(path)),
  ])

describe('a place that has no answer of its own', () => {
  it('says that nothing is there, for a name that is not and for one below a file', async () => {
    const it = shop()
    for (const path of ['nope', 'nope/deeper', 'README.md/below'])
      expect(await every(it, path)).toEqual(Array(5).fill({ kind: 'absent' }))
  })

  it('is not there any more once its directory is gone, or has become a file', async () => {
    const it = shop()
    const path = 'src/cart.ts'
    expect((await every(it, path))[2]).toMatchObject({ kind: 'read' })
    rmSync(join(it.root, 'src'), { recursive: true })
    expect(await every(it, path)).toEqual(Array(5).fill({ kind: 'absent' }))
    writeFileSync(join(it.root, 'src'), 'a file now')
    expect(await every(it, path)).toEqual(Array(5).fill({ kind: 'absent' }))
  })

  it('is refused behind a link, and does not say whether something is there', async () => {
    const it = shop()
    writeFileSync(join(it.base, 'secret.txt'), 'secret')
    symlinkSync(it.base, join(it.root, 'out'))
    symlinkSync('src', join(it.root, 'inside'))
    for (const path of ['out/secret.txt', 'out/nope', 'inside/cart.ts'])
      expect(await every(it, path)).toEqual(
        Array(5).fill({ kind: 'refused', reason: 'through-link' }),
      )
  })

  it('tells of a link and does not follow it', async () => {
    const it = shop()
    symlinkSync('README.md', join(it.root, 'link.md'))
    const refused = { kind: 'refused', reason: 'is-link' }
    expect(await every(it, 'link.md')).toEqual([
      refused,
      { kind: 'read', value: { kind: 'link', ignored: false, saving: null } },
      refused,
      refused,
      { kind: 'read', value: { kind: 'link' } },
    ])
  })

  it('is refused for what a directory or a file cannot do', async () => {
    const it = shop()
    const [listed, , , found] = await every(it, 'README.md')
    expect([listed, found]).toEqual(Array(2).fill({ kind: 'refused', reason: 'not-a-directory' }))
    expect((await every(it, 'src'))[2]).toEqual({ kind: 'refused', reason: 'not-a-file' })
    execFileSync('mkfifo', [join(it.root, 'pipe')])
    expect((await every(it, 'pipe'))[2]).toEqual({ kind: 'refused', reason: 'not-a-file' })
  })

  it('is not refused for the second name a stopped change of the file left beside it', async () => {
    const it = shop()
    it.put('notes.md', '# notes\n')
    const tag = createHash('sha256').update('notes.md').digest('hex').slice(0, 16)
    const left = join(it.root, `.omne-held-${tag}-notes.md`)
    linkSync(join(it.root, 'notes.md'), left)
    expect(await read(it.contents.read(it.at('notes.md'), ALL))).toMatchObject({
      version: sha('# notes\n'),
    })
    expect(readdirSync(it.root).filter(name => name.startsWith('.omne-'))).toEqual([])
  })

  it('is refused for a file with a second name, and one that may not be opened', async () => {
    const it = shop()
    linkSync(join(it.root, 'README.md'), join(it.base, 'other-name.md'))
    expect(await it.contents.read(it.at('README.md'), ALL)).toEqual({
      kind: 'refused',
      reason: 'shared',
    })
    it.put('closed/a.txt', 'a')
    it.put('secret.txt', 'a')
    chmodSync(join(it.root, 'closed'), 0o000)
    chmodSync(join(it.root, 'secret.txt'), 0o000)
    expect(await it.contents.list(it.at('closed'), { limit: 1 })).toEqual({
      kind: 'refused',
      reason: 'no-access',
    })
    expect(await it.contents.read(it.at('secret.txt'), ALL)).toEqual({
      kind: 'refused',
      reason: 'no-access',
    })
    chmodSync(join(it.root, 'closed'), 0o700)
  })

  it('is told apart by a look alone, for what no file tool would read', async () => {
    const it = shop()
    linkSync(join(it.root, 'README.md'), join(it.base, 'other-name.md'))
    it.put('secret.txt', 'a')
    chmodSync(join(it.root, 'secret.txt'), 0o000)
    const isBarred = async (path: string) => {
      const looked = await read(it.contents.stat(it.at(path)))
      return 'isBarred' in looked
    }
    expect(await isBarred('README.md')).toBe(true)
    expect(await isBarred('secret.txt')).toBe(true)
    expect(await isBarred('src/cart.ts')).toBe(false)
  })

  it('says the root was replaced when another directory has its name, or none', async () => {
    const it = shop()
    renameSync(it.root, join(it.base, 'before'))
    expect(await every(it, 'README.md')).toEqual(Array(5).fill({ kind: 'replaced' }))
    it.put('README.md', 'another project')
    expect(await every(it, 'README.md')).toEqual(Array(5).fill({ kind: 'replaced' }))
    expect(await every(it, '.')).toEqual(Array(5).fill({ kind: 'replaced' }))
  })

  it.skipIf(process.platform === 'win32')(
    'leaves no descriptor open, whatever was answered',
    async () => {
      const it = shop()
      symlinkSync('README.md', join(it.root, 'link.md'))
      const open = () =>
        readdirSync(process.platform === 'darwin' ? '/dev/fd' : '/proc/self/fd').length
      const round = async () => {
        for (const path of ['.', 'src', 'README.md', 'link.md', 'nope']) await every(it, path)
      }
      await round()
      const before = open()
      await round()
      await round()
      expect(open()).toBe(before)
    },
  )
})

describe('listing a directory', () => {
  it('tells what each entry is and whether it is ignored, and nothing of .git', async () => {
    const it = shop()
    symlinkSync('/etc', join(it.root, 'src/etc'))
    const top = await read(it.contents.list(it.at('.'), { limit: 100 }))
    expect(top.entries.map(({ name, kind, ignored }) => [name, kind, ignored])).toEqual([
      ['.gitignore', 'file', false],
      ['README.md', 'file', false],
      ['image.bin', 'file', false],
      ['node_modules', 'directory', true],
      ['src', 'directory', false],
    ])
    expect(top.entries[1]).toEqual({
      name: 'README.md',
      kind: 'file',
      bytes: 7,
      modifiedMs: Math.trunc(statSync(join(it.root, 'README.md')).mtimeMs),
      ignored: false,
    })
    expect(top).toMatchObject({ next: null, skipped: [] })
    const src = await read(it.contents.list(it.at('src'), { limit: 100 }))
    expect(src.entries.map(({ name, kind, ignored }) => [name, kind, ignored])).toEqual([
      ['cart.ts', 'file', false],
      ['debug.log', 'file', true],
      ['etc', 'link', false],
      ['pages', 'directory', false],
    ])
    const inside = await read(it.contents.list(it.at('node_modules/dep'), { limit: 100 }))
    expect(inside.entries).toMatchObject([{ name: 'index.js', ignored: true }])
    expect(await read(it.contents.look(it.at('src/pages/draft.md')))).toMatchObject({
      kind: 'file',
      ignored: true,
    })
    expect(await read(it.contents.look(it.at('.')))).toMatchObject({
      kind: 'directory',
      ignored: false,
    })
    for (const path of ['src/pages/draft.md', '.', 'src/etc']) {
      const {
        ignored: _ignored,
        saving: _saving,
        mark: _mark,
        ...there
      } = await read(it.contents.look(it.at(path)))
      expect(await read(it.contents.stat(it.at(path)))).toEqual(there)
    }
  })

  it('goes on after a name, and refuses what is no name', async () => {
    const it = shop()
    const names: string[] = []
    let after: string | null = null
    do {
      const asked: { limit: number; after?: string } = {
        limit: 2,
        ...(after !== null && { after }),
      }
      const page: FilesPage = await read(it.contents.list(it.at('.'), asked))
      names.push(...page.entries.map(entry => entry.name))
      after = page.next
    } while (after !== null)
    expect(names).toEqual(['.gitignore', 'README.md', 'image.bin', 'node_modules', 'src'])
    expect(await it.contents.list(it.at('.'), { limit: 2, after: 'a/b' })).toEqual({
      kind: 'refused',
      reason: 'bad-request',
    })
  })
})

describe('reading a file', () => {
  it('gives any bytes, the size and the digest of the whole', async () => {
    const it = shop()
    const bytes = Uint8Array.of(0, 1, 2, 255)
    expect(await read(it.contents.read(it.at('image.bin'), ALL))).toEqual({
      version: sha(bytes),
      bytes: 4,
      from: 0,
      part: bytes,
    })
    expect(await read(it.contents.read(it.at('image.bin'), { from: 9, bytes: 1 }))).toMatchObject({
      version: sha(bytes),
      part: new Uint8Array(),
    })
  })

  it('gives a big file in parts of one version, whichever is asked first', async () => {
    const it = shop()
    const whole = Buffer.alloc(2_500_000, 'abcdefg')
    it.put('big.bin', whole)
    const range = (from: number) => it.contents.read(it.at('big.bin'), { from, bytes: 900_000 })
    const middle = await read(range(900_000))
    const parts = await Promise.all([range(0), range(1_800_000)].map(read))
    expect(new Set([middle, ...parts].map(part => part.version))).toEqual(new Set([sha(whole)]))
    const joined = Buffer.concat([parts[0]!.part, middle.part, parts[1]!.part])
    expect(joined.equals(whole)).toBe(true)
  })

  it('counts the lines of the whole when asked, whatever part is given and however well it is known', async () => {
    const it = shop()
    it.put('long.txt', 'line\n'.repeat(400_000))
    const asked = { from: 5, bytes: 4 }
    for (const countsLines of [true, true] as const)
      expect(
        await read(it.contents.read(it.at('long.txt'), { ...asked, countsLines })),
      ).toMatchObject({
        lines: 400_000,
        part: new TextEncoder().encode('line'),
      })
    expect(await read(it.contents.read(it.at('long.txt'), asked))).not.toHaveProperty('lines')
  })

  it('stops reading when nobody waits for it any more, and still reads it for the next who asks', async () => {
    const it = shop()
    const path = join(it.root, 'film.mp4')
    writeFileSync(path, '')
    truncateSync(path, 1024 * 1024 * 1024)
    const over = new AbortController()
    setTimeout(() => over.abort(), 30)
    expect(await it.contents.read(it.at('film.mp4'), ALL, over.signal)).toEqual({
      kind: 'unavailable',
      diagnostic: 'stopped',
    })
    truncateSync(path, 9)
    expect((await read(it.contents.read(it.at('film.mp4'), ALL))).bytes).toBe(9)
  })

  it('names the content as it is now, even when size and time stay the same', async () => {
    const it = shop()
    const path = join(it.root, 'README.md')
    const time = new Date(1_700_000_000_000)
    for (const text of ['# one\n', '# two\n', '# six\n']) {
      writeFileSync(path, text)
      utimesSync(path, time, time)
      for (const _ of [1, 2])
        expect(await read(it.contents.read(it.at('README.md'), ALL))).toMatchObject({
          version: sha(text),
          part: Uint8Array.from(Buffer.from(text)),
        })
    }
  })

  it('does not take a file that is still being written for one it knows', async () => {
    const it = shop()
    const contents = createHostContents({ now: () => Date.now() })
    for (let round = 0; round < 50; round++) {
      it.put('live.txt', `round ${String(round).padStart(3, '0')}`)
      expect((await read(contents.read(it.at('live.txt'), ALL))).version).toBe(
        sha(`round ${String(round).padStart(3, '0')}`),
      )
    }
  })

  it('never gives parts of two contents under one version', async () => {
    const it = shop()
    const line = 'x'.repeat(1023) + '\n'
    it.put('log.txt', line.repeat(3_000))
    const writing = setInterval(() => appendFileSync(join(it.root, 'log.txt'), line), 1)
    try {
      const answers = await Promise.all(
        Array.from({ length: 8 }, () => it.contents.read(it.at('log.txt'), ALL)),
      )
      for (const answer of answers) {
        if (answer.kind === 'read')
          expect(answer.value.version).toBe(sha(line.repeat(answer.value.bytes / 1024)))
        else expect(answer).toEqual({ kind: 'unavailable', diagnostic: 'changing' })
      }
    } finally {
      clearInterval(writing)
      rmSync(it.base, { recursive: true })
    }
  })
})

describe('finding', () => {
  const found = async (
    { contents, at }: Shop,
    path: string,
    asked: Partial<Parameters<typeof contents.find>[1]>,
  ) => read(contents.find(at(path), { ...ANY, ...asked }))
  const paths = (answer: Awaited<ReturnType<typeof found>>) => answer.hits.map(hit => hit.path)

  it('by a part of a name or a glob, from the root or below it, paths told from the root', async () => {
    const it = shop()
    expect(paths(await found(it, '.', { pattern: { by: 'name', name: 'ar' } }))).toEqual([
      'src/cart.ts',
    ])
    expect(paths(await found(it, 'src', { pattern: { by: 'name', name: 'pages/*' } }))).toEqual([
      'src/pages/.gitignore',
      'src/pages/pay.md',
    ])
    expect(paths(await found(it, '.', { pattern: { by: 'name', name: 'git' } }))).toEqual([
      '.gitignore',
      'src/pages/.gitignore',
    ])
  })

  it('by a name as a person types it, whatever signs it has', async () => {
    const it = shop()
    for (const path of ['app/[slug].tsx', 'app/blog/[id]/page.tsx', 'a{b.txt', 'what?.md'])
      it.put(path, '')
    const typed = async (name: string) =>
      paths(await found(it, '.', { pattern: { by: 'name', name }, ignoreCase: true }))
    expect(await typed('[SLUG')).toEqual(['app/[slug].tsx'])
    expect(await typed('[slug].tsx')).toEqual(['app/[slug].tsx'])
    expect(await typed('[id]')).toEqual(['app/blog/[id]'])
    expect(await typed('a{b')).toEqual(['a{b.txt'])
    expect(await typed('what?')).toEqual(['what?.md'])
    expect(await typed('*.tsx')).toEqual(['app/[slug].tsx', 'app/blog/[id]/page.tsx'])
    expect(await typed('[slug]*')).toEqual(['app/[slug].tsx'])
    expect(await typed('a{b*')).toEqual(['a{b.txt'])
  })

  it('lines by a text or an expression, with their numbers, and says what was left out', async () => {
    const it = shop()
    const text = { by: 'text', text: 'discount' } as const
    const plain = await found(it, '.', { pattern: text })
    expect(plain.hits).toEqual([
      { path: 'src/cart.ts', kind: 'file', line: { number: 2, excerpt: 'const discount = 0' } },
    ])
    expect(plain.end).toEqual({ kind: 'complete' })
    expect(Object.fromEntries(plain.skipped.map(({ why, first }) => [why, first]))).toEqual({
      binary: ['image.bin'],
      excluded: ['.git'],
      ignored: ['node_modules', 'src/debug.log', 'src/pages/draft.md'],
    })
    expect(paths(await found(it, '.', { pattern: text, ignoreCase: true }))).toEqual([
      'src/cart.ts',
      'src/pages/pay.md',
    ])
    expect(paths(await found(it, '.', { pattern: { by: 'regex', regex: '^const d' } }))).toEqual([
      'src/cart.ts',
    ])
  })

  it('leaves out below a directory what the rules above it leave out', async () => {
    const it = shop()
    const text = { by: 'text', text: 'discount' } as const
    expect(paths(await found(it, 'src', { pattern: text }))).toEqual(['src/cart.ts'])
    expect(paths(await found(it, 'src/pages', { pattern: text, ignoreCase: true }))).toEqual([
      'src/pages/pay.md',
    ])
  })

  it('also in what is ignored and in .git when everything is asked for', async () => {
    const it = shop()
    const pattern = { by: 'text', text: 'discount' } as const
    expect(paths(await found(it, '.', { pattern, everything: true }))).toEqual([
      '.git/config',
      'node_modules/dep/index.js',
      'src/cart.ts',
      'src/debug.log',
      'src/pages/draft.md',
    ])
    expect(await read(it.contents.read(it.at('.git/config'), ALL))).toMatchObject({ bytes: 9 })
  })

  it('goes on after the last one told, from the root or below it', async () => {
    const it = shop()
    for (const start of ['.', 'src']) {
      const pattern = { by: 'text', text: 'discount' } as const
      const whole = paths(await found(it, start, { pattern, everything: true }))
      const seen: string[] = []
      let page = await found(it, start, { pattern, everything: true, limit: 1 })
      seen.push(...paths(page))
      while (page.end.kind === 'more') {
        const { after } = page.end
        page = await found(it, start, { pattern, everything: true, limit: 1, after })
        seen.push(...paths(page))
      }
      expect(seen).toEqual(whole)
    }
  })

  it('refuses an expression that is none or too large, and a place to go on from outside the start', async () => {
    const it = shop()
    const { contents, at } = it
    expect(
      await contents.find(at('.'), { pattern: { by: 'regex', regex: '(' }, limit: 1 }),
    ).toEqual({ kind: 'refused', reason: 'not-a-pattern' })
    expect(
      await contents.find(at('.'), { pattern: { by: 'regex', regex: '(.?){1000}Q' }, limit: 1 }),
    ).toEqual({ kind: 'refused', reason: 'pattern-too-large' })
    expect(
      await contents.find(at('src'), { ...ANY, after: { path: 'README.md' as RelativePath } }),
    ).toEqual({ kind: 'refused', reason: 'bad-request' })
    expect(await contents.find(at('.'), { ...ANY, limit: 1_000_000 })).toEqual({
      kind: 'refused',
      reason: 'bad-request',
    })
  })
})
