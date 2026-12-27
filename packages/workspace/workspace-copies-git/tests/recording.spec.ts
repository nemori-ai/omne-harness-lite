import {
  chmod,
  link,
  mkdir,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
  stat,
  readdir,
} from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { done, git, put, shop, treeOf, world, type World } from './repositories.ts'

let here: World
beforeEach(async () => {
  here = await world()
})
afterEach(() => here.clear())

const paths = async (checkpoint: Awaited<ReturnType<World['record']>>['checkpoint']) => {
  const empty = done(await here.checkpoints.compose({ into: checkpoint, files: [], line: 'x' }))
  expect(empty.checkpoint).toBe(checkpoint)
  const nothing = join(here.base, 'nothing')
  await mkdir(nothing, { recursive: true })
  const from = (await here.record(nothing, 'x')).checkpoint
  const { changes } = done(await here.checkpoints.compare(from, checkpoint))
  return changes.map(({ path }) => path)
}

describe('a checkpoint', () => {
  it('has what is not committed and what git does not know, and nothing that is ignored', async () => {
    await shop(here)
    await put(here.source, {
      '.omne.local/secret': 'mine\n',
      'src/.omne.local/x': 'a name like it\n',
    })
    const { checkpoint, repositoriesLeftOut } = await here.record(
      here.source,
      'source',
      'working-copy',
    )
    expect(repositoriesLeftOut).toEqual([])
    expect(await paths(checkpoint)).toEqual([
      '.gitignore',
      'kept.log',
      'notes.md',
      'run.sh',
      'src/.omne.local/x',
      'src/cart.ts',
      'src/price.ts',
    ])
    expect(await here.text(checkpoint, 'src/cart.ts')).toMatch(/^one, not committed/u)
  })

  it('leaves out what belongs to the machine where the project ignores it too', async () => {
    await shop(here)
    await put(here.source, { '.gitignore': '.omne.local\n*.log\n', '.omne.local/secret': 'x\n' })
    for (const as of ['plain', 'working-copy'] as const) {
      const { checkpoint } = await here.record(here.source, 'source', as)
      expect((await paths(checkpoint)).filter(path => path.startsWith('.omne'))).toEqual([])
    }
  })

  it('is the same one for the same content, whoever records it and whenever', async () => {
    await put(here.source, { a: '1\n', 'b/c': '2\n' })
    const first = await here.record()
    expect(await here.record()).toEqual(first)
    const twin = join(here.base, 'twin')
    await put(twin, { 'b/c': '2\n', a: '1\n' })
    expect((await here.record(twin, 'another')).checkpoint).toBe(first.checkpoint)
    await put(here.source, { a: 'other\n' })
    expect((await here.record()).checkpoint).not.toBe(first.checkpoint)
    await put(here.source, { a: '1\n' })
    expect((await here.record()).checkpoint).toBe(first.checkpoint)
  })

  it('sees a file written again at once with as many bytes, and one whose times were set back', async () => {
    await put(here.source, { a: '0000', b: '0000' })
    const seen = new Set([(await here.record()).checkpoint])
    for (let at = 1; at <= 25; at += 1) {
      await put(here.source, { a: String(at).padStart(4, '0') })
      seen.add((await here.record()).checkpoint)
    }
    expect(seen.size).toBe(26)
    const { atime, mtime } = await stat(join(here.source, 'b'))
    await put(here.source, { b: '1111' })
    await utimes(join(here.source, 'b'), atime, mtime)
    seen.add((await here.record()).checkpoint)
    expect(seen.size).toBe(27)
  })

  it('leaves the repository of the user as it is', async () => {
    await shop(here)
    await git(here.source, 'add', 'notes.md')
    const before = await treeOf(here.source, () => false)
    await here.record(here.source, 'source', 'working-copy')
    await put(here.source, { 'src/price.ts': 'changed\n' })
    await here.record(here.source, 'source', 'working-copy')
    await put(here.source, { 'src/price.ts': 'price\n' })
    expect(await treeOf(here.source, () => false)).toEqual(before)
  })

  it('goes by what the repository of the user ignores for itself', async () => {
    await shop(here)
    await put(here.source, { '.git/info/exclude': 'notes.md\n' })
    const { checkpoint } = await here.record(here.source, 'source', 'working-copy')
    expect(await paths(checkpoint)).not.toContain('notes.md')
  })

  it('keeps every byte, whatever the attributes say', async () => {
    const files = {
      '.gitattributes':
        '* text=auto eol=crlf\n*.c ident\n*.u working-tree-encoding=UTF-16LE\n*.l filter=lfs diff=lfs merge=lfs -text\n',
      'mixed.txt': 'a\r\nb\nc\r\n',
      'x.c': '/* $Id: abc $ */\n',
      'y.u': new Uint8Array([104, 0, 105, 0]),
      'z.l': 'large\n',
      bin: new Uint8Array([0, 1, 2, 255, 13, 10]),
      empty: '',
    }
    await put(here.source, files)
    const { checkpoint } = await here.record()
    for (const [path, content] of Object.entries(files)) {
      const read = done(await here.checkpoints.read(checkpoint, path as never, 1_000))
      expect(read).toEqual({
        kind: 'file',
        bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content,
        isExecutable: false,
      })
    }
  })

  it.skipIf(process.platform === 'win32')(
    'has links as links and programs as programs, and no other permission',
    async () => {
      await put(here.source, { a: '1\n', run: '2\n', fixed: '3\n', one: '4\n' })
      await chmod(join(here.source, 'run'), 0o750)
      await chmod(join(here.source, 'fixed'), 0o444)
      await link(join(here.source, 'one'), join(here.source, 'two'))
      await symlink('../elsewhere', join(here.source, 'out'))
      await symlink('.', join(here.source, 'loop'))
      execFileSync('mkfifo', [join(here.source, 'pipe')])
      const { checkpoint } = await here.record()
      expect(await paths(checkpoint)).toEqual(['a', 'fixed', 'loop', 'one', 'out', 'run', 'two'])
      const read = (path: string) => here.checkpoints.read(checkpoint, path as never, 100)
      expect(await read('out')).toEqual({ kind: 'link', to: '../elsewhere' })
      expect(await read('run')).toMatchObject({ isExecutable: true })
      expect(await read('fixed')).toMatchObject({ kind: 'file', isExecutable: false })
      await chmod(join(here.source, 'run'), 0o640)
      expect((await here.record()).checkpoint).not.toBe(checkpoint)
    },
  )

  it('takes names with spaces, line ends, quotes and other scripts', async () => {
    const names = [
      '运费 说明.md',
      'a"b',
      ' lead',
      ':(top)x',
      '-x',
      ...(process.platform === 'win32' ? [] : ['two\nlines', 'back\\slash', 'tab\there']),
    ]
    await put(here.source, Object.fromEntries(names.map(name => [name, name])))
    const { checkpoint } = await here.record()
    for (const name of names) expect(await here.text(checkpoint, name)).toBe(name)
  })

  it('answers with the name when a file cannot be read, and records again when it can', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    await put(here.source, { a: '1\n', shut: '2\n' })
    await chmod(join(here.source, 'shut'), 0)
    const answer = await here.checkpoints.record({ directory: here.source, as: 'plain', line: 's' })
    expect(answer).toMatchObject({ kind: 'unavailable' })
    expect(JSON.stringify(answer)).toContain('shut')
    await chmod(join(here.source, 'shut'), 0o600)
    expect(await here.text((await here.record()).checkpoint, 'shut')).toBe('2\n')
  })

  it('answers that the directory is not there', async () => {
    const answer = await here.checkpoints.record({
      directory: join(here.base, 'gone'),
      as: 'plain',
      line: 's',
    })
    expect(answer).toMatchObject({ kind: 'unavailable' })
  })
})

describe('other repositories in the directory', () => {
  const nest = async (path: string, hasCommit: boolean) => {
    const at = join(here.source, path)
    await put(at, { inside: 'x\n' })
    await git(at, 'init', '--quiet')
    if (!hasCommit) return
    await git(at, 'add', '-A')
    await git(at, 'commit', '--quiet', '-m', 'one')
  }

  it('are named, and a plain directory with one is not recorded', async () => {
    await put(here.source, { a: '1\n' })
    await nest('tools/one', true)
    await nest('two', false)
    expect(
      await here.checkpoints.record({ directory: here.source, as: 'plain', line: 's' }),
    ).toEqual({
      kind: 'unsupported',
      reason: 'other-repositories: tools/one, two',
    })
  })

  it('are left out of the checkpoint of a working copy, submodules among them', async () => {
    await shop(here)
    const library = join(here.base, 'library')
    await put(library, { lib: 'x\n' })
    await git(library, 'init', '--quiet')
    await git(library, 'add', '-A')
    await git(library, 'commit', '--quiet', '-m', 'one')
    await git(
      here.source,
      '-c',
      'protocol.file.allow=always',
      'submodule',
      '--quiet',
      'add',
      library,
      'lib',
    )
    await nest('fresh', false)
    await nest('fresher', false)
    for (const _ of [1, 2]) {
      const { checkpoint, repositoriesLeftOut } = await here.record(
        here.source,
        'source',
        'working-copy',
      )
      expect(repositoriesLeftOut).toEqual(['fresh', 'fresher', 'lib'])
      const recorded = await paths(checkpoint)
      expect(recorded).toContain('.gitmodules')
      expect(recorded.filter(path => /^(?:lib|fresh)/u.test(path))).toEqual([])
    }
  })
})

describe('what is kept of the last time only saves time', () => {
  it('a broken index is made anew', async () => {
    await put(here.source, { a: '1\n' })
    const first = await here.record()
    const kept = join(here.base, 'kept')
    const [store] = (await readdir(kept)).filter(name => name !== 'home')
    const indexes = join(kept, store!, 'indexes')
    for (const name of await readdir(indexes)) await writeFile(join(indexes, name), '')
    expect(await here.record()).toEqual(first)
    expect(await readdir(join(kept, store!))).toEqual(
      expect.not.arrayContaining([expect.stringMatching(/^(?:scratch|making)/u)]),
    )
  })

  it('several at once all come to the same', async () => {
    await put(
      here.source,
      Object.fromEntries(Array.from({ length: 50 }, (_, at) => [`f${at}`, `${at}`])),
    )
    const all = await Promise.all(Array.from({ length: 6 }, () => here.record()))
    expect(new Set(all.map(({ checkpoint }) => checkpoint)).size).toBe(1)
  })

  it('stops when it is told to', async () => {
    await put(here.source, { a: '1\n' })
    const answer = await here.checkpoints.record(
      { directory: here.source, as: 'plain', line: 's' },
      AbortSignal.abort(),
    )
    expect(answer).toMatchObject({ kind: 'unavailable' })
  })
})

it('a directory in place of a file, and a name written in another case, are followed as the disk has them', async () => {
  await put(here.source, { thing: '1\n', Name: 'n\n' })
  await here.record()
  await rm(join(here.source, 'thing'))
  await put(here.source, { 'thing/inside': '2\n' })
  await rename(join(here.source, 'Name'), join(here.source, 'name'))
  await put(here.source, { name: 'changed\n' })
  const { checkpoint } = await here.record()
  const recorded = await paths(checkpoint)
  expect(recorded).toHaveLength(2)
  expect(recorded).toContain('thing/inside')
  const [name] = recorded.filter(path => path.toLowerCase() === 'name')
  expect(await here.text(checkpoint, name!)).toBe('changed\n')
})

it.each(['plain', 'working-copy'] as const)(
  'tells of a name that is only spelled otherwise now, of a file and of a directory: %s',
  async as => {
    await shop(here)
    await put(here.source, { 'README.md': 'read\nme\n', 'Lib/one.ts': 'one\n' })
    await git(here.source, 'add', '-A')
    const before = (await here.record(here.source, 'source', as)).checkpoint
    await rename(join(here.source, 'README.md'), join(here.source, 'Readme.md'))
    await rename(join(here.source, 'Lib'), join(here.source, 'lib'))
    const again = { directory: here.source, as, line: 'source', beside: before } as const
    const { checkpoint, ignoredSince } = done(await here.checkpoints.record(again))
    expect(ignoredSince).toEqual([])
    const { changes } = done(await here.checkpoints.compare(before, checkpoint))
    expect(changes).toMatchObject([
      { kind: 'renamed', from: 'README.md', path: 'Readme.md' },
      { kind: 'renamed', from: 'Lib/one.ts', path: 'lib/one.ts' },
    ])
    expect(done(await here.checkpoints.record(again)).checkpoint).toBe(checkpoint)
  },
)
