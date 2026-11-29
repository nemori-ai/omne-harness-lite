// When the storage cannot answer or its answer is lost: what the plugin is told, and that nothing is done twice.
import { afterEach, expect, it } from 'vitest'
import { openPluginWorld, type PluginWorld } from './world.ts'

const worlds: PluginWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map(world => world.close()))
})
async function open() {
  const world = await openPluginWorld()
  worlds.push(world)
  return world
}

const NOTHING_CHANGED = 'the storage did not take it; nothing changed'
const big = Uint8Array.from({ length: 600 * 1024 }, (_, at) => at % 251)

it('a visible change whose answer is lost but that landed is recalled by its identity: it answers done, and is not done again', async () => {
  const world = await open()
  await world.data.write('a', 'p', 'log', Uint8Array.from([1]), true)
  world.blur('visible', true)
  expect(await world.data.write('a', 'p', 'log', Uint8Array.from([2]), true)).toEqual({
    ok: { bytes: 2 },
  })
  expect(await world.data.read('a', 'p', 'log', { offset: 0, length: 10 })).toEqual({
    ok: { found: true, data: Buffer.from([1, 2]), bytes: 2, next: null },
  })
})

it('a visible change whose answer is lost and that did not land answers that nothing changed, and the key is as it was', async () => {
  const world = await open()
  await world.data.put('a', 'p', 'k', { n: 1 })
  world.blur('visible', false)
  expect(await world.data.put('a', 'p', 'k', { n: 2 })).toEqual({ unavailable: NOTHING_CHANGED })
  expect(await world.data.get('a', 'p', 'k')).toEqual({ ok: { found: true, value: { n: 1 } } })
})

it('pieces whose commit is not known stop the write before anything is visible, landed or not', async () => {
  for (const landed of [true, false]) {
    const world = await open()
    await world.data.write('a', 'p', 'k', Uint8Array.from([5]), false)
    world.blur('pieces', landed)
    expect(await world.data.write('a', 'p', 'k', big, false)).toEqual({
      unavailable: NOTHING_CHANGED,
    })
    expect(await world.data.read('a', 'p', 'k', { offset: 0, length: 10 })).toEqual({
      ok: { found: true, data: Buffer.from([5]), bytes: 1, next: null },
    })
  }
})

it('a tenant with no storage domain is told the storage is not there, never that a key is absent', async () => {
  const world = await open()
  world.unbind()
  const none = { unavailable: 'the tenant has no storage domain' }
  expect(await world.data.get('a', 'p', 'k')).toEqual(none)
  expect(await world.data.read('a', 'p', 'k', { offset: 0, length: 1 })).toEqual(none)
  expect(await world.data.list('a', 'p', { prefix: '', after: '', limit: 10 })).toEqual(none)
  expect(await world.data.put('a', 'p', 'k', 1)).toEqual(none)
})

it('the receipt of each visible change is released with the next one, so receipts do not pile up', async () => {
  const world = await open()
  for (let turn = 0; turn < 5; turn += 1) await world.data.put('a', 'p', `k${String(turn)}`, turn)
  expect(world.commits()).toEqual({ visible: 5, pieces: 0, released: 4 })
})
