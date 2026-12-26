import { writeFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt, RelativePath } from '@omne-harness/workspace-contract'
import type { Instant } from './disk.ts'
import { dyingAt, linesOf } from './lines.ts'
import { DONE, smallShop, WHOLE, withLine, type SmallShop } from './small-shop.ts'
import { filesOf, git, put, world, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
let shop: SmallShop
const setUp = async () => {
  shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
}
beforeEach(setUp)
afterEach(() => here.clear())

describe('a person writes in the instant the system writes the same file', () => {
  const settled = async () => {
    const answer = await lines.land('fee', at)
    if (answer.kind !== 'ended') throw new Error(JSON.stringify(answer))
    return answer.end
  }

  it('and what they wrote is in the source with what landed, once the agent has seen it', async () => {
    await put(fee.directory, DONE)
    shop.inInstantOf('src/cart.ts', withLine(8, 'a person'))
    expect(await settled()).toMatchObject({
      kind: 'sent-back',
      isInPlace: true,
      rework: { kind: 'brought-in', files: { first: ['src/cart.ts'] } },
    })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'rework', isPartly: true })
    const both = withLine(8, 'a person', withLine(2, 'fee'))
    expect((await filesOf(fee.directory))['src/cart.ts']).toBe(both)
    expect(await settled()).toMatchObject({ kind: 'landed' })
    expect(await filesOf(root)).toEqual({ ...WHOLE, 'src/cart.ts': both })
    expect(await shop.takenBack()).toEqual({
      'src/cart.ts': withLine(8, 'a person'),
      'src/gone.ts': 'gone\n',
      'src/price.ts': 'price\n',
    })
  })

  it('and their file stays, though the line removed it', async () => {
    await put(fee.directory, DONE)
    shop.inInstantOf('src/gone.ts', 'still needed\n')
    expect(await settled()).toMatchObject({
      kind: 'sent-back',
      rework: {
        kind: 'clashing',
        clashes: [{ path: 'src/gone.ts', kind: 'gone-and-changed', putAside: 'kept-1' }],
      },
    })
    expect((await filesOf(fee.directory))['src/gone.ts']).toBe('still needed\n')
    expect(await settled()).toMatchObject({ kind: 'landed' })
    expect(await filesOf(root)).toEqual({ ...WHOLE, 'src/gone.ts': 'still needed\n' })
  })

  it('and it still comes from the copy when the agent never answers', async () => {
    await put(fee.directory, DONE)
    shop.inInstantOf('src/cart.ts', withLine(8, 'a person'))
    await settled()
    here.clock.now += 3_600_000
    await lines.work(at)
    const { state, why } = await here.recordOf(fee.copy)
    expect([state, why]).toEqual([{ kind: 'unfinished' }, { kind: 'out-of-time' }])
    const kept = await shop.landings()
    expect(kept).toMatchObject([{ isPartly: true, files: { count: 3 } }])
    await here.copies
      .checkpointsOf((await here.recordOf(fee.copy)).workspace)
      .release(`landed ${kept[0]!.landing}`)
    await here.collect()
    expect(await settled()).toMatchObject({ kind: 'landed' })
    expect((await filesOf(root))['src/cart.ts']).toBe(withLine(8, 'a person', withLine(2, 'fee')))
  })

  it('and it still comes when the landing cannot even be looked at again', async () => {
    await here.clear()
    here = await world()
    lines = linesOf(here)
    const git_ = await here.shop()
    fee = await here.copyOf('fee', git_.at)
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    let isDone = false
    here.disk.hooks.between = async (instant: Instant) => {
      if (isDone) return
      isDone = true
      await writeFile(instant.file, withLine(8, 'a person'))
      await put(git_.root, { '.git/MERGE_HEAD': `${'0'.repeat(40)}\n` })
    }
    expect(await lines.land('fee', git_.at)).toMatchObject({
      end: { kind: 'stopped', stop: { kind: 'under-way' } },
    })
    await here.collect()
    await put(git_.root, { '.git/MERGE_HEAD': null })
    expect((await filesOf(fee.directory))['src/cart.ts']).toContain('a person')
    expect(await lines.land('fee', git_.at)).toMatchObject({ end: { kind: 'landed' } })
    const both = withLine(8, 'a person', withLine(2, 'fee'))
    expect((await filesOf(git_.root))['src/cart.ts']).toBe(both)
  })

  it('and what the agent settled is not asked of it again, though its time was up', async () => {
    await put(fee.directory, DONE)
    let times = 0
    here.disk.hooks.between = async (instant: Instant) => {
      if (instant.path === 'src/cart.ts' && (times += 1) === 1)
        await writeFile(instant.file, withLine(8, 'a person'))
    }
    here.disk.hooks.after = async (instant: Instant) => {
      if (instant.path === 'src/fee/new.ts')
        await put(root, { 'src/cart.ts': withLine(2, 'fee, and a person') })
    }
    expect(await settled()).toMatchObject({ rework: { kind: 'clashing', count: 1 } })
    delete here.disk.hooks.after
    const resolved = withLine(8, 'a person', withLine(2, 'settled'))
    await put(fee.directory, { 'src/cart.ts': resolved })
    here.clock.now += 3_600_000
    await lines.work(at)
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'unfinished' })
    expect(await settled()).toMatchObject({ kind: 'landed' })
    expect((await filesOf(root))['src/cart.ts']).toBe(resolved)
  })
})

describe('it is found out while writing', () => {
  const refuse = (path: string) => {
    here.disk.hooks.before = async (instant: Instant) =>
      instant.path === path ? { kind: 'refused', reason: 'no-access' } : undefined
  }

  it('that a file cannot be written: what came is on record, and once it can the rest comes', async () => {
    await put(fee.directory, DONE)
    refuse('src/fee/new.ts')
    const why = { path: 'src/fee/new.ts' as RelativePath, why: 'read-only' }
    const stop = { kind: 'cannot-write', files: [why], count: 1 }
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'stopped', stop } })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'unfinished' })
    expect(await shop.landings()).toMatchObject([{ isPartly: true, files: { count: 2 } }])
    expect(await here.store.tellingsOwed(5)).toMatchObject({
      value: [{ what: 'unfinished', line: 'fee' }],
    })
    delete here.disk.hooks.before
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).toEqual(WHOLE)
    expect(await shop.landings()).toMatchObject([{ isPartly: true }, { isPartly: false }])
  })

  it('that nothing was written yet, so that the source is as it was and the copy is open', async () => {
    await put(fee.directory, DONE)
    refuse('src/gone.ts')
    const before = await filesOf(root)
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'stopped', landing: null } })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
    expect(await filesOf(root)).toEqual(before)
  })

  it('that the branch was changed while nobody was there: no more goes to the other one', async () => {
    await here.clear()
    here = await world()
    lines = linesOf(here)
    const { root: repository, at: source } = await here.shop()
    fee = await here.copyOf('fee', source)
    await put(fee.directory, { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' })
    await lines.finish('fee', 'one')
    await lines.work(source, dyingAt(here, 4, true).landings)
    await git(repository, 'checkout', '--quiet', '-b', 'other')
    await lines.work(source)
    expect((await lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
      end: {
        stop: { kind: 'other-branch', now: 'other', was: 'main' },
        landing: expect.stringMatching(/^landing-/u),
      },
    })
    expect(Object.keys(await filesOf(repository))).not.toContain('src/b.ts')
    const kept = await here.store.landings(source.instance, null, 5)
    expect(kept).toMatchObject({ value: [{ isPartly: true, files: { first: ['src/a.ts'] } }] })
    await git(repository, 'checkout', '--quiet', 'main')
    expect(await lines.land('fee', source)).toMatchObject({ end: { kind: 'landed' } })
    expect((await filesOf(repository))['src/b.ts']).toBe('b\n')
  })

  it('that another changed a file since it was looked at: it is looked at again', async () => {
    await put(fee.directory, DONE)
    let isDone = false
    here.disk.hooks.before = async (instant: Instant) => {
      if (isDone || instant.path !== 'src/cart.ts') return
      isDone = true
      await writeFile(instant.file, withLine(8, 'a person'))
    }
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'sent-back' } })
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect((await filesOf(root))['src/cart.ts']).toBe(withLine(8, 'a person', withLine(2, 'fee')))
  })
})
