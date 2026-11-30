// Table one of the run's formal note: one key of a plugin's data, in each state, under each operation.
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PluginData } from '@omne-harness/plugin-storage-sql'
import { openPluginWorld, type PluginWorld } from './world.ts'

type State = 'none' | 'data' | 'bytes'
type Op = 'get' | 'put' | 'write' | 'append' | 'read' | 'delete' | 'clear'

let world: PluginWorld
beforeAll(async () => {
  world = await openPluginWorld()
})
afterAll(async () => {
  await world.close()
})

const bytes = (...values: number[]) => Uint8Array.from(values)

async function stateOf(data: PluginData, plugin: string, key: string) {
  const got = await data.get('a', plugin, key)
  if ('refused' in got && got.refused === 'is-bytes') {
    const read = await data.read('a', plugin, key, { offset: 0, length: 1024 })
    return 'ok' in read && read.ok.found ? { bytes: [...read.ok.data] } : read
  }
  return 'ok' in got ? (got.ok.found ? { data: got.ok.value } : 'none') : got
}

async function setUp(data: PluginData, plugin: string, state: State) {
  if (state === 'data') expect(await data.put('a', plugin, 'k', { n: 1 })).toEqual({ ok: null })
  if (state === 'bytes')
    expect(await data.write('a', plugin, 'k', bytes(1, 2, 3), false)).toEqual({ ok: { bytes: 3 } })
}

const run: Record<Op, (data: PluginData, plugin: string) => Promise<unknown>> = {
  get: (data, plugin) => data.get('a', plugin, 'k'),
  put: (data, plugin) => data.put('a', plugin, 'k', { n: 2 }),
  write: (data, plugin) => data.write('a', plugin, 'k', bytes(9, 9), false),
  append: (data, plugin) => data.write('a', plugin, 'k', bytes(7), true),
  read: (data, plugin) => data.read('a', plugin, 'k', { offset: 0, length: 1024 }),
  delete: (data, plugin) => data.delete('a', plugin, 'k'),
  clear: (data, plugin) => data.clear('a', plugin),
}

const read = (...values: number[]) => ({
  ok: { found: true, data: Buffer.from(values), bytes: values.length, next: null },
})

const CELLS: readonly (readonly [State, Op, unknown, unknown])[] = [
  ['none', 'get', { ok: { found: false } }, 'none'],
  ['none', 'put', { ok: null }, { data: { n: 2 } }],
  ['none', 'write', { ok: { bytes: 2 } }, { bytes: [9, 9] }],
  ['none', 'append', { ok: { bytes: 1 } }, { bytes: [7] }],
  ['none', 'read', { ok: { found: false } }, 'none'],
  ['none', 'delete', { ok: { deleted: false } }, 'none'],
  ['none', 'clear', { ok: { deleted: 0 } }, 'none'],
  ['data', 'get', { ok: { found: true, value: { n: 1 } } }, { data: { n: 1 } }],
  ['data', 'put', { ok: null }, { data: { n: 2 } }],
  ['data', 'write', { ok: { bytes: 2 } }, { bytes: [9, 9] }],
  ['data', 'append', { refused: 'not-bytes' }, { data: { n: 1 } }],
  ['data', 'read', { refused: 'not-bytes' }, { data: { n: 1 } }],
  ['data', 'delete', { ok: { deleted: true } }, 'none'],
  ['data', 'clear', { ok: { deleted: 1 } }, 'none'],
  ['bytes', 'get', { refused: 'is-bytes' }, { bytes: [1, 2, 3] }],
  ['bytes', 'put', { ok: null }, { data: { n: 2 } }],
  ['bytes', 'write', { ok: { bytes: 2 } }, { bytes: [9, 9] }],
  ['bytes', 'append', { ok: { bytes: 4 } }, { bytes: [1, 2, 3, 7] }],
  ['bytes', 'read', read(1, 2, 3), { bytes: [1, 2, 3] }],
  ['bytes', 'delete', { ok: { deleted: true } }, 'none'],
  ['bytes', 'clear', { ok: { deleted: 1 } }, 'none'],
]

it.each(CELLS)(
  'a key in state %s, under %s: answers and leaves the key as the table says',
  async (state, op, answer, after) => {
    const plugin = `p-${state}-${op}`
    await setUp(world.data, plugin, state)
    expect(await run[op](world.data, plugin)).toEqual(answer)
    expect(await stateOf(world.data, plugin, 'k')).toEqual(after)
  },
)

it('reads bytes from an offset: at the length an empty piece and no next one, past it a refusal', async () => {
  await world.data.write('a', 'offsets', 'k', bytes(1, 2, 3), false)
  const at = (offset: number, length = 1024) =>
    world.data.read('a', 'offsets', 'k', { offset, length })
  expect(await at(1, 1)).toEqual({ ok: { found: true, data: Buffer.from([2]), bytes: 3, next: 2 } })
  expect(await at(3)).toEqual({ ok: { found: true, data: Buffer.from([]), bytes: 3, next: null } })
  expect(await at(4)).toEqual({ refused: 'past-end' })
})
