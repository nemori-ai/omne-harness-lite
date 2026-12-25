// The port storage: what a call is refused for before the data is asked, and how each answer of the data reaches the plugin.
import { expect, it } from 'vitest'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { DataAnswer, PluginData } from '@omne-harness/plugin-storage-sql'
import { storagePort, storagePortEntry } from '../../../src/rows/plugin-storage/port.ts'
import type { KeptKey } from '../../../src/rows/plugin-storage/work-key.ts'

const asNamed: KeptKey = async (_caller, key) => key
const caller: PortCaller = { principal: 'p', tenant: 't', plugin: 'notes' }

/** Plugin data that answers each method with what the case gives, and records what it was asked. */
function dataAnswering(answer: DataAnswer<unknown>) {
  const asked: unknown[][] = []
  const method =
    (name: string) =>
    async (...args: unknown[]) => {
      asked.push([name, ...args])
      return answer as never
    }
  const names = ['get', 'put', 'write', 'read', 'delete', 'list', 'clear', 'describe'] as const
  const data = Object.fromEntries(names.map(name => [name, method(name)])) as unknown as PluginData
  return { data, asked }
}

it('each method of the port is described, and the methods are the ones the port has', () => {
  const entry = storagePortEntry(() => undefined, asNamed)
  const port = entry.item.make(caller)
  expect(Object.keys(entry.item.methods).sort()).toEqual(Object.keys(port).sort())
  expect(Object.keys(port).sort()).toEqual(['delete', 'get', 'list', 'put', 'read', 'write'])
})

it.each([
  ['get', 'not an object', 'invalid: the input is an object of the fields the method takes'],
  ['get', {}, 'invalid: key is a text that is not empty'],
  ['get', { key: '' }, 'invalid: key is a text that is not empty'],
  ['put', { key: 'k' }, 'invalid: value is the data to keep; null is a value'],
  ['write', { key: 'k', data: 'not base64!' }, 'invalid: data is the bytes in base64'],
  ['write', { key: 'k', data: 'AQ=' }, 'invalid: data is the bytes in base64'],
  ['write', { key: 'k', data: 'AQ==', append: 'yes' }, 'invalid: append is true or false'],
  [
    'read',
    { key: 'k', offset: -1 },
    'invalid: offset is a whole number of at least 0, length one of at least 1',
  ],
  [
    'read',
    { key: 'k', length: 0 },
    'invalid: offset is a whole number of at least 0, length one of at least 1',
  ],
  [
    'list',
    { limit: 1.5 },
    'invalid: prefix and after are texts, limit a whole number of at least 1',
  ],
  [
    'list',
    { prefix: 3 },
    'invalid: prefix and after are texts, limit a whole number of at least 1',
  ],
] as const)('%s with %j is refused before the data is asked', async (method, input, reason) => {
  const { data, asked } = dataAnswering({ ok: null })
  const port = storagePort(() => data, asNamed)(caller)
  expect(await port[method]!(input as never)).toEqual({ outcome: 'refused', reason })
  expect(asked).toEqual([])
})

it('asks the data for the tenant and the plugin of the caller, with the defaults of read and list', async () => {
  const { data, asked } = dataAnswering({ ok: { found: false } })
  const port = storagePort(() => data, asNamed)(caller)
  await port['read']!({ key: 'k' })
  await port['read']!({ key: 'k', offset: 3, length: 9_000_000 })
  await port['list']!({})
  await port['list']!({ prefix: 'day/', after: 'day/1', limit: 5000 })
  await port['write']!({ key: 'k', data: 'AQID', append: true })
  expect(asked).toEqual([
    ['read', 't', 'notes', 'k', { offset: 0, length: 1024 * 1024 }],
    ['read', 't', 'notes', 'k', { offset: 3, length: 4 * 1024 * 1024 }],
    ['list', 't', 'notes', { prefix: '', after: '', limit: 100 }],
    ['list', 't', 'notes', { prefix: 'day/', after: 'day/1', limit: 1000 }],
    ['write', 't', 'notes', 'k', Buffer.from([1, 2, 3]), true],
  ])
})

it.each([
  [
    { refused: 'not-bytes' },
    { outcome: 'refused', reason: 'not-bytes: the key holds data, not bytes; read it with get' },
  ],
  [
    { refused: 'is-bytes' },
    { outcome: 'refused', reason: 'is-bytes: the key holds bytes; read them with read' },
  ],
  [
    { refused: 'past-end' },
    { outcome: 'refused', reason: 'past-end: the offset is past the last byte of the key' },
  ],
  [
    { unavailable: 'the tenant has no storage domain' },
    { outcome: 'unavailable', reason: 'the tenant has no storage domain' },
  ],
  [{ unknown: true }, { outcome: 'unknown' }],
] as const)('an answer %j of the data reaches the plugin as %j', async (answer, told) => {
  const { data } = dataAnswering(answer)
  const port = storagePort(() => data, asNamed)(caller)
  expect(await port['get']!({ key: 'k' })).toEqual(told)
})

it('reads come back in base64 with where to read on; a port whose data is not there says so', async () => {
  const page = { ok: { found: true, data: Buffer.from([1, 2, 3]), next: 3, bytes: 9 } } as const
  const { data } = dataAnswering(page)
  const port = storagePort(() => data, asNamed)(caller)
  expect(await port['read']!({ key: 'k' })).toEqual({
    outcome: 'done',
    value: { found: true, data: 'AQID', next: 3, bytes: 9 },
  })
  const gone = storagePort(() => undefined, asNamed)(caller)
  expect(await gone['get']!({ key: 'k' })).toEqual({
    outcome: 'unavailable',
    reason: 'the plugin data is not there now',
  })
})

it.each([
  ['get', {}],
  ['put', { value: 1 }],
  ['write', { data: 'AQID' }],
  ['read', {}],
  ['delete', {}],
] as const)(
  '%s reaches the key the data has for the one named, or nothing while that cannot be told',
  async (method, fields) => {
    const { data, asked } = dataAnswering({ ok: { found: false } })
    const input = { ...fields, key: 'focus/ses-2' }
    const kept: KeptKey = async ({ tenant, plugin }, key) => `${tenant}.${plugin}.${key}`
    await storagePort(() => data, kept)(caller)[method]!(input as never)
    expect(asked.map(call => call[3])).toEqual(['t.notes.focus/ses-2'])
    const untold = storagePort(
      () => data,
      async () => undefined,
    )(caller)
    expect(await untold[method]!(input as never)).toEqual({
      outcome: 'unavailable',
      reason: 'the session the key names cannot be read now',
    })
    expect(asked).toHaveLength(1)
  },
)
