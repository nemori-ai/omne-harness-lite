import { writeFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt, RelativePath } from '@omne-harness/workspace-contract'
import type { Instant } from './disk.ts'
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
      rework: { kind: 'clashing', clashes: [{ path: 'src/gone.ts', kind: 'gone-and-changed' }] },
    })
  })

  it('and it still comes from the copy when the agent never answers', async () => {
    await put(fee.directory, DONE)
    shop.inInstantOf('src/cart.ts', withLine(8, 'a person'))
    await settled()
    here.clock.now += 3_600_000
    await lines.work(at)
    const { state, why } = await here.recordOf(fee.copy)
    expect([state, why]).toEqual([{ kind: 'unfinished' }, { kind: 'out-of-time' }])
    expect(await shop.landings()).toMatchObject([{ isPartly: true, files: { count: 3 } }])
    expect(await settled()).toMatchObject({ kind: 'landed' })
    expect((await filesOf(root))['src/cart.ts']).toBe(withLine(8, 'a person', withLine(2, 'fee')))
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
