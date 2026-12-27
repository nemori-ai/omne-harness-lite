import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { done, git, put, world, type World } from './repositories.ts'

let here: World
let lib: string
const allowed = ['-c', 'protocol.file.allow=always']

beforeEach(async () => {
  here = await world()
  const { source } = here
  const library = join(here.base, 'library')
  await mkdir(library)
  for (const [at, files] of [
    [library, { 'a.ts': 'a\n', '.gitignore': 'out\n' }],
    [source, { b: 'b\n' }],
  ] as const) {
    await git(at, 'init', '--quiet', '-b', 'main')
    await put(at, files)
    await git(at, 'add', '-A')
    await git(at, 'commit', '--quiet', '-m', 'one')
  }
  await git(source, ...allowed, 'submodule', '--quiet', 'add', library, 'lib')
  await git(source, 'commit', '--quiet', '-m', 'lib')
  lib = join(source, 'lib')
})
afterEach(() => here.clear())

const withWork = async () => {
  const asked = { directory: here.source, as: 'working-copy', line: 'source' } as const
  const { repositoriesLeftOut, repositoriesWithWork } = done(await here.checkpoints.record(asked))
  expect(repositoriesLeftOut).toEqual(['lib'])
  return repositoriesWithWork
}
const commit = async (message: string) => {
  await git(lib, 'add', '-A')
  await git(lib, 'commit', '--quiet', '-m', message)
}

describe('a submodule', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['as it was checked out', async () => undefined],
    ['with what it ignores', () => put(lib, { out: 'built\n' })],
    ['written again as it was', () => put(lib, { 'a.ts': 'a\n' })],
    [
      'that is not checked out',
      () => git(here.source, 'submodule', '--quiet', 'deinit', '-f', 'lib'),
    ],
  ])('has no work of its own %s', async (_what, happens) => {
    await happens()
    expect(await withWork()).toEqual([])
  })

  it.each<[string, () => Promise<unknown>]>([
    ['a file changed', () => put(lib, { 'a.ts': 'changed\n' })],
    ['a new file', () => put(lib, { 'new.ts': 'new\n' })],
    ['a file gone', () => git(lib, 'rm', '--quiet', '--cached', 'a.ts')],
    [
      'something only in its index',
      async () => {
        await put(lib, { 'a.ts': 'staged\n' })
        await git(lib, 'add', '-A')
        await put(lib, { 'a.ts': 'a\n' })
      },
    ],
    [
      'a commit nobody else has',
      async () => {
        await put(lib, { 'new.ts': 'new\n' })
        await commit('two')
      },
    ],
    [
      'a branch it is not on',
      async () => {
        await git(lib, 'switch', '--quiet', '-c', 'mine')
        await put(lib, { 'new.ts': 'new\n' })
        await commit('two')
        await git(lib, 'checkout', '--quiet', '--detach', 'HEAD~1')
      },
    ],
  ])('has work of its own with %s', async (_what, happens) => {
    await happens()
    expect(await withWork()).toEqual(['lib'])
  })
})
