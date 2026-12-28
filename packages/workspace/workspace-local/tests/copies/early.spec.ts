import { join } from 'node:path'
import { chmod, readFile, rm } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCopies } from '@omne-harness/workspace'
import type { InstanceAt, TakenEarly } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, BOB, filesOf, line, put, type World } from './world.ts'

let shop: SmallShop
let here: World
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
beforeEach(async () => {
  shop = await smallShop()
  ;({ here, root, at, fee } = shop)
})
afterEach(() => here.clear())

const never = new AbortController().signal
const take = (of = 'fee', signal = never): Promise<TakenEarly> =>
  here.service.takeIn(ALICE, line(of), fee.copy, signal)
/** Files somebody wrote in the source through the system. */
async function written(files: Readonly<Record<string, string>>, name = 'coupon', id = name) {
  await put(root, files)
  const told = Object.keys(files).map(path => ({
    kind: 'written' as const,
    path: path as never,
    before: null,
    after: null,
    lines: null,
  }))
  const by = { reference: `line-${name}`, name }
  await here.changes.record(ALICE.tenant, at, { id, atMs: here.clock.now, by, files: told })
}
const changesIn = async () => {
  const read = await here.store.changes({
    instance: fee.copy,
    after: 0,
    limit: 30,
    atMs: here.clock.now,
  })
  if (read.kind !== 'read') throw new Error(read.kind)
  return read.value.changes.map(({ by, files }) => ({
    by: by.name,
    files: files.map(({ path }) => path),
  }))
}

describe('how a copy was before a step', () => {
  it('is told by a checkpoint, the same as long as nothing changed, and kept however far the work goes on', async () => {
    const first = await here.service.stand(ALICE, fee.copy)
    expect(first).toMatchObject({ copy: fee.copy, checkpoint: expect.any(String) as unknown })
    expect(await here.service.stand(ALICE, fee.copy)).toEqual(first)
    await put(fee.directory, { 'src/new.ts': 'new\n' })
    expect(await here.service.stand(ALICE, fee.copy)).not.toEqual(first)
    await written({ 'src/cart.ts': withLine(8, 'coupon') })
    await take()
    await here.collect()
    const checkpoints = here.copies.checkpointsOf((await here.recordOf(fee.copy)).workspace)
    const { checkpoint } = first as unknown as { checkpoint: never }
    expect(await checkpoints.read(checkpoint, 'src/cart.ts' as never, 100)).toMatchObject({
      kind: 'file',
    })
  })

  it('is not told where it cannot be, with why, and is asked of no other instance', async () => {
    const both = [at.instance, fee.copy, fee.copy]
    expect(await here.service.among(ALICE, both)).toEqual([fee.copy])
    expect(await here.service.among(BOB, both)).toEqual([])
    here.unreadable.add(fee.directory)
    expect(await here.service.stand(ALICE, fee.copy)).toEqual({ copy: fee.copy, missing: 'busy' })
  })
})

describe('what the source has since comes into a copy before a step', () => {
  it('beside what the line did, and it is told who changed it', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    await written({ 'src/cart.ts': withLine(8, 'coupon'), 'src/coupon.ts': 'coupon\n' })
    expect(await take()).toEqual({
      kind: 'took',
      brought: { files: { count: 2, first: ['src/cart.ts', 'src/coupon.ts'] }, by: [] },
      notTaken: [],
    })
    expect(await filesOf(fee.directory)).toMatchObject({
      'src/cart.ts': withLine(8, 'coupon', withLine(2, 'fee')),
      'src/coupon.ts': 'coupon\n',
    })
    expect(await changesIn()).toEqual([{ by: 'coupon', files: ['src/cart.ts', 'src/coupon.ts'] }])
    expect((await here.recordOf(fee.copy)).more).toMatchObject({
      taking: null,
      marks: [{ kind: 'took', files: { count: 2 } }],
    })
    expect(await take()).toEqual({ kind: 'nothing' })
  })

  it('and of all that one author changed, however often they did, it is told once and of every file', async () => {
    await written({ 'src/one.ts': '1\n' }, 'coupon', 'first')
    await written({ 'src/two.ts': '2\n' }, 'coupon', 'second')
    await take()
    expect(await changesIn()).toEqual([{ by: 'coupon', files: ['src/one.ts', 'src/two.ts'] }])
  })

  it('but what cannot be written there is told by nobody as in it, until it is', async () => {
    const price = join(fee.directory, 'src/price.ts')
    await written({ 'src/price.ts': 'theirs\n', 'src/coupon.ts': 'coupon\n' })
    await chmod(price, 0o444)
    const coupon = { files: { count: 1, first: ['src/coupon.ts'] }, by: [] }
    expect(await take()).toEqual({ kind: 'took', brought: coupon, notTaken: [] })
    expect(await take()).toEqual({ kind: 'nothing' })
    expect(await changesIn()).toEqual([{ by: 'coupon', files: ['src/coupon.ts'] }])
    const { more } = await here.recordOf(fee.copy)
    expect(more).toMatchObject({ taking: null, unlooked: coupon, marks: [coupon] })
    expect(await readFile(price, 'utf8')).toBe('price\n')
    await chmod(price, 0o644)
    await written({ 'src/coupon.ts': 'coupon, again\n' }, 'coupon', 'later')
    expect(await take()).toMatchObject({
      brought: { files: { first: ['src/coupon.ts', 'src/price.ts'] } },
    })
    expect(await readFile(price, 'utf8')).toBe('theirs\n')
  })

  it('but not what clashes: no mark comes into the file, it is told once, and it is still to come', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee') })
    await written({ 'src/cart.ts': withLine(5, 'coupon'), 'src/coupon.ts': 'coupon\n' })
    const took = await take()
    expect(took).toMatchObject({
      brought: { files: { first: ['src/coupon.ts'] } },
      notTaken: [{ path: 'src/cart.ts', kind: 'same-lines', inCopy: 'own', theirs: 'coupon' }],
    })
    expect(await filesOf(fee.directory)).toMatchObject({
      'src/cart.ts': withLine(5, 'fee'),
      'src/coupon.ts': 'coupon\n',
    })
    await written({ 'src/other.ts': 'other\n' }, 'tax')
    const again = await take()
    const idOf = (each: TakenEarly) => (each.kind === 'took' ? each.notTaken[0]?.id : null)
    expect(idOf(again)).toBe(idOf(took))

    const lines = linesOf(here)
    const ended = await lines.land('fee', at)
    expect(ended).toMatchObject({
      end: { rework: { kind: 'clashing', clashes: [{ path: 'src/cart.ts' }] } },
    })
    await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee and coupon') })
    expect(await lines.land('fee', at)).toMatchObject({ end: { rework: { kind: 'brought-in' } } })
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': withLine(5, 'fee and coupon'),
      'src/coupon.ts': 'coupon\n',
      'src/other.ts': 'other\n',
    })
  })

  it('only for the line it was built for, and not while it lands', async () => {
    await written({ 'src/coupon.ts': 'coupon\n' })
    expect(await take('another')).toEqual({ kind: 'nothing' })
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    await linesOf(here).finish('fee', 'one')
    expect(await take()).toEqual({ kind: 'nothing' })
    expect(await filesOf(fee.directory)).not.toHaveProperty(['src/coupon.ts'])
  })

  it('and writes nothing once the step waits for it no more', async () => {
    await written({ 'src/coupon.ts': 'coupon\n' })
    expect(await take('fee', AbortSignal.abort())).toEqual({ kind: 'nothing' })
    expect(await filesOf(fee.directory)).not.toHaveProperty(['src/coupon.ts'])
    expect(await take()).toMatchObject({ kind: 'took' })
  })

  it('asks the source nothing while no change of it is known', async () => {
    await take()
    await rm(join(root, 'src/price.ts'))
    expect(await take()).toEqual({ kind: 'nothing' })
    await written({ 'src/coupon.ts': 'coupon\n' })
    expect(await take()).toMatchObject({ brought: { files: { count: 2 } } })
  })
})

it.each(['takes it in again', 'lands'])(
  'what was stopped midway is brought to its end by whoever %s, and nothing a person wrote is lost',
  async who => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    await written({ 'src/cart.ts': withLine(8, 'coupon'), 'src/coupon.ts': 'coupon\n' })
    const { contents } = here.disk
    let writes = 0
    const dying = {
      ...contents,
      write: async (...asked: Parameters<typeof contents.write>) => {
        if ((writes += 1) > 1) throw new Error('dead')
        return contents.write(...asked)
      },
    }
    const first = createCopies({ ...here.deps, contents: dying })
    expect(await first.takeIn(ALICE, line('fee'), fee.copy, never)).toMatchObject({
      kind: 'unavailable',
    })
    expect((await here.recordOf(fee.copy)).more.taking).not.toBeNull()
    await put(fee.directory, { 'src/mine.ts': 'written meanwhile\n' })
    if (who === 'lands') {
      const { land } = linesOf(here)
      expect(await land('fee', at)).toMatchObject({ end: { rework: { kind: 'brought-in' } } })
      expect(await land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    } else expect(await take()).toMatchObject({ kind: 'nothing' })
    expect((await here.recordOf(fee.copy)).more.taking).toBeNull()
    expect(await filesOf(fee.directory)).toMatchObject({
      'src/cart.ts': withLine(8, 'coupon', withLine(2, 'fee')),
      'src/coupon.ts': 'coupon\n',
      'src/mine.ts': 'written meanwhile\n',
    })
  },
)

describe('what came in while its agent worked, once it lands', () => {
  const both = async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    await written({ 'src/price.ts': 'coupon\n' })
    await take()
    await written({ 'src/tax.ts': 'tax\n' }, 'tax')
    await take()
  }

  it('is looked at once, all of it together, where no check says whether it goes together', async () => {
    await both()
    here.clock.now += 5
    expect(await shop.lines.land('fee', at)).toMatchObject({
      end: {
        kind: 'sent-back',
        rework: {
          kind: 'brought-in',
          files: { count: 2, first: ['src/price.ts', 'src/tax.ts'] },
        },
      },
    })
    const { marks } = (await here.recordOf(fee.copy)).more
    expect(marks.findLast(({ kind }) => kind === 'took')).toMatchObject({
      atMs: here.clock.now,
      files: { count: 2 },
    })
    expect(await shop.lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    await put(fee.directory, { 'src/more.ts': 'more\n' })
    expect(await shop.lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
  })
})

it.each(['take-in', 'took-in'] as const)(
  'what came in is told though the process stops right after %s is on record',
  async last => {
    await written({ 'src/coupon.ts': 'coupon\n' })
    const { store } = here.deps
    const dying: typeof store = {
      ...store,
      async onCopies(script, command) {
        const answer = await store.onCopies(script, command)
        if (script === last) throw new Error('dead')
        return answer
      },
    }
    const first = createCopies({ ...here.deps, store: dying })
    expect((await first.takeIn(ALICE, line('fee'), fee.copy, never)).kind).toBe('unavailable')
    await take()
    expect(await changesIn()).toEqual([{ by: 'coupon', files: ['src/coupon.ts'] }])
    expect(await filesOf(fee.directory)).toMatchObject({ 'src/coupon.ts': 'coupon\n' })
  },
)
