import { existsSync } from 'node:fs'
import { readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { ALICE, filesOf, git, line, put, TERMS, world, type World } from './world.ts'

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

  it('run no program by what they are told to, whoever wrote that', async () => {
    const { at } = await here.shop()
    const { directory } = await here.copyOf('fee', at)
    const lib = join(directory, 'lib')
    await put(lib, { 'f.txt': 'one\n' })
    await init(lib)
    await git(lib, 'add', '-A')
    await git(lib, 'commit', '--quiet', '-m', 'one')
    const commit = (await git(lib, 'rev-parse', 'HEAD')).trim()
    const ran = join(here.base, 'ran')
    await git(lib, 'config', 'filter.x.clean', `sh -c 'touch ${ran}; cat'`)
    await put(lib, { '.gitattributes': '* filter=x\n', 'f.txt': 'two\n' })
    await git(directory, 'update-index', '--add', '--cacheinfo', `160000,${commit},lib`)
    expect(await standsOf('fee')).toMatchObject({ repositories: { first: ['lib'] } })
    expect(existsSync(ran)).toBe(false)
  })

  it('do not keep what was written beside them after the copy was discarded from being kept', async () => {
    const { at } = await here.shop()
    const { copy, directory } = await here.copyOf('fee', at)
    await put(directory, { 'tool/main.ts': 'work\n' })
    await init(join(directory, 'tool'))
    here.busy.set(directory, 'some')
    await here.service.discard(ALICE, copy)
    await put(directory, { 'src/late.ts': 'late\n' })
    here.busy.clear()
    await here.service.tidy()
    expect(existsSync(directory)).toBe(false)
    expect(await here.service.look(ALICE, copy)).toMatchObject({
      copy: { why: { repositoriesNotKept: { first: ['tool'] } } },
      changes: [{ kind: 'added', path: 'src/late.ts' }],
    })
  })
})

describe('a file that a person took back is still in the copy', () => {
  const fee = { 'run.sh': '#!/bin/sh\nfee\n' }
  const redone = { ...fee, 'src/price.ts': 'theirs\nfee\n' }
  const LEFT = { left: { count: 2, first: ['run.sh', 'src/price.ts'] } }
  const switchTo = (root: string, ...branch: string[]) =>
    git(root, 'checkout', '--quiet', '-m', ...branch)
  let root: string
  let at: InstanceAt
  let directory: string

  /** One of the two files is written, and a person has changed the other. */
  beforeEach(async () => {
    ;({ root, at } = await here.shop())
    ;({ directory } = await here.copyOf('fee', at))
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
  })

  it('when the landing of it stops later', async () => {
    await put(root, { 'run.sh': '#!/bin/sh\n' })
    await lines.work(at)
    await put(directory, redone)
    await lines.finish('fee', 'two')
    await switchTo(root, '-b', 'other')
    await lines.work(at)
    expect(await standsOf('fee')).toMatchObject(LEFT)
    await switchTo(root, 'main')
    await lines.land('fee', at)
    expect((await filesOf(directory))['run.sh']).toBe(fee['run.sh'])
    await lines.land('fee', at)
    expect((await filesOf(root))['run.sh']).toBe(fee['run.sh'])
  })

  it('when it was about to stop before, and its time is up later', async () => {
    await switchTo(root, '-b', 'other')
    const { store } = here.deps
    const onCopies: typeof store.onCopies = async (kind, command) => {
      if (kind === 'end-landing') throw new Error('killed')
      return store.onCopies(kind, command)
    }
    await here.landings({ store: { ...store, onCopies } }).step(at.instance)
    await switchTo(root, 'main')
    await put(root, { 'run.sh': '#!/bin/sh\n' })
    await lines.work(at)
    await put(directory, redone)
    here.clock.now += TERMS.holdMs + 1
    await lines.work(at)
    expect(await standsOf('fee')).toMatchObject(LEFT)
  })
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

  const { copy: next } = await here.copyOf('coupon', at)
  await here.service.discard(ALICE, next)
  expect(await registered()).toBe(1)
})

it.each<[string, (list: string) => Promise<void>]>([
  ['is gone', list => rm(list)],
  ['is broken', list => writeFile(list, '{')],
])(
  'a copy whose list of what must not leave it %s lands nothing, says why, and keeps its work where it is',
  async (_, happens) => {
    const { root, at } = await here.shop()
    await put(root, { '.omne/workspace.json': JSON.stringify({ copies: { bring: ['.env'] } }) })
    await put(root, { '.gitignore': '.env\n', '.env': 'KEY=a-secret\n' })
    const { copy, directory } = await here.copyOf('fee', at)
    expect(await filesOf(directory)).toHaveProperty(['.env'])
    await put(directory, { '.gitignore': '', 'src/fee.ts': 'fee\n' })
    const before = await filesOf(root)
    await happens(join(directory, '..', '.omne-left-out'))

    const stop = { kind: 'unsupported', reason: 'left-out-not-known' }
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'stopped', stop } })
    expect(await filesOf(root)).toEqual(before)
    expect(await here.service.discard(ALICE, copy)).toMatchObject({ kind: 'closed' })
    expect(await here.service.tidy()).toMatchObject({ owed: 1 })
    expect((await here.recordOf(copy)).last).toBeNull()
    expect(await here.service.bringBack(ALICE, copy)).toMatchObject({ kind: 'open' })
    expect(await filesOf(directory)).toMatchObject({ 'src/fee.ts': 'fee\n' })
    const kept = join(here.base, 'kept')
    for (const name of (await readdir(kept)).filter(each => each !== 'home')) {
      const store = join(kept, name, 'store.git')
      const all = await git(store, 'cat-file', '--batch-all-objects', '--batch')
      expect(all).not.toContain('a-secret')
    }
  },
)
