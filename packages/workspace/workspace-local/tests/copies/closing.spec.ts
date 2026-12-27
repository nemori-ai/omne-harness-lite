import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCatalog, createCopies, createInstances, createUpkeep } from '@omne-harness/workspace'
import type { CopyLooked, InstanceAt, InstanceId } from '@omne-harness/workspace-contract'
import type { Instant } from './disk.ts'
import { DONE, smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, BOB, filesOf, git, line, op, put, TERMS, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
let shop: SmallShop
beforeEach(async () => {
  shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

const discard = (by = ALICE) => here.service.discard(by, fee.copy)
const refused = { kind: 'refused', reason: 'being-written' }
const refuseToWrite = (path: string) => {
  here.disk.hooks.before = async (instant: Instant) =>
    instant.path === path ? { kind: 'refused', reason: 'no-access' } : undefined
}
const closed = async () => {
  const { state, why, isCleared } = await here.recordOf(fee.copy)
  return [state, why, isCleared, existsSync(fee.directory)]
}
const CLOSED = [
  { kind: 'closed', keptUntilMs: 1_000 + TERMS.keepDiscardedMs },
  { kind: 'discarded' },
  true,
  false,
]

/** Null where they could not be read. */
const changesOf = (looked: CopyLooked) =>
  looked.kind === 'read' && !('unread' in looked.changes) ? looked.changes : null

describe('a copy is discarded', () => {
  it('without asking, and what it had last can still be seen', async () => {
    await put(fee.directory, DONE)
    expect(await discard()).toMatchObject({
      kind: 'closed',
      copy: { copy: fee.copy, state: { kind: 'closed' } },
      inSource: null,
    })
    expect(await closed()).toEqual(CLOSED)
    const looked = await here.service.look(ALICE, fee.copy)
    expect(looked).toMatchObject({ kind: 'read', copy: { why: { kind: 'discarded' } } })
    const changes = changesOf(looked)
    expect(changes?.map(({ kind, path }) => [kind, path])).toEqual([
      ['changed', 'src/cart.ts'],
      ['added', 'src/fee/new.ts'],
      ['removed', 'src/gone.ts'],
    ])
    expect(await discard()).toMatchObject({ kind: 'closed' })
    expect(await lines.finish('fee', 'late')).toEqual({ kind: 'asked', copies: [], isOver: true })
    const verified = await createInstances(here.deps).verify(ALICE, { ...at, instance: fee.copy })
    expect(verified).toEqual({ kind: 'not-permitted' })
  })

  it('while its landing waits for its turn, which goes with it', async () => {
    const coupon = await here.copyOf('coupon', at)
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    await put(coupon.directory, { 'src/coupon.ts': 'coupon\n' })
    await lines.finish('fee', 'one')
    await lines.finish('coupon', 'two')
    expect(await discard()).toMatchObject({ kind: 'closed' })
    await lines.work(at)
    expect(Object.keys(await filesOf(root))).toContain('src/coupon.ts')
    expect(Object.keys(await filesOf(root))).not.toContain('src/fee.ts')
  })

  it('while it is reworked, as long as nothing of it is in the source', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee') })
    await put(root, { 'src/cart.ts': withLine(5, 'theirs') })
    await lines.land('fee', at)
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'rework', isPartly: false })
    expect(await discard()).toMatchObject({ kind: 'closed', inSource: null })
  })

  it('not while it is written, nor while a part of it is in the source and its agent is at work', async () => {
    await put(fee.directory, DONE)
    const answers: unknown[] = []
    here.disk.hooks.before = async () => {
      if (answers.length === 0) answers.push(await discard())
    }
    shop.inInstantOf('src/cart.ts', withLine(8, 'a person'))
    await lines.land('fee', at)
    expect(answers).toEqual([refused])
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'rework', isPartly: true })
    expect(await discard()).toEqual(refused)
    expect(existsSync(fee.directory)).toBe(true)
  })

  it('when it was not written to its end, and tells what is in the source', async () => {
    await put(fee.directory, DONE)
    refuseToWrite('src/gone.ts')
    await lines.land('fee', at)
    expect(await discard()).toMatchObject({
      kind: 'closed',
      inSource: { count: 2, first: ['src/fee/new.ts', 'src/cart.ts'] },
    })
  })

  it('by whoever governs the workspace, but seen and discarded by no other tenant', async () => {
    const grant = { operation: op('grant'), workspace: at.workspace, target: BOB.tenant }
    await here.governance.grantParticipation(ALICE, grant)
    const theirs = await here.build('theirs', [here.rootOf(at)], { by: BOB })
    if (theirs.kind !== 'built') throw new Error(JSON.stringify(theirs))
    const listed = async (by = ALICE) => {
      const all = await here.service.list(by, at.workspace)
      return 'copies' in all ? all.copies.map(({ line }) => line) : all
    }
    expect([await listed(), await listed(BOB)]).toEqual([['fee', 'theirs'], ['theirs']])
    const steers = async (by = ALICE) => {
      const all = await here.service.list(by, at.workspace)
      return 'copies' in all ? all.copies.map(({ isOwn, mayDiscard }) => [isOwn, mayDiscard]) : all
    }
    expect(await steers()).toEqual([
      [true, true],
      [false, true],
    ])
    const seenBy = async (by: typeof ALICE) => {
      const view = await createCatalog(here.deps).describe(by, at.workspace)
      return view.kind === 'read' ? view.value.instances.map(({ copyOf }) => copyOf) : view
    }
    expect(await seenBy(BOB)).toEqual([null, at.instance])
    expect(await discard(BOB)).toEqual({ kind: 'not-permitted' })
    expect(await here.service.look(BOB, fee.copy)).toEqual({ kind: 'not-permitted' })
    const [{ copy } = { copy: null }] = theirs.roots
    const nested = await here.build('nested', [here.rootOf({ ...at, instance: copy! })])
    expect(nested).toEqual({ kind: 'not-permitted' })
    expect(await here.service.discard(ALICE, copy!)).toMatchObject({ kind: 'closed' })
  })
})

const lastChanges = async (copy = fee.copy) => {
  const looked = await here.service.look(ALICE, copy)
  return changesOf(looked)?.map(({ path }) => path) ?? looked
}

describe('nothing that was not landed goes with the directory of a copy', () => {
  it('when it was of a tenant who left, and whoever governs discards it', async () => {
    const grant = { operation: op('grant'), workspace: at.workspace, target: BOB.tenant }
    await here.governance.grantParticipation(ALICE, grant)
    const theirs = await here.build('theirs', [here.rootOf(at)], { by: BOB })
    if (theirs.kind !== 'built') throw new Error(JSON.stringify(theirs))
    const [{ copy, directory } = { copy: null, directory: '' }] = theirs.roots
    await put(directory, { 'src/never-landed.ts': 'theirs\n' })
    await here.governance.leave(BOB, { operation: op('leave'), workspace: at.workspace })
    expect(await here.service.discard(ALICE, copy!)).toMatchObject({ kind: 'closed' })
    expect(await lastChanges(copy!)).toEqual(['src/never-landed.ts'])
    expect(existsSync(directory)).toBe(false)
  })

  it('when it was written after the copy was closed, for something still ran there', async () => {
    await put(fee.directory, { 'src/one.ts': '1\n' })
    here.busy.set(fee.directory, 'some')
    await discard()
    await put(fee.directory, { 'src/two.ts': '2\n' })
    await here.service.tidy()
    expect(existsSync(fee.directory)).toBe(true)
    here.busy.clear()
    await here.service.tidy()
    expect(existsSync(fee.directory)).toBe(false)
    expect(await lastChanges()).toEqual(['src/one.ts', 'src/two.ts'])
  })

  it('when what is there cannot be kept now: then it stays where it is, and is closed all the same', async () => {
    await put(fee.directory, { 'src/one.ts': '1\n' })
    here.unreadable.add(fee.directory)
    expect(await discard()).toMatchObject({ kind: 'closed' })
    expect(existsSync(join(fee.directory, 'src/one.ts'))).toBe(true)
    expect(await here.service.tidy()).toEqual({ owed: 1, open: 0 })
    here.unreadable.clear()
    expect(await here.service.tidy()).toEqual({ owed: 0, open: 0 })
    expect(await lastChanges()).toEqual(['src/one.ts'])
  })

  it('but for the repositories in it, and it says which those were', async () => {
    await put(fee.directory, { 'src/one.ts': '1\n', 'inner/x': 'x\n' })
    await git(join(fee.directory, 'inner'), 'init', '--quiet')
    expect(await discard()).toMatchObject({
      kind: 'closed',
      copy: {
        why: { kind: 'discarded', repositoriesNotKept: { count: 1, first: ['inner'] } },
      },
    })
    expect(existsSync(fee.directory)).toBe(false)
    expect(await lastChanges()).toEqual(['src/one.ts'])
  })
})

describe('a closed copy comes to its end', () => {
  const upkeep = () =>
    createUpkeep(here.deps, {
      landings: here.landings(),
      closing: here.service,
      landed: here.service.landed,
    })
  const isForgotten = async (copy: InstanceId) => {
    const read = await here.store.copy(copy)
    return read.kind === 'read' && read.value === null
  }

  it('though nothing ever can be read of it: nobody can have it back by then', async () => {
    here.unreadable.add(fee.directory)
    await discard()
    here.clock.now += TERMS.keepDiscardedMs
    expect(await here.service.tidy()).toEqual({ owed: 0, open: 0 })
    expect(existsSync(fee.directory)).toBe(false)
    await upkeep().forget()
    expect(await isForgotten(fee.copy)).toBe(true)
  })

  it('though the repository it is registered in never comes back', async () => {
    const theirs = await here.shop('theirs')
    await put(theirs.root, { '.git/info/exclude': 'private.key\n' })
    const { copy, directory } = await here.copyOf('coupon', theirs.at)
    await put(directory, { 'private.key': 'a-secret', 'src/coupon.ts': 'coupon\n' })
    await rm(theirs.root, { recursive: true })
    expect(await here.service.discard(ALICE, copy)).toMatchObject({ kind: 'closed' })
    expect(await lastChanges(copy)).toEqual(['src/coupon.ts'])
    expect(await here.service.tidy()).toEqual({ owed: 1, open: 1 })
    here.clock.now += 24 * 60 * 60_000
    expect(await here.service.tidy()).toMatchObject({ owed: 0 })
    await upkeep().forget()
    expect(await isForgotten(copy)).toBe(true)
  })
})

describe('a workspace with copies', () => {
  it('is not destroyed while one is open, and no copy is dissociated', async () => {
    const destroy = (name: string) =>
      here.governance.destroy(ALICE, { operation: op(name), workspace: at.workspace })
    const gone = { operation: op('d'), workspace: at.workspace, instance: fee.copy }
    expect(await createInstances(here.deps).dissociate(ALICE, gone)).toEqual({
      kind: 'not-performed',
      reason: 'discard-copy-instead',
    })
    expect(await destroy('one')).toEqual({
      kind: 'not-performed',
      reason: 'copies-open',
      copies: [{ copy: fee.copy, name: 'fee' }],
    })
    await discard()
    expect(await destroy('two')).toMatchObject({ kind: 'done' })
  })
})

describe('a copy closes by itself', () => {
  const tidied = async () => {
    await here.service.tidy()
    return (await here.recordOf(fee.copy)).state.kind
  }

  it('once all of it has landed and nobody of its line is at work', async () => {
    await put(fee.directory, DONE)
    here.inUse.add('fee')
    expect(await tidied()).toBe('open')
    await lines.land('fee', at)
    expect(await tidied()).toBe('open')
    here.inUse.delete('fee')
    await put(fee.directory, { 'src/late.ts': 'written after it landed\n' })
    expect(await tidied()).toBe('open')
    await lines.land('fee', at)
    expect(await tidied()).toBe('closed')
    expect((await here.recordOf(fee.copy)).why).toEqual({ kind: 'all-landed' })
    expect(existsSync(fee.directory)).toBe(false)
  })

  it('but not before its session can have begun, nor while it is being reworked', async () => {
    expect(await tidied()).toBe('open')
    await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee') })
    await put(root, { 'src/cart.ts': withLine(5, 'theirs') })
    await lines.land('fee', at)
    here.clock.now += 3_600_000
    expect(await tidied()).toBe('rework')
  })
})

it('does not close by itself under a round that begins just as somebody looks whether it is done with', async () => {
  await put(fee.directory, DONE)
  await lines.land('fee', at)
  here.clock.now += 1
  let begun: string | null = null
  const tidying = createCopies({
    ...here.deps,
    uses: {
      isInUse: async () => {
        here.clock.now += 1
        begun ??= await here.service.beginRound(ALICE, line('fee'), 'next')
        return false
      },
    },
  })
  await tidying.tidy()
  expect(begun).toBe('none')
  expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
  expect(existsSync(fee.directory)).toBe(true)
})
