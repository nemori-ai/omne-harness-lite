import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import type { DataAnswer, PluginData, Refusal } from '@omne-harness/plugin-storage-sql'
import type { KeptKey } from './work-key.ts'

export const STORAGE_PORT = 'storage'
const PAGE_BYTES = 1024 * 1024
const MOST_BYTES = 4 * 1024 * 1024
const PAGE_KEYS = 100
const MOST_KEYS = 1000
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u

type Fields = Readonly<Record<string, PortData>>

const REASONS: Record<Refusal, string> = {
  'not-bytes': 'not-bytes: the key holds data, not bytes; read it with get',
  'is-bytes': 'is-bytes: the key holds bytes; read them with read',
  'past-end': 'past-end: the offset is past the last byte of the key',
}
const invalid = (why: string): PortAnswer => ({ outcome: 'refused', reason: `invalid: ${why}` })
const NO_KEY = invalid('key is a text that is not empty')

function answer<T>(got: DataAnswer<T>, value: (ok: T) => PortData): PortAnswer {
  if ('ok' in got) return { outcome: 'done', value: value(got.ok) }
  if ('refused' in got) return { outcome: 'refused', reason: REASONS[got.refused] }
  if ('unknown' in got) return { outcome: 'unknown' }
  return { outcome: 'unavailable', reason: got.unavailable }
}

const keyOf = (fields: Fields): string | undefined =>
  typeof fields['key'] === 'string' && fields['key'] !== '' ? fields['key'] : undefined
const textOr = (value: PortData | undefined, fallback: string): string | undefined =>
  value === undefined ? fallback : typeof value === 'string' ? value : undefined
/** A whole number of at least `least`, or the fallback when it is not given; undefined when it is something else. */
function countOr(value: PortData | undefined, fallback: number, least: number): number | undefined {
  if (value === undefined) return fallback
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= least
    ? value
    : undefined
}

type Method = (
  data: PluginData,
  fields: Fields,
  tenant: string,
  plugin: string,
) => Promise<PortAnswer>

const METHODS: Record<string, Method> = {
  async get(data, fields, tenant, plugin) {
    const key = keyOf(fields)
    if (key === undefined) return NO_KEY
    return answer(await data.get(tenant, plugin, key), ok =>
      ok.found ? { found: true, value: ok.value } : { found: false },
    )
  },
  async put(data, fields, tenant, plugin) {
    const key = keyOf(fields)
    if (key === undefined) return NO_KEY
    if (!('value' in fields)) return invalid('value is the data to keep; null is a value')
    return answer(await data.put(tenant, plugin, key, fields['value'] as PortData), () => ({}))
  },
  async write(data, fields, tenant, plugin) {
    const key = keyOf(fields)
    if (key === undefined) return NO_KEY
    const text = fields['data']
    if (typeof text !== 'string' || !BASE64.test(text))
      return invalid('data is the bytes in base64')
    const append = fields['append'] ?? false
    if (typeof append !== 'boolean') return invalid('append is true or false')
    const bytes = Buffer.from(text, 'base64')
    return answer(await data.write(tenant, plugin, key, bytes, append), ok => ({ bytes: ok.bytes }))
  },
  async read(data, fields, tenant, plugin) {
    const key = keyOf(fields)
    if (key === undefined) return NO_KEY
    const offset = countOr(fields['offset'], 0, 0)
    const length = countOr(fields['length'], PAGE_BYTES, 1)
    if (offset === undefined || length === undefined)
      return invalid('offset is a whole number of at least 0, length one of at least 1')
    const at = { offset, length: Math.min(length, MOST_BYTES) }
    return answer(await data.read(tenant, plugin, key, at), ok =>
      ok.found
        ? {
            found: true,
            data: Buffer.from(ok.data).toString('base64'),
            next: ok.next,
            bytes: ok.bytes,
          }
        : { found: false },
    )
  },
  async delete(data, fields, tenant, plugin) {
    const key = keyOf(fields)
    if (key === undefined) return NO_KEY
    return answer(await data.delete(tenant, plugin, key), ok => ({ deleted: ok.deleted }))
  },
  async list(data, fields, tenant, plugin) {
    const prefix = textOr(fields['prefix'], '')
    const after = textOr(fields['after'], '')
    const limit = countOr(fields['limit'], PAGE_KEYS, 1)
    if (prefix === undefined || after === undefined || limit === undefined)
      return invalid('prefix and after are texts, limit a whole number of at least 1')
    const page = { prefix, after, limit: Math.min(limit, MOST_KEYS) }
    return answer(await data.list(tenant, plugin, page), ok => ({
      entries: ok.entries,
      next: ok.next,
    }))
  },
}

/** The port `storage`: each call reads and writes the data of the plugin that made it, in the tenant that holds that plugin. */
export function storagePort(
  data: () => PluginData | undefined,
  kept: KeptKey,
): PortFactory<PortCaller> {
  return ({ tenant, plugin }) =>
    Object.fromEntries(
      Object.entries(METHODS).map(([name, method]) => [
        name,
        async (input: PortData): Promise<PortAnswer> => {
          if (typeof input !== 'object' || input === null || Array.isArray(input))
            return invalid('the input is an object of the fields the method takes')
          const store = data()
          if (store === undefined)
            return { outcome: 'unavailable', reason: 'the plugin data is not there now' }
          const fields = input as Fields
          const named = keyOf(fields)
          if (named === undefined) return method(store, fields, tenant, plugin)
          const key = await kept({ tenant, plugin }, named)
          return key === undefined
            ? { outcome: 'unavailable', reason: 'the session the key names cannot be read now' }
            : method(store, { ...fields, key }, tenant, plugin)
        },
      ]),
    )
}

const REFUSALS =
  'refused with invalid (a field is wrong), unavailable (the storage cannot answer; nothing changed), unknown (it may have changed; it is not done again)'

export const storagePortEntry = (data: () => PluginData | undefined, kept: KeptKey) => ({
  point: PORTS_POINT,
  key: STORAGE_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${STORAGE_PORT}@plugin-storage`,
  item: {
    make: storagePort(data, kept),
    methods: {
      get: {
        takes: {
          kind: 'object',
          fields: { key: { shape: { kind: 'text' }, says: 'the key under this plugin' } },
        },
        answers: `done with { found: false } or { found: true, value }; refused with is-bytes when the key holds bytes; ${REFUSALS}`,
      },
      put: {
        takes: {
          kind: 'object',
          fields: {
            key: { shape: { kind: 'text' }, says: 'the key under this plugin' },
            value: { shape: { kind: 'json' }, says: 'any data, kept as it is' },
          },
        },
        answers: `done with {}; ${REFUSALS}`,
      },
      write: {
        takes: {
          kind: 'object',
          fields: {
            key: { shape: { kind: 'text' }, says: 'the key under this plugin' },
            data: { shape: { kind: 'text' }, says: 'the bytes in base64' },
            append: {
              shape: { kind: 'boolean' },
              optional: true,
              says: 'adds them after the bytes the key has',
            },
          },
        },
        answers: `done with { bytes }, how many bytes the key holds now; refused with not-bytes when append meets a key that holds data; ${REFUSALS}`,
      },
      read: {
        takes: {
          kind: 'object',
          fields: {
            key: { shape: { kind: 'text' }, says: 'the key under this plugin' },
            offset: { shape: { kind: 'integer' }, optional: true, says: 'from here; 0' },
            length: {
              shape: { kind: 'integer' },
              optional: true,
              says: 'at most this many bytes; 1 MiB, and at most 4 MiB in one answer',
            },
          },
        },
        answers: `done with { found: false } or { found: true, data, next, bytes }: data in base64, next the offset to read on from or null at the end, bytes the length of the key; refused with not-bytes or past-end; ${REFUSALS}`,
      },
      delete: {
        takes: {
          kind: 'object',
          fields: { key: { shape: { kind: 'text' }, says: 'the key under this plugin' } },
        },
        answers: `done with { deleted }: false when there was no such key; ${REFUSALS}`,
      },
      list: {
        takes: {
          kind: 'object',
          fields: {
            prefix: { shape: { kind: 'text' }, optional: true, says: 'keys that start with it' },
            after: { shape: { kind: 'text' }, optional: true, says: 'the key to list after' },
            limit: {
              shape: { kind: 'integer' },
              optional: true,
              says: 'at most this many; 100, and at most 1000 in one answer',
            },
          },
        },
        answers: `done with { entries: [{ key, kind, bytes, updated }], next }: next is the key to list after, or null at the end; ${REFUSALS}`,
      },
    },
    example: '{"port": "storage", "method": "get", "input": {"key": "drafts/today"}}',
  } satisfies PortItem,
})
