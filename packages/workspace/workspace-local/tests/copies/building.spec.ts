import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CopyBuilding, InstanceId } from '@omne-harness/workspace-contract'
import { ALICE, BOB, CART, filesOf, git, line, op, put, TERMS, world, type World } from './world.ts'

let here: World
beforeEach(async () => {
  here = await world()
})
afterEach(() => here.clear())

const built = async (...args: Parameters<World['build']>) => {
  const answer = await here.build(...args)
  if (answer.kind !== 'built') throw new Error(JSON.stringify(answer))
  return answer
}
const copiesOnDisk = () => readdir(join(here.base, 'copies'))
/** What of a repository no copy may change: every object and reference, its index and its settings. */
async function repositoryOf(root: string) {
  const [objects, refs, index, config] = await Promise.all([
    filesOf(join(root, '.git/objects')),
    git(root, 'for-each-ref'),
    git(root, 'ls-files', '-s', '--debug'),
    git(root, 'config', '--local', '--list'),
  ])
  const status = await git(root, 'status', '--porcelain')
  return { objects: Object.keys(objects), refs, index, config, status }
}

describe('a copy of a repository', () => {
  it('has what is in the source now, committed or not, and what the project has it bring', async () => {
    const { root, at } = await here.shop()
    await put(root, {
      '.omne/workspace.json': JSON.stringify({
        copies: { bring: ['.env', 'certs/none.pem'], prepare: 'pnpm install' },
      }),
      '.omne.local/skills/mine/SKILL.md': 'mine\n',
    })
    const before = await repositoryOf(root)
    const answer = await built('fee', [here.rootOf(at)], { name: ' 运费\n ' })
    const [{ copy, directory, below } = { copy: null, directory: '', below: '' }] = answer.roots
    expect(below).toBe('.')
    const files = await filesOf(directory)
    expect(files).toMatchObject({
      'src/cart.ts': CART,
      'src/price.ts': 'price, not committed\n',
      'notes.md': 'nobody told git of it\n',
      '.env': 'KEY=1\n',
      '.omne.local/skills/mine/SKILL.md': 'mine\n',
    })
    expect(Object.keys(files)).not.toContain('node_modules/zod/index.js')
    expect(answer.prepare).toEqual([{ copy, command: 'pnpm install' }])
    expect(answer.leftOut).toEqual([
      { source: at.instance, repositories: [], notBrought: ['certs/none.pem'] },
    ])
    const { origin, branch, state } = await here.recordOf(copy as InstanceId)
    expect([origin.name, origin.source, branch, state.kind]).toEqual([
      '运费',
      at.instance,
      'main',
      'open',
    ])

    expect(await repositoryOf(root)).toEqual(before)
    const listed = await git(root, 'worktree', 'list', '--porcelain')
    expect(listed.match(/^worktree .*$/gmu)).toEqual([`worktree ${root}`, `worktree ${directory}`])
    expect(listed).toContain('locked')
    expect(await git(directory, 'status', '--porcelain')).toContain('M src/price.ts')

    await put(directory, { '.gitignore': '', 'new.ts': 'new\n' })
    const looked = await here.service.look(ALICE, copy as InstanceId)
    expect('changes' in looked && looked.changes.map(({ path }) => path)).toEqual([
      '.gitignore',
      'new.ts',
    ])
  })

  it('is an instance like any other, and only a repository tells its branch', async () => {
    const { at } = await here.plain()
    const { copy, directory } = await here.copyOf('fee', at)
    expect(await filesOf(directory)).toEqual({ 'a.md': 'a\n', 'b/c.md': 'c\n' })
    expect((await here.recordOf(copy)).branch).toBeNull()
    const again = await here.copyOf('nested', { ...at, instance: copy })
    expect(await filesOf(again.directory)).toEqual(await filesOf(directory))
    expect((await here.recordOf(again.copy)).origin.source).toBe(copy)
  })

  it('tells how far it has come', async () => {
    const { at } = await here.shop()
    const told: CopyBuilding[] = []
    const asked = { operation: op('b'), line: line('fee'), name: 'x', roots: [here.rootOf(at)] }
    await here.service.build(ALICE, asked, { building: now => void told.push(now) })
    expect(told.map(({ at: now }) => now)).toEqual(['recording', 'laying-out', 'bringing'])
  })

  it('is built once for one name of an operation, however often it is asked for', async () => {
    const { at } = await here.shop()
    const [one, other] = await Promise.all([
      built('fee', [here.rootOf(at)]),
      built('fee', [here.rootOf(at)]),
    ])
    expect(other.roots).toEqual(one.roots)
    expect((await built('fee', [here.rootOf(at)])).roots).toEqual(one.roots)
    expect(await copiesOnDisk()).toHaveLength(1)
    const answer = await here.build('another', [here.rootOf(at)], { operation: 'build-fee' })
    expect(answer).toEqual({ kind: 'conflict' })
  })
})

describe('several roots of one line', () => {
  it('get one copy where one lies in the other, and each its own where not', async () => {
    const { root, at } = await here.shop()
    await put(root, { 'docs/guide/a.md': 'a\n' })
    const inner = {
      root: join(root, 'docs/guide'),
      at: await here.register(join(root, 'docs/guide')),
    }
    const other = await here.plain()
    const roots = [
      here.rootOf(inner.at, true),
      here.rootOf(at),
      here.rootOf(other.at),
      here.rootOf(at),
    ]
    const answer = await built('fee', roots)
    const [guide, shop, notes, twin] = answer.roots
    expect(answer.roots.map(({ of }) => of)).toEqual(roots)
    expect(guide).toMatchObject({
      copy: shop?.copy,
      below: 'docs/guide',
      directory: join(shop!.directory, 'docs/guide'),
    })
    expect(twin?.copy).toBe(shop?.copy)
    expect(notes?.copy).not.toBe(shop?.copy)
    expect(await copiesOnDisk()).toHaveLength(2)
  })

  it('leave one that is only read as it is, unless it lies in one that is copied', async () => {
    const { root, at } = await here.shop()
    const { root: read, at: reading } = await here.plain()
    const answer = await built('fee', [here.rootOf(reading, true), here.rootOf(at)])
    expect(answer.roots[0]).toMatchObject({ copy: null, directory: read })
    expect(answer.roots[1]?.directory).not.toBe(root)
    const only = await built('look', [here.rootOf(at, true)])
    expect(only.roots).toEqual([
      { of: here.rootOf(at, true), copy: null, below: '.', directory: root },
    ])
  })

  it('are refused together when one lies where the copy has nothing', async () => {
    const { root, at } = await here.shop()
    const nested = join(root, 'vendor/lib')
    await mkdir(nested, { recursive: true })
    await git(nested, 'init', '--quiet')
    await put(nested, { a: 'a\n' })
    await git(nested, 'add', '-A')
    await git(nested, 'commit', '--quiet', '-m', 'x')
    const ignored = join(root, 'node_modules/zod')
    for (const inside of [nested, ignored]) {
      const roots = [here.rootOf(at), here.rootOf(await here.register(inside))]
      expect(await here.build(inside.slice(-3), roots)).toMatchObject({
        kind: 'refused',
        refusal: { why: 'unsupported' },
      })
      expect(await copiesOnDisk()).toEqual([])
    }
  })

  it('leave nothing behind when the second cannot be built', async () => {
    const { root, at } = await here.shop()
    const { root: bare } = await here.plain('empty', {})
    await git(bare, 'init', '--quiet')
    await here.governance.register(ALICE, { operation: op('r-bare'), address: bare })
    const nested = await here.plain('zz-holds-one', { a: 'a\n' })
    await mkdir(join(nested.root, 'inner'))
    await git(join(nested.root, 'inner'), 'init', '--quiet')
    const answer = await here.build('fee', [here.rootOf(at), here.rootOf(nested.at)])
    expect(answer).toMatchObject({ kind: 'refused', refusal: { why: 'unsupported' } })
    expect(await copiesOnDisk()).toEqual([])
    expect(await git(root, 'worktree', 'list')).not.toContain('/copies/')
  })
})

describe('a copy is not built', () => {
  const refusal = async (...args: Parameters<World['build']>) => {
    const answer = await here.build(...args)
    return answer.kind === 'refused' ? answer.refusal : answer
  }

  it('where the project has a check, as long as nobody can run it', async () => {
    const { root, at } = await here.shop()
    const settings = { copies: { check: 'pnpm test' } }
    await put(root, { '.omne/workspace.json': JSON.stringify(settings) })
    expect(await refusal('fee', [here.rootOf(at)])).toEqual({
      why: 'has-check',
      command: 'pnpm test',
    })
    await put(root, {
      '.omne.local/workspace.json': JSON.stringify({ copies: { check: null } }),
    })
    const { roots } = await built('fee', [here.rootOf(at)], { operation: 'again' })
    await put(root, { '.omne.local/workspace.json': null })
    const copied = { ...at, instance: roots[0]!.copy! }
    expect(await refusal('nested', [here.rootOf(copied)])).toMatchObject({ why: 'has-check' })
  })

  it('from settings that cannot be read', async () => {
    const { root, at } = await here.shop()
    await put(root, { '.omne/workspace.json': '{' })
    expect(await refusal('fee', [here.rootOf(at)])).toMatchObject({
      why: 'settings-unreadable',
      file: '.omne/workspace.json',
    })
  })

  it('without room, and says how much there is too little', async () => {
    const { at } = await here.shop()
    await here.clear()
    here = await world({
      directories: {
        freeBytes: async () => 1_000,
        isThere: async () => true,
        bring: async () => ({ brought: [], left: [] }),
      },
    })
    const shop = await here.shop()
    expect(at.instance).toBe(shop.at.instance)
    const answer = await refusal('fee', [here.rootOf(shop.at)])
    expect(answer).toMatchObject({ why: 'no-room' })
    expect('missingBytes' in answer && answer.missingBytes).toBeGreaterThan(60_000_000)
    expect(await copiesOnDisk()).toEqual([])
  })

  it('without git, for another tenant, for none who may, or without settings', async () => {
    const { at } = await here.shop()
    expect(await here.build('fee', [here.rootOf(at)], { by: BOB })).toEqual({
      kind: 'not-permitted',
    })
    here.terms.set('all', null)
    expect(await here.build('fee', [here.rootOf(at)])).toEqual({
      kind: 'unavailable',
      diagnostic: 'copy-settings',
    })
    here.terms.set('all', TERMS)
    expect(await refusal('fee', [])).toEqual({ why: 'bad-request' })
    expect(await refusal('fee', [here.rootOf(at)], { name: '  ' })).toEqual({ why: 'bad-request' })
  })

  it('once it was called off, and what was laid out is taken away', async () => {
    const { root, at } = await here.shop()
    const asked = { operation: op('b'), line: line('fee'), name: 'x', roots: [here.rootOf(at)] }
    for (const when of ['recording', 'laying-out', 'bringing'] as const) {
      const stopping = new AbortController()
      const answer = await here.service.build(
        ALICE,
        { ...asked, operation: op(`b-${when}`) },
        { signal: stopping.signal, building: now => now.at === when && stopping.abort() },
      )
      expect(answer).toEqual({ kind: 'refused', refusal: { why: 'stopped' } })
      expect(await copiesOnDisk()).toEqual([])
    }
    expect(await git(root, 'worktree', 'list')).not.toContain('/copies/')
    const all = await here.store.copiesLaidOut(9)
    expect(all).toEqual({ kind: 'read', value: [] })
  })

  it('over the number a tenant may have, unless one is done with', async () => {
    here.terms.set('all', { ...TERMS, most: 2 })
    const { at } = await here.shop()
    const one = await here.copyOf('one', at)
    here.clock.now += 1
    const two = await here.copyOf('two', at)
    await put(two.directory, { 'src/new.ts': 'not landed\n' })
    const answer = await refusal('three', [here.rootOf(at)])
    expect(answer).toMatchObject({ why: 'too-many', most: 2 })
    expect('oldest' in answer && answer.oldest.map(({ copy }) => copy)).toEqual([
      one.copy,
      two.copy,
    ])

    here.clock.now += 3_600_000
    here.inUse.add('one')
    expect(await refusal('four', [here.rootOf(at)])).toMatchObject({ why: 'too-many' })
    here.inUse.clear()
    await here.copyOf('five', at)
    expect((await here.recordOf(one.copy)).why).toEqual({ kind: 'all-landed' })
    expect(existsSync(one.directory)).toBe(false)
    expect(existsSync(two.directory)).toBe(true)
  })
})

describe('a copy that something kept from being built', () => {
  it('is built when the same is asked again, and what was begun first is gone', async () => {
    const { directories } = here.deps
    let isInTheWay = true
    await here.clear()
    here = await world({
      directories: {
        ...directories,
        bring: async asked => {
          if (isInTheWay) throw new Error('too many files are open')
          return directories.bring(asked)
        },
      },
    })
    const { root, at } = await here.shop()
    const ask = async () => here.build('fee', [here.rootOf(at)], { operation: 'same' })
    expect(await ask()).toMatchObject({ kind: 'unavailable' })
    expect(await copiesOnDisk()).toEqual([])
    isInTheWay = false
    const answer = await ask()
    expect(answer.kind).toBe('built')
    expect(await ask()).toEqual(answer)
    expect(await copiesOnDisk()).toHaveLength(1)
    expect((await git(root, 'worktree', 'list')).split('\n')).toHaveLength(2)
  })

  it('is not built again once it was discarded', async () => {
    const { at } = await here.shop()
    const ask = async () => here.build('fee', [here.rootOf(at)], { operation: 'same' })
    const first = await ask()
    const copy = first.kind === 'built' ? first.roots[0]!.copy! : null
    expect(await here.service.discard(ALICE, copy!)).toMatchObject({ kind: 'closed' })
    expect(await ask()).toEqual({ kind: 'refused', refusal: { why: 'stopped' } })
  })
})

describe('what is left of a copy', () => {
  it('goes once whoever built it is gone, wherever it stopped', async () => {
    const { root, at } = await here.shop()
    const { directories } = here.deps
    let isDead = false
    await here.clear()
    here = await world({
      directories: {
        ...directories,
        bring: async () => {
          isDead = true
          return new Promise<never>(() => undefined)
        },
      },
    })
    const shop = await here.shop()
    expect([shop.root === root, shop.at.instance === at.instance]).toEqual([false, true])
    void here.build('fee', [here.rootOf(shop.at)])
    await expect.poll(() => isDead).toBe(true)
    expect(await copiesOnDisk()).toHaveLength(1)
    expect(await here.service.tidy()).toEqual({ owed: 0, open: 1 })
    expect(await copiesOnDisk()).toHaveLength(1)
    here.clock.now += 3_600_000
    expect(await here.service.tidy()).toEqual({ owed: 0, open: 0 })
    expect(await copiesOnDisk()).toEqual([])
    expect(await git(shop.root, 'worktree', 'list')).not.toContain('/copies/')
  })

  it('stays while something runs in it, or while its repository is away', async () => {
    const { root, at } = await here.shop()
    const { copy, directory } = await here.copyOf('fee', at)
    here.busy.set(directory, 'some')
    expect(await here.service.discard(ALICE, copy)).toMatchObject({ kind: 'closed' })
    expect(existsSync(directory)).toBe(true)
    expect(await here.service.tidy()).toEqual({ owed: 1, open: 0 })
    here.busy.set(directory, 'unavailable')
    expect(await here.service.tidy()).toEqual({ owed: 1, open: 0 })
    here.busy.clear()
    await rename(root, `${root}-away`)
    await put(directory, { 'src/late.ts': 'written while it was away\n' })
    expect(await here.service.tidy()).toEqual({ owed: 1, open: 0 })
    expect(existsSync(directory)).toBe(false)
    expect(await here.service.look(ALICE, copy)).toMatchObject({
      changes: [{ path: 'src/late.ts' }],
    })
    await rename(`${root}-away`, root)
    expect(await here.service.tidy()).toEqual({ owed: 0, open: 0 })
    expect(await git(root, 'worktree', 'list')).not.toContain('/copies/')
    expect((await stat(root)).isDirectory()).toBe(true)
  })
})
