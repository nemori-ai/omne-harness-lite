import { chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { done, git, put, treeOf, world, type World } from './repositories.ts'

let here: World
beforeEach(async () => {
  here = await world()
  await git(here.source, 'init', '--quiet', '-b', 'main')
  await put(here.source, { '.gitignore': '*.log\n', kept: '1\n' })
  await git(here.source, 'add', '-A')
  await git(here.source, 'commit', '--quiet', '-m', 'start')
})
afterEach(() => here.clear())

const home = () => join(here.base, 'home')

async function recorded(person: object | null = { home: home() }, names: readonly string[] = []) {
  const store = createGitCheckpoints({
    scratchDirectory: join(here.base, 'merging'),
    repositoriesDirectory: join(here.base, 'kept'),
    copiesDirectory: join(here.base, 'copies'),
    namesLeftOut: names,
    person: person as { home: string } | null,
  })
  const checkpoints = store.checkpointsOf(`shop-${Math.random()}`)
  const as = 'working-copy'
  const { checkpoint } = done(
    await checkpoints.record({ directory: here.source, as, line: 'source' }),
  )
  const directory = join(here.base, 'copies', `${Math.random()}`)
  done(await checkpoints.lay({ checkpoint, directory, of: null }))
  return Object.keys(await treeOf(directory)).toSorted()
}

describe('what a person has every repository ignore', () => {
  it('is left out by the file their settings name', async () => {
    await put(home(), {
      '.gitconfig': '[core]\n\texcludesFile = ~/mine/ignored\n',
      'mine/ignored': '.DS_Store\n*.swp\n',
    })
    await put(here.source, { '.DS_Store': 'x', 'src/a.swp': 'x', 'src/a.ts': 'x', 'b.log': 'x' })
    expect(await recorded()).toEqual(['.gitignore', 'kept', 'src/a.ts'])
    expect(await recorded(null)).toContain('.DS_Store')
  })

  it('is left out by the place git looks in when they name none, wherever they keep their settings', async () => {
    await put(home(), { '.config/git/ignore': '.DS_Store\n', 'elsewhere/git/ignore': '*.swp\n' })
    await put(here.source, { '.DS_Store': 'x', 'a.swp': 'x' })
    expect(await recorded()).toEqual(['.gitignore', 'a.swp', 'kept'])
    const settingsDirectory = join(home(), 'elsewhere')
    expect(await recorded({ home: home(), settingsDirectory })).toEqual([
      '.DS_Store',
      '.gitignore',
      'kept',
    ])
  })

  it('gives way to what the repository itself says', async () => {
    await put(home(), { '.config/git/ignore': '*.swp\n*.tmp\n' })
    await put(here.source, {
      '.git/info/exclude': '!wanted.swp\nprivate\n',
      'wanted.swp': 'x',
      'other.swp': 'x',
      'a.tmp': 'x',
      private: 'x',
    })
    expect(await recorded()).toEqual(['.gitignore', 'kept', 'wanted.swp'])
  })

  it('brings no other setting of theirs along, and none counts when it cannot be read', async () => {
    await put(home(), {
      '.gitconfig':
        '[core]\n\tautocrlf = true\n\texcludesFile = ~/gone\n[filter "x"]\n\tclean = false\n',
    })
    await put(here.source, { '.gitattributes': '* filter=x\n', 'a.txt': 'one\r\ntwo\n' })
    const seen = await recorded()
    expect(seen).toEqual(['.gitattributes', '.gitignore', 'a.txt', 'kept'])
    await put(home(), { '.gitconfig': 'no settings at all [' })
    expect(await recorded()).toEqual(seen)
    await chmod(join(home(), '.gitconfig'), 0o000)
    expect(await recorded()).toEqual(seen)
  })
})

it.runIf(process.platform === 'darwin')(
  'makes no checkpoint while the list of a person is there and cannot be read',
  async () => {
    await put(home(), { '.gitconfig': '[core]\n\texcludesFile = /dev/fd/9999\n' })
    await expect(recorded()).rejects.toThrow('EBADF')
    await put(home(), { '.gitconfig': '' })
    expect(await recorded()).toEqual(['.gitignore', 'kept'])
  },
)

it('leaves out the names a writer of files stands on for an instant', async () => {
  await put(here.source, { 'src/.omne-held-1-a': 'x', '.omne-new-1-b': 'x', 'src/a': 'x' })
  expect(await recorded(null, ['.omne-held-*', '.omne-new-*'])).toEqual([
    '.gitignore',
    'kept',
    'src/a',
  ])
})
