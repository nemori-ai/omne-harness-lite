// Bytes past what one commit carries: laid down in pieces over several commits, visible all at once.
import { createHash } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'
import type { PluginData } from '@omne-harness/plugin-storage-sql'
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

const KIB = 1024
const pattern = (size: number, seed: number) =>
  Uint8Array.from({ length: size }, (_, at) => (at * 31 + seed) % 251)
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function readAll(data: PluginData, plugin: string, key: string, length: number) {
  const parts: Uint8Array[] = []
  let offset: number | null = 0
  let pages = 0
  while (offset !== null) {
    const page = await data.read('a', plugin, key, { offset, length })
    if (!('ok' in page) || !page.ok.found) throw new Error(JSON.stringify(page))
    parts.push(page.ok.data)
    offset = page.ok.next
    pages += 1
  }
  return { bytes: Buffer.concat(parts), pages }
}

it('a write of 1300 KiB lands in three commits, two of pieces and one that makes it visible, and reads back whole in pages', async () => {
  const world = await open()
  const body = pattern(1300 * KIB, 7)
  expect(await world.data.write('a', 'p', 'big', body, false)).toEqual({
    ok: { bytes: 1300 * KIB },
  })
  expect(world.commits()).toMatchObject({ pieces: 2, visible: 1 })
  const back = await readAll(world.data, 'p', 'big', 300 * KIB)
  expect(back.pages).toBe(5)
  expect(digest(back.bytes)).toBe(digest(body))
})

it('appends that cross a piece boundary keep every byte, in order', async () => {
  const world = await open()
  const first = pattern(200 * KIB + 5, 1)
  const second = pattern(100 * KIB, 2)
  const third = pattern(600 * KIB + 3, 3)
  expect(await world.data.write('a', 'p', 'log', first, true)).toEqual({
    ok: { bytes: first.length },
  })
  const total = first.length + second.length
  expect(await world.data.write('a', 'p', 'log', second, true)).toEqual({ ok: { bytes: total } })
  const all = total + third.length
  expect(await world.data.write('a', 'p', 'log', third, true)).toEqual({ ok: { bytes: all } })
  const back = await readAll(world.data, 'p', 'log', 1024 * KIB)
  expect(digest(back.bytes)).toBe(digest(Buffer.concat([first, second, third])))
})

it('a new write replaces old bytes whole: no old piece is read after it, shorter or longer', async () => {
  const world = await open()
  await world.data.write('a', 'p', 'k', pattern(700 * KIB, 4), false)
  const shorter = pattern(10, 5)
  expect(await world.data.write('a', 'p', 'k', shorter, false)).toEqual({ ok: { bytes: 10 } })
  expect(digest((await readAll(world.data, 'p', 'k', KIB)).bytes)).toBe(digest(shorter))
  const longer = pattern(300 * KIB, 6)
  await world.data.write('a', 'p', 'k', longer, false)
  expect(digest((await readAll(world.data, 'p', 'k', 1024 * KIB)).bytes)).toBe(digest(longer))
})

it('an empty write makes a key of no bytes; reading it answers an empty piece with no next one', async () => {
  const world = await open()
  expect(await world.data.write('a', 'p', 'empty', new Uint8Array(), false)).toEqual({
    ok: { bytes: 0 },
  })
  expect(await world.data.read('a', 'p', 'empty', { offset: 0, length: KIB })).toEqual({
    ok: { found: true, data: Buffer.from([]), bytes: 0, next: null },
  })
})
