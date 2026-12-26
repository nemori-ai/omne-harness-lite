import { existsSync } from 'node:fs'
import { readdir, rename, rm, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { ALICE, filesOf, git, line, put, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
beforeEach(async () => {
  here = await world()
  lines = linesOf(here)
})
afterEach(() => here.clear())

const standsOf = async (of: string) => {
  const answer = await here.service.stands(ALICE, line(of))
  return answer.kind === 'read' ? answer.copies[0] : answer.kind
}
const LANDED = { end: { kind: 'landed' } }

describe('a directory with ignored files that is brought is still one people and agents work in', () => {
  let root: string
  let at: InstanceAt
  let copy: string
  beforeEach(async () => {
    ;({ root, at } = await here.shop())
    await put(root, {
      '.gitignore': '.env\nfixtures/*.bin\n',
      '.omne/workspace.json': JSON.stringify({ copies: { bring: ['fixtures'] } }),
      'fixtures/a.ts': 'a\nb\nc\n',
      ...Object.fromEntries(
        Array.from({ length: 70 }, (_, index) => [`fixtures/${index}.bin`, 'ignored\n']),
      ),
    })
    ;({ directory: copy } = await here.copyOf('fee', at))
  })
  const inFixtures = async (directory: string) =>
    Object.keys(await filesOf(directory)).filter(path => /^fixtures\/.*ts$/u.test(path))

  it('so what is new there lands, and what has another name', async () => {
    await put(copy, { 'fixtures/new.ts': 'new\n' })
    await rename(join(copy, 'fixtures/a.ts'), join(copy, 'fixtures/b.ts'))
    expect(await standsOf('fee')).toMatchObject({ left: { count: 2 } })
    expect(await lines.land('fee', at)).toMatchObject(LANDED)
    expect(await inFixtures(root)).toEqual(['fixtures/b.ts', 'fixtures/new.ts'])
  })

  it('and what a person renames there comes into the copy under its new name', async () => {
    await put(copy, { 'src/cart.ts': 'fee\n' })
    await rename(join(root, 'fixtures/a.ts'), join(root, 'fixtures/b.ts'))
    await lines.land('fee', at)
    expect(await inFixtures(copy)).toEqual(['fixtures/b.ts'])
  })

  it('but none of those that were brought lands, though nothing ignores them any more', async () => {
    await put(copy, { '.gitignore': '.env\n', 'fixtures/3.bin': 'changed in the copy\n' })
    expect(await standsOf('fee')).toMatchObject({ left: { count: 1, first: ['.gitignore'] } })
  })
})

describe('repositories in a copy', () => {
  const init = async (directory: string) => {
    await git(directory, 'init', '--quiet')
  }
  const isThereAfterLong = async (copy: string) => {
    here.clock.now += 16 * 60_000
    await here.service.tidy()
    return existsSync(copy)
  }

  it('that were made there are told of, and the copy does not go by itself with them', async () => {
    const { at } = await here.shop()
    const { directory } = await here.copyOf('fee', at)
    await put(directory, { 'src/cart.ts': 'fee\n', 'tool/main.ts': 'work\n' })
    await init(join(directory, 'tool'))
    expect(await lines.land('fee', at)).toMatchObject(LANDED)
    expect(await standsOf('fee')).toMatchObject({
      left: { count: 0 },
      repositories: { count: 1, first: ['tool'] },
    })
    expect(await isThereAfterLong(directory)).toBe(true)
    await rm(join(directory, 'tool'), { recursive: true })
    expect(await standsOf('fee')).toMatchObject({ repositories: { count: 0 } })
    expect(await isThereAfterLong(directory)).toBe(false)
  })

  it('that are submodules hold a copy only with something of their own in them', async () => {
    const { root } = await here.plain('library')
    await init(root)
    await git(root, 'add', '-A')
    await git(root, 'commit', '--quiet', '-m', 'one')
    const shop = await here.shop()
    const add = ['-c', 'protocol.file.allow=always', 'submodule', '--quiet']
    await git(shop.root, ...add, 'add', root, 'lib')
    await git(shop.root, 'commit', '--quiet', '-m', 'lib')
    const { directory } = await here.copyOf('fee', shop.at)
    expect(await standsOf('fee')).toMatchObject({ repositories: { count: 0 } })
    await git(directory, ...add, 'update', '--init')
    expect(existsSync(join(directory, 'lib/a.md'))).toBe(true)
    expect(await standsOf('fee')).toMatchObject({ repositories: { count: 0 } })
    await put(directory, { 'lib/new.md': 'work\n' })
    expect(await standsOf('fee')).toMatchObject({ repositories: { first: ['lib'] } })
    await git(join(directory, 'lib'), 'add', '-A')
    await git(join(directory, 'lib'), 'commit', '--quiet', '-m', 'two')
    expect(await standsOf('fee')).toMatchObject({ repositories: { first: ['lib'] } })
    expect(await isThereAfterLong(directory)).toBe(true)
  })
})

it('a file that a person took back is still in the copy when the landing of it stops later', async () => {
  const { root, at } = await here.shop()
  const { directory } = await here.copyOf('fee', at)
  const fee = { 'run.sh': '#!/bin/sh\nfee\n' }
  await put(directory, { ...fee, 'src/price.ts': 'fee\n' })
  let isDone = false
  here.disk.hooks.before = async ({ path }) => {
    if (isDone || path !== 'src/price.ts') return undefined
    isDone = true
    await put(root, { 'src/price.ts': 'theirs\nprice\n' })
    return undefined
  }
  await lines.finish('fee', 'one')
  const landings = here.landings()
  for (let steps = 0; !isDone && steps < 9; steps += 1) await landings.step(at.instance)
  expect((await filesOf(root))['run.sh']).toBe(fee['run.sh'])
  await put(root, { 'run.sh': '#!/bin/sh\n' })
  await lines.work(at, landings)

  await put(directory, { ...fee, 'src/price.ts': 'theirs\nfee\n' })
  await lines.finish('fee', 'two')
  await git(root, 'checkout', '--quiet', '-m', '-b', 'other')
  await lines.work(at, landings)
  expect(await standsOf('fee')).toMatchObject({
    left: { count: 2, first: ['run.sh', 'src/price.ts'] },
  })
  await git(root, 'checkout', '--quiet', '-m', 'main')
  await lines.land('fee', at)
  expect((await filesOf(directory))['run.sh']).toBe(fee['run.sh'])
  await lines.land('fee', at)
  expect((await filesOf(root))['run.sh']).toBe(fee['run.sh'])
})

it('what a copy given up left registered in a repository goes with the next copy of it', async () => {
  const { root, at } = await here.shop()
  const { copy } = await here.copyOf('fee', at)
  await rename(root, `${root}-away`)
  await here.service.discard(ALICE, copy)
  here.clock.now += 24 * 60 * 60_000
  expect(await here.service.tidy()).toMatchObject({ owed: 0 })
  await rename(`${root}-away`, root)
  const registered = async () => (await git(root, 'worktree', 'list')).trim().split('\n').length
  expect(await registered()).toBe(2)

  const kept = join(here.base, 'kept')
  for (const name of await readdir(kept)) {
    const notes = join(kept, name, 'registrations')
    if (!existsSync(notes)) continue
    for (const note of await readdir(notes)) await utimes(join(notes, note), 1, 1)
  }
  const { copy: next } = await here.copyOf('coupon', at)
  await here.service.discard(ALICE, next)
  expect(await registered()).toBe(1)
})
