// A write that meets another writer before its bytes become visible changes nothing and says so.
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

const CHANGED = { unavailable: 'the key changed while it was written; nothing changed' }
const big = Uint8Array.from({ length: 600 * 1024 }, (_, at) => at % 251)

it('an append whose key another writer turned into data meanwhile changes nothing; the data stays', async () => {
  const world = await open()
  await world.data.write('a', 'p', 'k', Uint8Array.from([1]), true)
  world.meanwhile(other => other.put('a', 'p', 'k', 'theirs'))
  expect(await world.data.write('a', 'p', 'k', Uint8Array.from([2]), true)).toEqual(CHANGED)
  expect(await world.data.get('a', 'p', 'k')).toEqual({ ok: { found: true, value: 'theirs' } })
})

it('a write whose pieces another writer cleared meanwhile changes nothing; the key stays cleared', async () => {
  const world = await open()
  world.meanwhile(other => other.clear('a', 'p'))
  expect(await world.data.write('a', 'p', 'k', big, false)).toEqual(CHANGED)
  expect(await world.data.read('a', 'p', 'k', { offset: 0, length: 1 })).toEqual({
    ok: { found: false },
  })
})
