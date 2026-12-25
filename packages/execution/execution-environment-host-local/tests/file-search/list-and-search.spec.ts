import { execFileSync } from 'node:child_process'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FileSearchPattern } from '@omne-harness/execution-environment-contract'
import {
  TREES,
  chmod,
  directory,
  done,
  join,
  link,
  put,
  reasons,
  request,
  rm,
  searched,
  symlink,
  tokenAt,
} from './trees.ts'

beforeEach(context => context.skip(process.platform === 'win32'))

const NAMES: FileSearchPattern = { by: 'name', glob: '*' }
const WORD: FileSearchPattern = { by: 'text', text: 'needle' }

/** One entry of each kind the platform can meet, beside a plain file that must be found whatever the others are. */
async function troubles() {
  const root = await directory()
  await put(root, {
    'bin.dat': new Uint8Array([110, 0, 1]),
    'closed/below.txt': 'needle',
    'dep/below.txt': 'needle',
    'ignored.txt': 'needle',
    'large.txt': `needle ${'x'.repeat(100)}`,
    'plain.txt': 'needle',
    'secret.txt': 'needle',
    'shared.txt': 'needle',
    '.gitignore': 'ignored.txt\n',
  })
  await symlink('plain.txt', join(root, 'link.txt'))
  await link(join(root, 'shared.txt'), join(await directory(), 'second-name'))
  await chmod(join(root, 'closed'), 0)
  await chmod(join(root, 'secret.txt'), 0)
  return root
}

const EVERY = [
  '.gitignore',
  'bin.dat',
  'closed',
  'dep',
  'ignored.txt',
  'large.txt',
  'link.txt',
  'plain.txt',
  'secret.txt',
  'shared.txt',
]

describe.each(Object.entries(TREES))('a directory %s', (way, tree) => {
  const below = (root: string, paths: readonly string[]) => paths.map(path => join(root, path))

  it('lists every kind of entry, what cannot be read too, and follows no link', async () => {
    const root = await troubles()
    const listed = done(await tree({ scope: { read: root } }).list(await request(root)))
    expect(listed.entries.map(entry => entry.name)).toEqual(EVERY)
    expect(listed.entries.find(entry => entry.name === 'link.txt')).toMatchObject({
      type: 'symlink',
      object: await tokenAt(join(root, 'link.txt')),
    })
    expect(listed).toMatchObject({ skipped: [], directory: { object: await tokenAt(root) } })
    expect(listed.next).toBeUndefined()
  })

  it('finds by name what cannot be read, and tells which directories it did not enter', async () => {
    const root = await troubles()
    const found = await searched(tree({ scope: { read: root } }), root, {
      pattern: NAMES,
      excludeDirectories: ['dep'],
      ignoreFiles: ['.gitignore'],
    })
    expect(found.hits.map(hit => hit.path)).toEqual(
      below(
        root,
        EVERY.filter(name => name !== 'ignored.txt'),
      ),
    )
    expect(reasons(found.skipped, root)).toEqual({
      excluded: ['dep'],
      ignored: ['ignored.txt'],
      link: ['link.txt'],
      unreadable: ['closed'],
    })
    expect(found.end).toEqual({ kind: 'complete' })
  })

  it('finds a line in what can be read, and tells each file it did not read and why', async () => {
    const root = await troubles()
    const trees = tree({ scope: { read: root }, limits: { searchFileBytes: 50 } })
    const found = await searched(trees, root, {
      pattern: WORD,
      excludeDirectories: ['dep'],
      ignoreFiles: ['.gitignore'],
    })
    expect(found.hits).toEqual([
      {
        path: join(root, 'plain.txt'),
        object: await tokenAt(join(root, 'plain.txt')),
        type: 'file',
        line: { number: 1, excerpt: 'needle' },
      },
    ])
    expect(reasons(found.skipped, root)).toEqual({
      binary: ['bin.dat'],
      excluded: ['dep'],
      ignored: ['ignored.txt'],
      link: ['link.txt'],
      shared: ['shared.txt'],
      tooLarge: ['large.txt'],
      unreadable: ['closed', 'secret.txt'],
    })
    expect(found.end).toEqual({ kind: 'complete' })
  })

  it('leaves nothing out that it was not told to, and reads a file of two names where reads are not limited', async () => {
    const root = await troubles()
    const found = await searched(tree(), root, { pattern: WORD })
    expect(found.hits.map(hit => hit.path)).toEqual(
      below(root, ['dep/below.txt', 'ignored.txt', 'large.txt', 'plain.txt', 'shared.txt']),
    )
  })

  it('stays in one directory unless it is asked to go down', async () => {
    const root = await troubles()
    const found = await searched(tree(), root, {
      pattern: { by: 'name', glob: 'b*' },
      recursive: false,
    })
    expect(found.hits.map(hit => hit.path)).toEqual(below(root, ['bin.dat']))
    expect(found.skipped).toEqual([])
  })

  it('counts everything skipped for one reason and names the first twenty', async () => {
    const root = await directory()
    const files = Array.from({ length: 30 }, (_, at) => [
      `${String(at).padStart(2, '0')}.bin`,
      '\0',
    ])
    await put(root, Object.fromEntries(files))
    const { skipped } = await searched(tree(), root, { pattern: WORD })
    expect(skipped).toMatchObject([{ why: 'binary', count: 30 }])
    expect(skipped[0]?.first).toHaveLength(20)
    expect(skipped[0]?.first[0]).toBe(join(root, '00.bin'))
  })

  it.each([
    [1, 'the entries'],
    [3, 'the entries'],
  ])('stops after %i entries where it can go on, and gets to the end that way', async most => {
    const root = await troubles()
    const trees = tree({ scope: { read: root }, limits: { searchEntryBudget: most } })
    const all: string[] = []
    let after = undefined
    for (let calls = 0; ; calls++) {
      expect(calls).toBeLessThan(20)
      const found = await searched(trees, root, { pattern: NAMES, ...(after && { after }) })
      expect(found.hits.length).toBeLessThanOrEqual(most)
      all.push(...found.hits.map(hit => hit.path))
      if (found.end.kind === 'complete') break
      expect(found.end.stopped).toBe('entries')
      after = found.end.after
    }
    expect(all).toEqual(below(root, [...EVERY.slice(0, 4), 'dep/below.txt', ...EVERY.slice(4)]))
  })

  it('does not enter a directory it may not by being told to go on inside it', async () => {
    const root = await troubles()
    const trees = tree()
    const asked = { pattern: WORD, excludeDirectories: ['dep'], after: { path: 'dep/a' } }
    expect((await searched(trees, root, asked)).hits.map(hit => hit.path)).not.toContain(
      join(root, 'dep/below.txt'),
    )
  })

  it('goes on past an entry that went away, and into a directory put where it stopped', async () => {
    const root = await directory()
    await put(root, { a: 'needle', b: 'needle', 'c/d': 'needle', e: 'needle' })
    const first = await searched(tree(), root, { pattern: WORD, limit: 2 })
    expect(first.end).toEqual({ kind: 'more', after: { path: 'b' }, stopped: 'hits' })
    await rm(join(root, 'b'))
    await put(root, { a2: 'needle', 'b/new': 'needle' })
    const after = { path: 'b' }
    const rest = await searched(tree(), root, { pattern: WORD, after })
    expect(rest.hits.map(hit => hit.path)).toEqual(below(root, ['b/new', 'c/d', 'e']))
  })

  it('goes on inside a file whose lines fill a page', async () => {
    const root = await directory()
    await put(root, { 'a.txt': 'needle 1\nnone\nneedle 3\r\nneedle 4\n', 'b.txt': 'needle' })
    const lines = async (after?: { path: string; line?: number }) => {
      const found = await searched(tree(), root, {
        pattern: WORD,
        limit: 2,
        ...(after && { after }),
      })
      return [found.hits.map(hit => hit.line), found.end]
    }
    expect(await lines()).toEqual([
      [
        { number: 1, excerpt: 'needle 1' },
        { number: 3, excerpt: 'needle 3' },
      ],
      { kind: 'more', after: { path: 'a.txt', line: 3 }, stopped: 'hits' },
    ])
    expect(await lines({ path: 'a.txt', line: 3 })).toEqual([
      [
        { number: 4, excerpt: 'needle 4' },
        { number: 1, excerpt: 'needle' },
      ],
      { kind: 'complete' },
    ])
  })

  it('shows a piece of a long line around the match', async () => {
    const root = await directory()
    await put(root, { 'a.txt': `${'😀'.repeat(300)}needle${'y'.repeat(600)}` })
    const found = await searched(tree(), root, { pattern: WORD })
    const excerpt = found.hits[0]?.line?.excerpt ?? ''
    expect(excerpt).toContain('needle')
    expect(excerpt.length).toBeLessThanOrEqual(240)
    expect(excerpt.isWellFormed()).toBe(true)
  })

  it('takes a text as it is written, an expression by RE2, and either with the case or without', async () => {
    const root = await directory()
    await put(root, { 'a.txt': 'a.c\nabc\nA.C' })
    const numbers = async (pattern: FileSearchPattern, ignoreCase = false) =>
      (await searched(tree(), root, { pattern, ignoreCase })).hits.map(hit => hit.line?.number)
    expect(await numbers({ by: 'text', text: 'a.c' })).toEqual([1])
    expect(await numbers({ by: 'text', text: 'a.c' }, true)).toEqual([1, 3])
    expect(await numbers({ by: 'regex', regex: '^a.c$' })).toEqual([1, 2])
    expect(await numbers({ by: 'regex', regex: '^a.c$' }, true)).toEqual([1, 2, 3])
  })

  it('finds a text in a line of any length, and by an expression leaves such a line out and tells', async () => {
    const root = await directory()
    await put(root, { 'a.min.js': `${'xy '.repeat(100_000)}Needle\nneedle`, 'b.js': 'needle' })
    const numbers = async (pattern: FileSearchPattern, ignoreCase: boolean) => {
      const found = await searched(tree(), root, { pattern, ignoreCase })
      expect(found.end).toEqual({ kind: 'complete' })
      const lines = found.hits.map(hit => hit.line?.number)
      return { lines, skipped: reasons(found.skipped, root) }
    }
    expect(await numbers(WORD, true)).toEqual({ lines: [1, 2, 1], skipped: {} })
    expect(await numbers({ by: 'regex', regex: 'need+le' }, true)).toEqual({
      lines: [2, 1],
      skipped: { longLine: ['a.min.js'] },
    })
  })

  it('finds by what a person typed: as it stands in a name, and as a glob too when it has a star', async () => {
    const root = await directory()
    const names = ['[slug].tsx', '[id]/page.tsx', 'a{b.txt', 'what?.md', 'a*b', 'sub/Slug.ts']
    await put(root, Object.fromEntries(names.map(name => [name, ''])))
    const typed = async (part: string) =>
      (await searched(tree(), root, { pattern: { by: 'part', part }, ignoreCase: true })).hits.map(
        hit => hit.path.slice(root.length + 1),
      )
    expect(await typed('slug')).toEqual(['[slug].tsx', 'sub/Slug.ts'])
    expect(await typed('[slug')).toEqual(['[slug].tsx'])
    expect(await typed('[id]')).toEqual(['[id]'])
    expect(await typed('a{b')).toEqual(['a{b.txt'])
    expect(await typed('what?')).toEqual(['what?.md'])
    expect(await typed('a*b')).toEqual(['a*b'])
    expect(await typed('*.ts*')).toEqual(['[id]/page.tsx', '[slug].tsx', 'sub/Slug.ts'])
    expect(await typed('[s*')).toEqual(['[slug].tsx'])
    expect(await typed('*[SLUG].tsx')).toEqual(['[slug].tsx'])
    expect(await typed('a{b*')).toEqual(['a{b.txt'])
    expect(await typed('wh*t?.*')).toEqual(['what?.md'])
    expect(await typed('*b*b*')).toEqual([])
    expect(await typed('[id]/*')).toEqual(['[id]/page.tsx'])
    expect(await typed('sub/s')).toEqual(['sub/Slug.ts'])
  })

  it('refuses an expression that is too large once its counts are written out, and says that it is', async () => {
    const root = await directory()
    await put(root, { 'a.txt': 'export const total = 1' })
    const at = { ...(await request(root)), recursive: true }
    const search = (regex: string, trees = tree()) =>
      trees.search({ ...at, pattern: { by: 'regex', regex } })
    const tooLarge = { kind: 'rejected', reason: 'invalidInput', pattern: 'tooLarge' }
    expect(await search('(.?){1000}[QZ]')).toMatchObject(tooLarge)
    expect(await search('total|'.repeat(100))).toMatchObject(tooLarge)
    expect(await search('(')).toMatchObject({ ...tooLarge, pattern: 'invalid' })
    const wider = { searchExpressionLength: 1000, searchExpressionSize: 5000 }
    expect(await search('(.?){1000}[QZ]', tree({ limits: wider }))).toMatchObject({ kind: 'done' })
    expect(await search('total|'.repeat(100), tree({ limits: wider }))).toMatchObject({
      kind: 'done',
    })
  })

  it('answers an expression that would run for ever elsewhere', async () => {
    const root = await directory()
    await put(root, { 'a.txt': 'a'.repeat(30_000) })
    const pattern = { by: 'regex', regex: '(a+)+$ ' } as const
    expect(await searched(tree(), root, { pattern })).toMatchObject({
      skipped: [],
      end: { kind: 'complete' },
    })
  })

  it('refuses a request that means nothing, and a start that is no directory', async () => {
    const root = await directory()
    await put(root, { 'a.txt': 'x' })
    const trees = tree({ limits: { listPageLimit: 5 } })
    const at = await request(root)
    const invalid = { kind: 'rejected', reason: 'invalidInput' }
    for (const pattern of [
      { by: 'name', glob: '' },
      { by: 'part', part: '' },
      { by: 'name', glob: '[a' },
      { by: 'name', glob: '{a,b' },
      { by: 'text', text: '' },
      { by: 'text', text: 'a\nb' },
      { by: 'regex', regex: '' },
      { by: 'regex', regex: '(' },
      { by: 'regex', regex: '(?=a)' },
    ] as const)
      expect(
        await trees.search({ ...at, pattern, recursive: true }),
        JSON.stringify(pattern),
      ).toEqual({ ...invalid, requestId: at.requestId, pattern: 'invalid' })
    for (const window of [
      { limit: 0 },
      { limit: 6 },
      { limit: 1.5 },
      { after: { path: '' } },
      { after: { path: 'a//b' } },
      { after: { path: '../a' } },
      { after: { path: 'a', line: 0 } },
    ])
      expect(
        await trees.search({ ...at, pattern: NAMES, recursive: true, ...window }),
        JSON.stringify(window),
      ).toEqual({ ...invalid, requestId: at.requestId })
    for (const window of [
      { limit: 0 },
      { limit: 6 },
      { after: '' },
      { after: '..' },
      { after: 'a/b' },
    ])
      expect(await trees.list({ ...at, ...window }), JSON.stringify(window)).toMatchObject(invalid)

    const file = await request(join(root, 'a.txt'))
    const asked = { pattern: NAMES, recursive: true }
    expect(await trees.list(file)).toMatchObject({ kind: 'rejected', reason: 'unsupported' })
    expect(await trees.search({ ...file, ...asked })).toMatchObject({
      kind: 'rejected',
      reason: 'unsupported',
    })
    for (const [path, reason] of [
      ['none', 'notFound'],
      ['a.txt/below', 'notDirectory'],
    ] as const) {
      const nowhere = { ...file, path: `${root}/${path}` }
      expect(await trees.list(nowhere), path).toMatchObject({ kind: 'rejected', reason })
      expect(await trees.search({ ...nowhere, ...asked }), path).toMatchObject({
        kind: 'rejected',
        reason,
      })
    }
    const other = { ...at, named: await tokenAt(join(root, 'a.txt')) }
    expect(await trees.list(other)).toMatchObject({ kind: 'rejected', reason: 'conflict' })
    expect(await trees.search({ ...other, ...asked })).toMatchObject({
      kind: 'rejected',
      reason: 'conflict',
    })
  })

  it('reads what lies below a root that the scope gives by a link', async () => {
    const root = await directory()
    await put(root, { 'in/a': 'needle' })
    await symlink(join(root, 'in'), join(root, 'via'))
    const scope = { read: join(root, 'via') }
    const inside = join(root, 'in')
    const found = await searched(tree({ scope }), inside, { pattern: WORD })
    expect(found).toMatchObject({ hits: [{ path: join(inside, 'a') }], skipped: [] })
    const listed = done(await tree({ scope }).list(await request(inside)))
    expect(listed).toMatchObject({ entries: [{ name: 'a' }], skipped: [] })
  })

  it('tells of names that are not UTF-8 where the system gives them', async context => {
    context.skip(way !== 'by descriptors', 'a native helper leaves such names out without telling')
    context.skip(process.platform === 'darwin', 'no volume of macOS takes such a name')
    const root = await directory()
    await put(root, { a: 'needle', b: 'needle', c: 'needle' })
    execFileSync('bash', ['-c', `touch "$1"/$'bad\\xff'`, '-', root])
    const bad = { nameNotUtf8: ['bad\uFFFD'] }
    const page = done(await tree().list({ ...(await request(root)), limit: 1 }))
    expect(page).toMatchObject({ entries: [{ name: 'a' }], next: 'a' })
    expect(reasons(page.skipped, root)).toEqual(bad)
    const rest = done(await tree().list({ ...(await request(root)), after: 'a' }))
    expect(rest).toMatchObject({ entries: [{ name: 'b' }, { name: 'c' }], skipped: [] })
    expect(reasons((await searched(tree(), root, { pattern: WORD })).skipped, root)).toEqual(bad)
  })
})
