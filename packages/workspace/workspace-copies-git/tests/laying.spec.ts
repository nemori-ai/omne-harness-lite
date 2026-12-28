import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CheckpointId } from '@omne-harness/workspace-contract'
import { done, git, put, shop, treeOf, world, type World } from './repositories.ts'

let here: World
beforeEach(async () => {
  here = await world()
})
afterEach(() => here.clear())

const lay = async (checkpoint: CheckpointId, name: string, of: string | null = null) => {
  const directory = here.copyAt(name)
  return { directory, laid: done(await here.checkpoints.lay({ checkpoint, directory, of })) }
}
const worktrees = async () =>
  (await git(here.source, 'worktree', 'list', '--porcelain'))
    .split('\n')
    .filter(line => line.startsWith('worktree '))
    .map(line => line.slice(9))
const recordShop = async () => {
  await shop(here)
  return (await here.record(here.source, 'source', 'working-copy')).checkpoint
}

describe('a copy of a plain directory', () => {
  it('has the same files byte for byte, and recorded again is the same checkpoint', async () => {
    await put(here.source, {
      '.gitattributes': '* text eol=crlf\n',
      'mixed.txt': 'a\r\nb\n',
      '运费/说明.md': 'x\n',
      '.gitignore': 'left\n',
      left: 'out\n',
    })
    await put(here.source, { run: '#!/bin/sh\n' })
    if (process.platform !== 'win32') {
      await chmod(join(here.source, 'run'), 0o755)
      await symlink('mixed.txt', join(here.source, 'link'))
    }
    const { checkpoint } = await here.record()
    const { directory, laid } = await lay(checkpoint, 'one')
    expect(laid).toEqual({ kind: 'laid', commit: null })
    expect(await treeOf(directory)).toEqual(await treeOf(here.source, path => path === 'left'))
    expect((await here.record(directory, 'copy')).checkpoint).toBe(checkpoint)
    await put(directory, { 'mixed.txt': 'a\r\nB\n' })
    expect((await here.record(directory, 'copy')).checkpoint).not.toBe(checkpoint)
  })

  it('is made only where nothing is, and only where the copies are', async () => {
    await put(here.source, { a: '1\n' })
    const { checkpoint } = await here.record()
    await put(here.copyAt('taken'), { mine: 'x\n' })
    expect((await lay(checkpoint, 'taken')).laid).toEqual({ kind: 'occupied' })
    expect(await treeOf(here.copyAt('taken'))).toHaveProperty('mine')
    await mkdir(here.copyAt('empty'), { recursive: true })
    expect((await lay(checkpoint, 'empty')).laid.kind).toBe('laid')

    const elsewhere = join(here.base, 'elsewhere')
    await mkdir(elsewhere)
    await symlink(elsewhere, join(here.base, 'copies', 'through'))
    for (const directory of [
      elsewhere,
      join(here.base, 'copies'),
      join(here.base, 'copies', 'x'),
      join(here.base, 'copies', 'x', 'y', 'z'),
      join(here.base, 'copies', '..', 'elsewhere', 'x'),
      join(here.base, 'copies', 'through', 'x'),
    ]) {
      expect(await here.checkpoints.lay({ checkpoint, directory, of: null })).toMatchObject({
        kind: 'unsupported',
      })
      expect(await here.checkpoints.takeDown(directory)).toMatchObject({ kind: 'unsupported' })
    }
    expect(await readdir(elsewhere)).toEqual([])
  })

  it('is not made where two of its names are one on the disk', async () => {
    await put(here.source, { a: '1\n' })
    const { checkpoint } = await here.record()
    const both = done(
      await here.checkpoints.compose({
        into: checkpoint,
        files: [
          { kind: 'content', path: 'A' as never, bytes: new Uint8Array([1]), isExecutable: false },
        ],
        line: 'both',
      }),
    )
    const directory = here.copyAt('both')
    const answer = await here.checkpoints.lay({ checkpoint: both.checkpoint, directory, of: null })
    if (process.platform === 'linux') expect(answer.kind).toBe('laid')
    else expect(answer).toEqual({ kind: 'unsupported', reason: 'same-name-on-disk: A, a' })
  })
})

describe('a copy of a working copy', () => {
  it('is one of the same repository: what is not committed there is not committed here', async () => {
    const checkpoint = await recordShop()
    const before = await treeOf(here.source, () => false)
    const refs = await git(here.source, 'for-each-ref')
    const { directory, laid } = await lay(checkpoint, 'one', here.source)
    expect(laid).toEqual({ kind: 'laid', commit: await git(here.source, 'rev-parse', 'HEAD') })
    expect(await git(directory, 'status', '--porcelain')).toBe(
      await git(here.source, 'status', '--porcelain'),
    )
    expect(await git(directory, 'log', '--format=%s')).toBe('start')
    expect(await git(directory, 'branch', '--show-current')).toBe('')
    expect(await treeOf(directory)).toEqual(
      await treeOf(here.source, path => ['.git', 'node_modules', 'app.log'].includes(path)),
    )
    expect(await git(here.source, 'for-each-ref')).toBe(refs)
    const after = await treeOf(here.source, path => path === '.git/worktrees')
    expect(after).toEqual(before)
  })

  it('several are laid at once, each registered, and taken down each without the others', async () => {
    const checkpoint = await recordShop()
    const all = await Promise.all(['a', 'b', 'c'].map(name => lay(checkpoint, name, here.source)))
    expect((await worktrees()).toSorted()).toEqual(
      [here.source, ...all.map(({ directory }) => directory)].toSorted(),
    )
    expect(await here.checkpoints.takeDown(all[1]!.directory)).toEqual({
      kind: 'taken-down',
      registration: 'none',
    })
    expect(await worktrees()).toHaveLength(3)
    expect(await readdir(join(here.base, 'copies'))).toEqual(['a', 'c'])
    expect(await git(all[0]!.directory, 'log', '--format=%s')).toBe('start')
  })

  it('outlives what a person does with git in the source', async () => {
    const checkpoint = await recordShop()
    const { directory } = await lay(checkpoint, 'one', here.source)
    await git(directory, 'commit', '--quiet', '-am', 'in the copy')
    const commit = await git(directory, 'rev-parse', 'HEAD')
    const { source } = here
    await git(source, 'stash', '--quiet', '--include-untracked')
    await git(source, 'switch', '--quiet', '-c', 'side')
    await put(source, { new: 'x\n' })
    await git(source, 'add', '-A')
    await git(source, 'commit', '--quiet', '--amend', '-m', 'written again')
    await git(source, 'branch', '-D', 'main')
    await git(source, 'reflog', 'expire', '--expire=now', '--all')
    // Its directory is away for a while: without the lock the registration would go, and the commit with it.
    await rename(directory, `${directory}-away`)
    await git(source, 'worktree', 'prune', '--expire=now')
    await rename(`${directory}-away`, directory)
    await git(source, 'gc', '--quiet', '--prune=now')
    expect(await git(directory, 'cat-file', '-t', commit)).toBe('commit')
    expect(await git(directory, 'status', '--porcelain')).toBe('?? notes.md')
    expect(await here.text(checkpoint, 'src/cart.ts')).toMatch(/^one/u)
  })

  it('has its submodules as empty directories, and says nothing of them is changed but that', async () => {
    await shop(here)
    const library = join(here.base, 'library')
    await put(library, { lib: 'x\n' })
    await git(library, 'init', '--quiet')
    await git(library, 'add', '-A')
    await git(library, 'commit', '--quiet', '-m', 'one')
    const allowed = ['-c', 'protocol.file.allow=always']
    await git(here.source, ...allowed, 'submodule', '--quiet', 'add', library, 'lib')
    await git(here.source, 'commit', '--quiet', '-am', 'lib')
    const { checkpoint } = await here.record(here.source, 'source', 'working-copy')
    const { directory } = await lay(checkpoint, 'one', here.source)
    expect(await readdir(join(directory, 'lib'))).toEqual([])
    expect(await git(directory, 'status', '--porcelain')).toBe(
      await git(here.source, 'status', '--porcelain'),
    )
    expect(await here.checkpoints.takeDown(directory)).toMatchObject({ registration: 'none' })
  })

  it('does not call deleted what a sparse checkout leaves out', async () => {
    await shop(here)
    await git(here.source, 'commit', '--quiet', '-am', 'all')
    await git(here.source, 'sparse-checkout', 'set', '--no-cone', '/*', '!/src/price.ts')
    const { checkpoint } = await here.record(here.source, 'source', 'working-copy')
    const { directory } = await lay(checkpoint, 'one', here.source)
    expect(await git(directory, 'status', '--porcelain')).toBe(
      await git(here.source, 'status', '--porcelain'),
    )
  })

  it('is not made of a repository without a commit, and leaves nothing', async () => {
    await put(here.source, { a: '1\n' })
    await git(here.source, 'init', '--quiet')
    const { checkpoint } = await here.record(here.source, 'source', 'working-copy')
    const directory = here.copyAt('one')
    expect(await here.checkpoints.lay({ checkpoint, directory, of: here.source })).toEqual({
      kind: 'unsupported',
      reason: 'no-commit-yet',
    })
    expect(await readdir(join(here.base, 'copies'))).toEqual([])
    expect(await worktrees()).toEqual([here.source])
  })
})

describe('the registration in the repository of the user', () => {
  it('is given back once the source is there again', async () => {
    const checkpoint = await recordShop()
    const { directory } = await lay(checkpoint, 'one', here.source)
    const away = join(here.base, 'moved')
    await rename(here.source, away)
    for (const _ of [1, 2])
      expect(await here.checkpoints.takeDown(directory)).toEqual({
        kind: 'taken-down',
        registration: 'held',
      })
    await mkdir(here.source)
    await git(here.source, 'init', '--quiet')
    expect(await here.checkpoints.takeDown(directory)).toMatchObject({ registration: 'held' })
    await rm(here.source, { recursive: true })
    await rename(away, here.source)
    expect(await here.checkpoints.takeDown(directory)).toMatchObject({ registration: 'none' })
    expect(await worktrees()).toEqual([here.source])
  })

  it('may be gone already, or left by a laying that was stopped', async () => {
    const checkpoint = await recordShop()
    const { directory } = await lay(checkpoint, 'one', here.source)
    await git(here.source, 'worktree', 'remove', '--force', '--force', directory)
    expect(await here.checkpoints.takeDown(directory)).toMatchObject({ registration: 'none' })

    const again = await lay(checkpoint, 'one', here.source)
    await rm(join(directory, '.git'))
    await rm(join(directory, 'src'), { recursive: true })
    expect((await here.checkpoints.lay({ checkpoint, directory, of: here.source })).kind).toBe(
      'occupied',
    )
    expect(await here.checkpoints.takeDown(again.directory)).toMatchObject({ registration: 'none' })
    expect(await worktrees()).toEqual([here.source])
    expect((await lay(checkpoint, 'one', here.source)).laid.kind).toBe('laid')
  })

  it('is asked for no more than once: taking down what is not there is done', async () => {
    await put(here.source, { a: '1\n' })
    await here.record()
    expect(await here.checkpoints.takeDown(here.copyAt('never'))).toEqual({
      kind: 'taken-down',
      registration: 'none',
    })
  })
})

it('a copy that was stopped midway does not stand in for a whole one', async () => {
  await put(here.source, { a: '1\n' })
  const { checkpoint } = await here.record()
  const directory = here.copyAt('one')
  await mkdir(dirname(directory), { recursive: true })
  await writeFile(directory, 'a file is in the way')
  expect((await here.checkpoints.lay({ checkpoint, directory, of: null })).kind).toBe('unavailable')
})

it.skipIf(process.platform === 'win32')(
  'copies laid at once are registered one after another: git fails on a registration that is half written',
  async () => {
    const program = join(here.base, 'git')
    const said = join(here.base, 'said')
    await writeFile(
      program,
      `#!/bin/sh
case " $* " in
  *" worktree "*) echo in >>'${said}'; sleep 0.1; git "$@"; code=$?; echo out >>'${said}'; exit $code ;;
  *) exec git "$@" ;;
esac
`,
    )
    await chmod(program, 0o755)
    const checkpoint = await recordShop()
    const slow = await world({ git: program })
    try {
      await shop(slow)
      const { checkpoint: same } = await slow.record(slow.source, 'source', 'working-copy')
      expect(same).toBe(checkpoint)
      const all = ['one', 'two', 'three'].map(name => slow.copyAt(name))
      const laid = all.map(directory =>
        slow.checkpoints.lay({ checkpoint, directory, of: slow.source }),
      )
      expect((await Promise.all(laid)).map(({ kind }) => kind)).toEqual(['laid', 'laid', 'laid'])
      await Promise.all(all.map(directory => slow.checkpoints.takeDown(directory)))
      const turns = (await readFile(said, 'utf8')).trim().split('\n')
      expect(turns).toEqual(turns.map((_, index) => (index % 2 === 0 ? 'in' : 'out')))
      expect(turns.length).toBe(6)
    } finally {
      await slow.clear()
    }
  },
)

describe('two that lay one out for the same place at once', () => {
  const laidBeside = async (checkpoint: CheckpointId, directory: string, token: string) => {
    const beside = here.checkpoints.besideOf(directory, token)
    done(await here.checkpoints.lay({ checkpoint, directory: beside, of: here.source }))
    return beside
  }

  it('leave one working copy, that of whoever was there last, and none once it is taken down', async () => {
    const checkpoint = await recordShop()
    const directory = here.copyAt('fee')
    const [first, second] = [
      await laidBeside(checkpoint, directory, 'one'),
      await laidBeside(checkpoint, directory, 'two'),
    ]
    done(await here.checkpoints.moveIn({ beside: first, directory }))
    const seen = { ...done(await here.checkpoints.standingAt(directory)), beside: [] }
    const comes = async () => {
      while (done(await here.checkpoints.moveIn({ beside: second, directory })).kind !== 'moved');
    }
    await Promise.all([comes(), here.checkpoints.takeDown(directory, seen)])
    expect(await worktrees()).toHaveLength(2)
    expect((await git(directory, 'rev-parse', '--show-toplevel')).trim()).toContain('shop')
    done(await here.checkpoints.takeDown(directory))
    expect(await worktrees()).toHaveLength(1)
  })

  it('and whoever is slow to take the first one away touches nothing of the one that came', async () => {
    const checkpoint = await recordShop()
    const directory = here.copyAt('fee')
    const isWhole = async () => {
      await put(directory, { 'secret.env': 'KEY=1\n' })
      const { checkpoint: now } = await here.record(directory, 'copy', 'working-copy')
      const read = await here.checkpoints.read(now, 'secret.env' as never, 10)
      const commit = await git(directory, 'rev-parse', '--verify', 'HEAD')
      return { inCheckpoint: read.kind, commit, registered: (await worktrees()).length - 1 }
    }
    const laidOut = async (token: string) => {
      const beside = await laidBeside(checkpoint, directory, token)
      const paths = ['secret.env' as never]
      done(await here.checkpoints.leaveOut({ directory: beside, as: 'working-copy', paths }))
      return beside
    }
    const comes = async (beside: string) => {
      while (done(await here.checkpoints.moveIn({ beside, directory })).kind !== 'moved');
    }
    await comes(await laidOut('0'))
    const commit = await git(here.source, 'rev-parse', 'HEAD')
    const whole = { inCheckpoint: 'absent', commit, registered: 1 }
    for (let nth = 1; nth <= 8; nth += 1) {
      const seen = { ...done(await here.checkpoints.standingAt(directory)), beside: [] }
      const next = await laidOut(`${nth}`)
      const slow = Array.from({ length: 1 + (nth % 3) }, () =>
        here.checkpoints.takeDown(directory, seen),
      )
      await Promise.all([comes(next), ...slow])
      expect([nth, await isWhole()]).toEqual([nth, whole])
    }
    done(await here.checkpoints.takeDown(directory))
    expect(await readdir(join(here.base, 'copies'))).toEqual([])
    expect(await worktrees()).toHaveLength(1)
  })

  it('are two, though the disk gave the later one the number of the one that went', async () => {
    const directory = here.copyAt('fee')
    await put(directory, { 'one.txt': 'one\n' })
    const { ino } = await lstat(directory, { bigint: true })
    const seen = done(await here.checkpoints.standingAt(directory))
    await rm(directory, { recursive: true })
    // Some disks give a number again at once, others never do.
    for (let nth = 1; nth <= 20; nth += 1) {
      const made = join(dirname(directory), `made-${nth}`)
      await mkdir(made)
      if ((await lstat(made, { bigint: true })).ino !== ino && nth < 20) continue
      await rename(made, directory)
      break
    }
    await put(directory, { 'two.txt': 'two\n' })
    done(await here.checkpoints.takeDown(directory, seen))
    expect(await treeOf(directory)).toEqual({ 'two.txt': expect.anything() })
  })

  it('are both forgotten though the first one went without a word', async () => {
    const checkpoint = await recordShop()
    const directory = here.copyAt('fee')
    const [first, second] = [
      await laidBeside(checkpoint, directory, 'one'),
      await laidBeside(checkpoint, directory, 'two'),
    ]
    done(await here.checkpoints.moveIn({ beside: first, directory }))
    await rm(directory, { recursive: true })
    expect(await here.checkpoints.moveIn({ beside: second, directory })).toEqual({
      kind: 'occupied',
    })
    const seen = { identity: null, beside: [] }
    done(await here.checkpoints.takeDown(directory, seen))
    expect(await worktrees()).toHaveLength(2)
    done(await here.checkpoints.moveIn({ beside: second, directory }))
    expect(await git(directory, 'log', '--format=%s')).toBe('start')
    done(await here.checkpoints.takeDown(directory))
    expect(await worktrees()).toHaveLength(1)
  })
})
