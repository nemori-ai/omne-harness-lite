import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { InstanceAt, LandingId, Toward } from '@omne-harness/workspace-contract'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, line, op, put, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
beforeEach(async () => {
  const shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

let asked = 0
const move = async (landing: LandingId, toward: Toward) => {
  const operation = op(`half-${(asked += 1)}`)
  expect(await here.service.landed.move(ALICE, { operation, landing, toward, by: null })).toEqual({
    kind: 'accepted',
  })
  await lines.work(at)
}
const landed = async () => {
  for (let times = 0; times < 5; times += 1) {
    const { end } = (await lines.land('fee', at)) as { end?: { kind: string; landing: LandingId } }
    if (end?.kind === 'landed') return end.landing
  }
  throw new Error('it never landed')
}

/** The source goes away once what is not in it any more is out of the copy. */
const goesAwayMidway = () => {
  here.disk.hooks.after = async instant => {
    if (!instant.file.startsWith(fee.directory) || instant.path !== 'src/a-rate.ts') return
    delete here.disk.hooks.after
    await rename(root, `${root}-away`)
    throw new Error('and with it all that is asked of its repository')
  }
}

it.each(['lands again', 'is discarded and brought back', 'takes in before a step'])(
  'what the system took out of a copy before it stopped is no work of its agent, when it %s',
  async how => {
    await put(fee.directory, { 'src/a-rate.ts': 'rate\n' })
    const first = await landed()
    await move(first, 'out')
    await put(root, { 'src/price.ts': 'theirs\n' })
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    goesAwayMidway()
    await lines.finish('fee', 'midway')
    await lines.work(at)
    await lines.work(at)
    expect((await lines.finish('fee', 'midway')).copies[0]?.finished).toMatchObject({
      end: { kind: 'stopped', stop: { kind: 'source-gone' } },
    })
    expect(await filesOf(fee.directory)).not.toHaveProperty(['src/a-rate.ts'])
    await rename(`${root}-away`, root)

    await move(first, 'in')
    if (how.startsWith('is discarded')) {
      expect((await here.service.discard(ALICE, fee.copy)).kind).toBe('closed')
      await here.service.tidy()
      expect((await here.service.bringBack(ALICE, fee.copy)).kind).toBe('open')
    }
    const never = new AbortController().signal
    if (how.startsWith('takes in')) await here.service.takeIn(ALICE, line('fee'), fee.copy, never)
    await landed()
    expect(await filesOf(root)).toMatchObject({
      'src/a-rate.ts': 'rate\n',
      'src/price.ts': 'theirs\n',
      'src/cart.ts': withLine(2, 'fee'),
    })
  },
)

it.each(['before a step', 'when it lands'])(
  'what a person wrote in a file its agent only spells otherwise is still to come where it could not be written: %s',
  async when => {
    const cart = join(fee.directory, 'src/cart.ts')
    await rename(cart, join(fee.directory, 'src/CART.ts'))
    await put(root, { 'src/cart.ts': withLine(8, 'a person') })
    here.disk.hooks.before = async instant => {
      if (!instant.file.startsWith(fee.directory) || !/cart/iu.test(instant.path)) return
      delete here.disk.hooks.before
      await rename(join(fee.directory, 'src/CART.ts'), join(fee.directory, 'src/moved.ts'))
    }
    const never = new AbortController().signal
    if (when === 'before a step') await here.service.takeIn(ALICE, line('fee'), fee.copy, never)
    for (let times = 0; times < 3; times += 1) {
      const finished = await lines.land('fee', at)
      const isThere = Object.values(await filesOf(root)).some(text => text.includes('a person'))
      expect([times, isThere]).toEqual([times, true])
      if (JSON.stringify(finished).includes('"clashing"')) return
    }
    throw new Error('nobody was told that it was changed')
  },
)
