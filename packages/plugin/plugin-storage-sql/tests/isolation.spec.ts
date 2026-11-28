// A plugin reads only its own keys in its own tenant; lists are pages in key order; a clear takes one plugin's keys.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { openPluginWorld, type PluginWorld } from './world.ts'

let world: PluginWorld
beforeAll(async () => {
  world = await openPluginWorld()
})
afterAll(async () => {
  await world.close()
})

it('two plugins and two tenants with the same key each read their own', async () => {
  const { data } = world
  await data.put('a', 'notes', 'k', 'a-notes')
  await data.put('a', 'other', 'k', 'a-other')
  await data.put('b', 'notes', 'k', 'b-notes')
  expect(await data.get('a', 'notes', 'k')).toEqual({ ok: { found: true, value: 'a-notes' } })
  expect(await data.get('a', 'other', 'k')).toEqual({ ok: { found: true, value: 'a-other' } })
  expect(await data.get('b', 'notes', 'k')).toEqual({ ok: { found: true, value: 'b-notes' } })
  expect(await data.get('b', 'other', 'k')).toEqual({ ok: { found: false } })
  expect(await data.clear('a', 'notes')).toEqual({ ok: { deleted: 1 } })
  expect(await data.get('a', 'other', 'k')).toEqual({ ok: { found: true, value: 'a-other' } })
  expect(await data.get('b', 'notes', 'k')).toEqual({ ok: { found: true, value: 'b-notes' } })
})

it('lists keys under a prefix in order, a page at a time, each with its kind, size and last write', async () => {
  const { data } = world
  for (const key of ['day/1', 'day/2', 'day/3', 'dz', 'cache']) await data.put('a', 'pages', key, 1)
  await data.write('a', 'pages', 'day/0', Uint8Array.from([1, 2]), false)
  const first = await data.list('a', 'pages', { prefix: 'day/', after: '', limit: 2 })
  expect(first).toEqual({
    ok: {
      entries: [
        { key: 'day/0', kind: 'bytes', bytes: 2, updated: 1_700_000_000_000 },
        { key: 'day/1', kind: 'data', bytes: 1, updated: 1_700_000_000_000 },
      ],
      next: 'day/1',
    },
  })
  const second = await data.list('a', 'pages', { prefix: 'day/', after: 'day/1', limit: 2 })
  expect(second).toEqual({
    ok: {
      entries: [
        { key: 'day/2', kind: 'data', bytes: 1, updated: 1_700_000_000_000 },
        { key: 'day/3', kind: 'data', bytes: 1, updated: 1_700_000_000_000 },
      ],
      next: null,
    },
  })
  expect(await data.describe('a', 'pages')).toEqual({
    ok: { entries: 6, bytes: 7, updated: 1_700_000_000_000 },
  })
  expect(await data.describe('a', 'nothing')).toEqual({
    ok: { entries: 0, bytes: 0, updated: null },
  })
})
