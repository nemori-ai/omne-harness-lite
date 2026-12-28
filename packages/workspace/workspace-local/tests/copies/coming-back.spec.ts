import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCopies } from '@omne-harness/workspace'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { DONE, smallShop, withLine, WHOLE, type SmallShop } from './small-shop.ts'
import { ALICE, BOB, filesOf, line, op, put, TERMS, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
beforeEach(async () => {
  ;({ here, lines, root, at, fee } = await smallShop())
})
afterEach(() => here.clear())

const { service } = { service: () => here.service }
const back = (name?: string) =>
  service().bringBack(ALICE, fee.copy, name === undefined ? undefined : op(name))
const stateOf = async () => (await here.recordOf(fee.copy)).state.kind

describe('a copy that was discarded is brought back', () => {
  it('with every file it had last, as the same copy, and its work lands then', async () => {
    await put(fee.directory, DONE)
    await service().discard(ALICE, fee.copy, op('gone'))
    expect(existsSync(fee.directory)).toBe(false)
    expect(await back('back')).toEqual({ kind: 'open' })
    expect(await filesOf(fee.directory)).toMatchObject(WHOLE)
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).toMatchObject(WHOLE)
    const asked = async (what: 'discard' | 'bring-back', name: string) =>
      service().wasAsked(ALICE, { operation: op(name), what, copy: fee.copy })
    expect([
      await asked('discard', 'gone'),
      await asked('bring-back', 'back'),
      await asked('bring-back', 'gone'),
      await asked('discard', 'never'),
    ]).toEqual(['done', 'done', 'conflict', 'not-done'])
  })

  it('where it stands, when its directory is in use still', async () => {
    await put(fee.directory, DONE)
    here.busy.set(fee.directory, 'some')
    await service().discard(ALICE, fee.copy)
    await put(fee.directory, { 'node_modules/kept.js': 'ignored by nobody\n' })
    expect(await back()).toEqual({ kind: 'open' })
    expect(await filesOf(fee.directory)).toHaveProperty(['node_modules/kept.js'])
  })

  it('until its time is over, not while the tenant has as many as it may, and by no other tenant', async () => {
    expect(await back()).toEqual({ kind: 'no-change' })
    await service().discard(ALICE, fee.copy)
    expect(await service().bringBack(BOB, fee.copy)).toEqual({ kind: 'not-permitted' })
    here.terms.set('all', { ...TERMS, most: 0 })
    expect(await back()).toEqual({ kind: 'too-many', most: 0 })
    here.terms.set('all', TERMS)
    here.clock.now += TERMS.keepDiscardedMs
    expect(await back()).toEqual({ kind: 'refused', reason: 'expired' })
  })

  it('after a stop on the way as well, and whoever clears away leaves it alone meanwhile', async () => {
    await put(fee.directory, DONE)
    await service().discard(ALICE, fee.copy)
    const { copies } = here.deps
    const { createCopies } = await import('@omne-harness/workspace')
    const dying = createCopies({
      ...here.deps,
      copies: {
        ...copies,
        checkpointsOf: workspace => ({
          ...copies.checkpointsOf(workspace),
          leaveOut: async () => {
            await here.service.tidy()
            expect(existsSync(fee.directory)).toBe(true)
            throw new Error('dead')
          },
        }),
      },
    })
    expect(await dying.bringBack(ALICE, fee.copy)).toMatchObject({ kind: 'unavailable' })
    expect(await stateOf()).toBe('closed')
    here.clock.now += 10 * 60_000
    expect(await here.service.tidy()).toMatchObject({ owed: 0 })
    expect(existsSync(fee.directory)).toBe(false)
    here.clock.now -= 10 * 60_000
    expect(await back()).toEqual({ kind: 'open' })
    expect(await filesOf(fee.directory)).toMatchObject(WHOLE)
  })
})

it('one that went by itself is there again once its line works on, and one that was discarded is not', async () => {
  await put(fee.directory, DONE)
  await lines.land('fee', at)
  here.clock.now += 1
  await here.service.tidy()
  expect(await stateOf()).toBe('closed')
  const reopen = () => service().beginRound(ALICE, line('fee'), 'round')
  expect(await reopen()).toBe('reopened')
  expect(await filesOf(fee.directory)).toMatchObject(WHOLE)
  expect(await reopen()).toBe('none')
  await service().discard(ALICE, fee.copy)
  expect(await reopen()).toBe('none')
  expect(await stateOf()).toBe('closed')
})

describe('a copy goes back to a checkpoint', () => {
  const stood = async () => {
    const now = await service().stand(ALICE, fee.copy)
    if ('missing' in now) throw new Error(now.missing)
    return now
  }

  it('with its base, so that what others landed meanwhile still comes, and can go back on that', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    const first = await stood()
    await put(root, { 'src/cart.ts': withLine(8, 'coupon') })
    const never = new AbortController().signal
    await service().takeIn(ALICE, line('fee'), fee.copy, never)
    await put(fee.directory, { 'src/more.ts': 'more\n' })
    const goneBackOn = () => service().goBack(ALICE, fee.copy, 'before-it-went-back')
    expect(await goneBackOn()).toEqual({ kind: 'refused', reason: 'never-went-back' })
    expect(await service().goBack(ALICE, fee.copy, first)).toMatchObject({ kind: 'gone-back' })
    expect(await filesOf(fee.directory)).toMatchObject({ 'src/cart.ts': withLine(2, 'fee') })
    expect(await filesOf(fee.directory)).not.toHaveProperty(['src/more.ts'])

    expect(await goneBackOn()).toMatchObject({ kind: 'gone-back' })
    expect(await filesOf(fee.directory)).toMatchObject({
      'src/cart.ts': withLine(8, 'coupon', withLine(2, 'fee')),
      'src/more.ts': 'more\n',
    })
    await service().goBack(ALICE, fee.copy, first)
    await lines.land('fee', at)
    await lines.land('fee', at)
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': withLine(8, 'coupon', withLine(2, 'fee')),
    })
  })

  it('to a step of this round alone, and on that also later: nothing else of a round before is kept', async () => {
    const { workspace } = await here.recordOf(fee.copy)
    const checkpoints = here.copies.checkpointsOf(workspace)
    const isKept = async (checkpoint: Awaited<ReturnType<typeof stood>>['checkpoint']) =>
      (await checkpoints.read(checkpoint, 'src/cart.ts' as never, 10_000)).kind === 'file'
    const begin = (run: string) => service().beginRound(ALICE, line('fee'), run)
    await begin('one')
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    const first = await stood()
    await put(fee.directory, { 'src/cart.ts': withLine(3, 'second') })
    const second = await stood()
    await begin('one')
    expect([await isKept(first.checkpoint), await isKept(second.checkpoint)]).toEqual([true, true])
    await service().goBack(ALICE, fee.copy, first)
    await begin('two')
    await here.collect()
    expect(await isKept(first.checkpoint)).toBe(false)
    expect(await service().goBack(ALICE, fee.copy, 'before-it-went-back')).toMatchObject({
      kind: 'gone-back',
    })
    expect(await filesOf(fee.directory)).toMatchObject({ 'src/cart.ts': withLine(3, 'second') })
  })

  it('says that it is on its way where a file cannot be written, and is there before the next step', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    const first = await stood()
    await put(fee.directory, { 'src/cart.ts': withLine(3, 'later') })
    const { contents } = here.deps
    const away = { kind: 'unavailable', diagnostic: 'busy' } as const
    const hindered = createCopies({
      ...here.deps,
      contents: { ...contents, write: async () => away },
    })
    expect(await hindered.goBack(ALICE, fee.copy, first)).toMatchObject({ kind: 'going-back' })
    await service().takeIn(ALICE, line('fee'), fee.copy, new AbortController().signal)
    expect(await filesOf(fee.directory)).toMatchObject({ 'src/cart.ts': withLine(2, 'fee') })
  })

  it('out of a clash as well, and not while it lands', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee') })
    const before = await stood()
    await put(root, { 'src/cart.ts': withLine(5, 'coupon') })
    await lines.land('fee', at)
    expect(await stateOf()).toBe('rework')
    expect(await service().goBack(ALICE, fee.copy, before)).toMatchObject({ kind: 'gone-back' })
    expect([await stateOf(), (await filesOf(fee.directory))['src/cart.ts']]).toEqual([
      'open',
      withLine(5, 'fee'),
    ])
    await lines.finish('fee', 'lands')
    expect(await service().goBack(ALICE, fee.copy, before)).toEqual({
      kind: 'refused',
      reason: 'landing',
    })
  })
})

it('what landed from a copy is told of it, whichever line works in it by then', async () => {
  await put(fee.directory, { 'src/fee.ts': 'fee\n' })
  await lines.land('fee', at)
  await service().continueWith(ALICE, fee.copy, line('second'))
  await put(fee.directory, { 'src/second.ts': 'second\n' })
  await lines.land('second', at)
  const stands = await service().stands(ALICE, line('second'))
  expect(stands).toMatchObject({ copies: [{ landed: { files: { count: 2 } } }] })
})

it('another line goes on in a copy, and lands what is in it; the first one does no more', async () => {
  await put(fee.directory, DONE)
  const go = (name?: string) =>
    service().continueWith(
      ALICE,
      fee.copy,
      line('second'),
      name === undefined ? undefined : op(name),
    )
  expect(await go('once')).toEqual({ kind: 'done' })
  expect(await go()).toEqual({ kind: 'no-change' })
  const asked = { operation: op('once'), what: 'continue', copy: fee.copy } as const
  expect(await service().wasAsked(ALICE, { ...asked, line: line('second') })).toBe('done')
  expect(await lines.finish('fee', 'late')).toMatchObject({ copies: [] })
  expect(await lines.land('second', at)).toMatchObject({ end: { kind: 'landed' } })
  await service().discard(ALICE, fee.copy)
  expect(await go()).toEqual({ kind: 'refused', reason: 'closed' })
})

describe('a copy is not taken over', () => {
  const take = (by: string) => service().continueWith(ALICE, fee.copy, line(by))
  beforeEach(() => put(fee.directory, DONE))

  it('while a round of the line it is of goes on, and is once that is over', async () => {
    here.inUse.add(line('fee'))
    expect(await take('second')).toEqual({ kind: 'refused', reason: 'round-running' })
    expect(await take('fee')).toEqual({ kind: 'no-change' })
    here.inUse.delete(line('fee'))
    expect(await take('second')).toEqual({ kind: 'done' })
  })

  it('from the line that took it over while it was asked whether the first still works', async () => {
    const asking = Promise.withResolvers<void>()
    const answered = Promise.withResolvers<boolean>()
    let asks = 0
    const uses = {
      isInUse: async () => {
        asks += 1
        if (asks > 1) return false
        asking.resolve()
        return answered.promise
      },
    }
    const slow = createCopies({ ...here.deps, uses })
    const late = slow.continueWith(ALICE, fee.copy, line('late'))
    await asking.promise
    expect(await take('second')).toEqual({ kind: 'done' })
    here.inUse.add(line('second'))
    answered.resolve(false)
    expect(await late).toMatchObject({ kind: 'unavailable' })
    expect((await here.recordOf(fee.copy)).origin.line).toBe('second')
  })

  it('while it lands, whoever said that no round goes on', async () => {
    await lines.finish('fee', 'lands')
    expect(await take('second')).toEqual({ kind: 'refused', reason: 'landing' })
  })
})
