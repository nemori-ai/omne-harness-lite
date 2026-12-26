// @module-tag slow
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { dyingAt } from './lines.ts'
import { DONE, smallShop, WHOLE, withLine, type SmallShop } from './small-shop.ts'
import { filesOf, put, type World } from './world.ts'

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

describe('one who does the landings may stop at any moment', () => {
  it('and the next finds the source whole, or makes it so, from what is on record', async () => {
    let stops = 0
    for (let nth = 1; ; nth += 1) {
      const before = await filesOf(root)
      await put(fee.directory, DONE)
      const pass = lines.newPass()
      await lines.finish('fee', pass)
      const dying = dyingAt(here, nth)
      await lines.work(at, dying.landings)
      if (!dying.isDead()) {
        expect(await filesOf(root)).toEqual(WHOLE)
        expect(dying.effects.filter(({ of }) => of === 'file').length).toBeGreaterThan(8)
        break
      }
      stops += 1
      const halfway = await filesOf(root)
      for (const [path, text] of Object.entries(halfway).filter(
        ([name]) => !name.includes('.omne-'),
      ))
        expect([before[path], WHOLE[path as keyof typeof WHOLE]]).toContain(text)

      await lines.work(at)
      expect([nth, await filesOf(root)]).toEqual([nth, WHOLE])
      expect((await lines.finish('fee', pass)).copies[0]?.finished).toMatchObject({
        kind: 'ended',
        end: { kind: 'landed' },
      })
      const records = await shop.landings()
      expect(records.map(({ isPartly, files }) => [isPartly, files.count])).toEqual([[false, 3]])
      expect(await shop.takenBack()).toEqual(before)
      expect(await lines.finish('fee', lines.newPass())).toMatchObject({
        copies: [{ finished: { kind: 'nothing-to-land' } }],
      })
      await here.clear()
      await setUp()
    }
    expect(stops).toBeGreaterThan(12)
  }, 240_000)

  it('while the source goes into the copy, and nothing of either is lost, nor are marks landed', async () => {
    for (let nth = 1; ; nth += 1) {
      await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee'), 'src/price.ts': 'fee price\n' })
      const theirs = { 'src/cart.ts': withLine(5, 'theirs'), 'src/other.ts': 'other\n' }
      await put(root, theirs)
      const source = await filesOf(root)
      const pass = lines.newPass()
      await lines.finish('fee', pass)
      const dying = dyingAt(here, nth)
      await lines.work(at, dying.landings)
      if (dying.isDead()) await lines.work(at)
      const { copies } = await lines.finish('fee', pass)
      expect(copies[0]?.finished).toMatchObject({
        end: { kind: 'sent-back', rework: { kind: 'clashing', count: 1 } },
      })
      expect(await filesOf(root)).toEqual(source)
      const copy = await filesOf(fee.directory)
      expect(copy).toMatchObject({ 'src/price.ts': 'fee price\n', 'src/other.ts': 'other\n' })
      expect(copy['src/cart.ts']?.match(/^(?:<<<<<<<|>>>>>>>|fee|theirs)/gmu)).toEqual([
        '<<<<<<<',
        'fee',
        'theirs',
        '>>>>>>>',
      ])
      await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee, theirs') })
      expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
      if (!dying.isDead()) break
      await here.clear()
      await setUp()
    }
  }, 240_000)
})

describe('a person writes in the instant the system writes the same file', () => {
  it.each(['src/cart.ts', 'src/gone.ts', 'src/fee/new.ts'])(
    'and the system stops right then, before it put what they wrote to %s aside',
    async path => {
      const theirs = path === 'src/cart.ts' ? withLine(8, 'a person') : 'a person\n'
      let times = 0
      for (let nth = 1; ; nth += 1) {
        await put(fee.directory, DONE)
        const wrote = shop.inInstantOf(path, theirs)
        await lines.finish('fee', 'one')
        const dying = dyingAt(here, nth, true)
        await lines.work(at, dying.landings)
        delete here.disk.hooks.between
        if (wrote()) {
          const lastOf = times === 1 ? nth : -1
          times += 1
          await lines.work(at)
          const { copies } = await lines.finish('fee', 'one')
          const [source, copy] = [await filesOf(root), await filesOf(fee.directory)]
          expect([nth, copies[0]?.finished.kind]).toEqual([nth, 'ended'])
          const isAnswerLost = dying.effects.at(-1)?.when === 'after' && nth === lastOf
          if (isAnswerLost)
            expect([...here.disk.kept.values()].map(({ bytes }) => String(bytes))).toEqual([theirs])
          else
            expect([nth, `${source[path]} ${copy[path]}`]).toEqual([
              nth,
              expect.stringContaining('a person'),
            ])
        }
        if (!dying.isDead()) break
        await here.clear()
        await setUp()
      }
      expect(times).toBeGreaterThan(3)
    },
    240_000,
  )
})
