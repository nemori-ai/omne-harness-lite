import { afterEach, beforeEach, expect, it } from 'vitest'
import { createUpkeep } from '@omne-harness/workspace'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { smallShop, withLine, DONE, type SmallShop } from './small-shop.ts'
import { ALICE, BOB, filesOf, line, put, TERMS, type World } from './world.ts'

let shop: SmallShop
let here: World
let at: InstanceAt
beforeEach(async () => {
  shop = await smallShop()
  ;({ here, at } = shop)
})
afterEach(() => here.clear())

const upkeep = () =>
  createUpkeep(here.deps, {
    landings: here.landings(),
    closing: here.service,
    landed: here.service.landed,
  })
const standing = async (of: string, by = ALICE) => {
  const answer = await here.service.stands(by, line(of))
  if (answer.kind !== 'read') throw new Error(answer.kind)
  return answer.copies.map(({ copy, landed, left }) => ({
    state: copy.state.kind,
    landed: landed.files,
    checked: landed.checked?.kind ?? null,
    left: 'unread' in left ? left : left.first,
  }))
}

it('tells how a line stands to its source from the records, whatever its agent says', async () => {
  const nothing = { count: 0, first: [] }
  expect(await standing('fee')).toEqual([
    { state: 'open', landed: nothing, checked: null, left: [] },
  ])
  await put(shop.fee.directory, DONE)
  const left = ['src/cart.ts', 'src/fee/new.ts', 'src/gone.ts']
  expect(await standing('fee')).toMatchObject([{ landed: nothing, left }])
  await shop.lines.land('fee', at)
  await put(shop.fee.directory, { 'src/cart.ts': withLine(3, 'more', withLine(2, 'fee')) })
  expect(await standing('fee')).toMatchObject([
    { landed: { count: 3 }, checked: 'no-check', left: ['src/cart.ts'] },
  ])
  await shop.lines.land('fee', at)
  expect(await standing('fee')).toMatchObject([{ landed: { count: 3 }, left: [] }])
  expect(await standing('nobody')).toEqual([])
  expect(await standing('fee', BOB)).toEqual([])
})

it('tells who waits for the landing that is next, until it is on record or called away', async () => {
  const { attemptAt } = upkeep()
  expect(await attemptAt(at.instance)).toBeNull()
  await put(shop.fee.directory, DONE)
  await shop.lines.finish('fee', 'one')
  expect(await attemptAt(at.instance)).toMatchObject({ line: 'fee' })
  await here.service.callAway(ALICE, line('fee'), null)
  expect(await attemptAt(at.instance)).toBeNull()
  expect((await shop.lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
    end: { kind: 'called-away' },
  })
  expect(await standing('fee')).toMatchObject([{ state: 'open', left: expect.any(Array) }])
  await shop.lines.land('fee', at)
  expect(await attemptAt(at.instance)).toBeNull()
})

it('asks whoever is given the place only now whether it is waited for, before anything is done for it', async () => {
  here.terms.set('all', { ...TERMS, holdAfter: 1 })
  const coupon = await here.copyOf('coupon', at)
  await put(shop.root, { 'src/new.ts': 'by a person\n' })
  await put(shop.fee.directory, DONE)
  await put(coupon.directory, { 'src/coupon.ts': 'coupon\n' })
  await shop.lines.land('fee', at)
  await shop.lines.finish('coupon', 'one')
  const { attemptAt, step } = upkeep()
  expect(await step(at.instance)).toEqual({ kind: 'idle' })
  expect(await attemptAt(at.instance)).toBeNull()
  here.clock.now += TERMS.holdMs
  expect(await step(at.instance)).toEqual({ kind: 'more' })
  expect(await attemptAt(at.instance)).toMatchObject({ line: 'coupon' })
  await here.service.callAway(ALICE, line('coupon'), null)
  expect(await step(at.instance)).toEqual({ kind: 'idle' })
  expect(await filesOf(shop.root)).not.toHaveProperty(['src/coupon.ts'])
})

it('lets go of what was kept when its time is over, and gives the room back', async () => {
  await put(shop.fee.directory, DONE)
  const answer = await shop.lines.land('fee', at)
  if (answer.kind !== 'ended' || answer.end.kind !== 'landed') throw new Error(answer.kind)
  const { landing } = answer.end
  const { forget, figuresOf } = upkeep()
  expect(await figuresOf(shop.fee.copy, landing)).toMatchObject({
    timesSentBack: 0,
    written: { files: 3, rounds: 1, checked: 'no-check' },
  })
  const [kept] = await shop.landings()
  const checkpoints = here.copies.checkpointsOf((await here.recordOf(shop.fee.copy)).workspace)
  const read = async () =>
    (await checkpoints.read(kept!.rounds[0]!.before, 'src/gone.ts' as never, 100)).kind

  await here.service.discard(ALICE, shop.fee.copy)
  const soonest = Math.min(TERMS.keepDiscardedMs, TERMS.keepLandingMs)
  expect(await forget()).toEqual({ nextMs: here.clock.now + soonest })
  expect(await read()).toBe('file')
  here.clock.now += soonest
  await forget()
  expect(await here.store.copy(shop.fee.copy)).toEqual({ kind: 'read', value: null })
  expect(await read()).toBe('file')
  here.clock.now += TERMS.keepLandingMs
  const { nextMs } = await forget()
  await here.collect()
  expect(await read()).toBe('gone')
  expect(await shop.landings()).toMatchObject([{ isLetGo: true, files: { count: 3 } }])
  here.clock.now = nextMs!
  expect(await forget()).toEqual({ nextMs: null })
  expect(await shop.landings()).toEqual([])
})
