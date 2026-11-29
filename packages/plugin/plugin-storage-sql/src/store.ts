import { randomUUID } from 'node:crypto'
import type { CommitResultV2, JsonValue, SqlIdentity, SqlStorage } from '@omne-harness/sql-contract'
import {
  CHUNK_BYTES,
  CHUNKS_PER_COMMAND,
  HANDLER,
  PARTICIPANT,
  PROTOCOL,
  type Chunk,
  type Expected,
  type ReadName,
  type ScriptName,
} from './schema.ts'

/** Where one tenant's plugin data is stored, and under which storage combination. */
export type TenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>

export type PluginDataOptions = Readonly<{
  storage: SqlStorage
  bind(tenant: string): Promise<TenantBinding | null>
  now?: () => number
}>

export type Refusal = 'not-bytes' | 'is-bytes' | 'past-end'
export type DataAnswer<T> =
  | Readonly<{ ok: T }>
  | Readonly<{ refused: Refusal }>
  | Readonly<{ unavailable: string }>
  | Readonly<{ unknown: true }>

export type Found<T> = Readonly<{ found: false }> | (Readonly<{ found: true }> & T)
export type ListedEntry = Readonly<{
  key: string
  kind: 'data' | 'bytes'
  bytes: number
  updated: number
}>
export type ReadPage = Readonly<{ data: Uint8Array; next: number | null; bytes: number }>
export type Page = Readonly<{ prefix: string; after: string; limit: number }>
export type Described = Readonly<{ entries: number; bytes: number; updated: number | null }>

/** The data of each plugin, found by tenant, plugin and key. Every answer says what happened; a write that is not known is not done again. */
export type PluginData = Readonly<{
  get(tenant: string, plugin: string, key: string): Promise<DataAnswer<Found<{ value: JsonValue }>>>
  put(tenant: string, plugin: string, key: string, value: JsonValue): Promise<DataAnswer<null>>
  write(
    tenant: string,
    plugin: string,
    key: string,
    data: Uint8Array,
    append: boolean,
  ): Promise<DataAnswer<Readonly<{ bytes: number }>>>
  read(
    tenant: string,
    plugin: string,
    key: string,
    at: Readonly<{ offset: number; length: number }>,
  ): Promise<DataAnswer<Found<ReadPage>>>
  delete(
    tenant: string,
    plugin: string,
    key: string,
  ): Promise<DataAnswer<Readonly<{ deleted: boolean }>>>
  list(
    tenant: string,
    plugin: string,
    page: Page,
  ): Promise<DataAnswer<Readonly<{ entries: readonly ListedEntry[]; next: string | null }>>>
  clear(tenant: string, plugin: string): Promise<DataAnswer<Readonly<{ deleted: number }>>>
  describe(tenant: string, plugin: string): Promise<DataAnswer<Described>>
}>

type Done =
  | Readonly<{ response: unknown }>
  | Readonly<{ unavailable: string }>
  | Readonly<{ unknown: true }>
type Seen =
  | Readonly<{ output: Readonly<Record<string, unknown>> }>
  | Readonly<{ unavailable: string }>

const NO_DOMAIN = { unavailable: 'the tenant has no storage domain' } as const
const NOTHING_CHANGED = 'the storage did not take it; nothing changed'
const CHANGED = { unavailable: 'the key changed while it was written; nothing changed' } as const
const DAMAGED = { unavailable: 'the bytes of the key are not all there' } as const
const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue
const scopeOf = (tenant: string) => ({ kind: 'tenant', tenant }) as const

function oneAfterAnother() {
  const queues = new Map<string, Promise<unknown>>()
  return <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const next = (queues.get(name) ?? Promise.resolve()).then(run, run)
    const tail = next.then(
      () => undefined,
      () => undefined,
    )
    queues.set(name, tail)
    void tail.then(() => queues.get(name) === tail && queues.delete(name))
    return next
  }
}

/** Receipts whose recall is over, released with the next commit in the same domain. */
function receipts() {
  const held = new Map<string, SqlIdentity[]>()
  return {
    take(where: string): readonly SqlIdentity[] {
      const taken = held.get(where) ?? []
      held.delete(where)
      return taken
    },
    keep(where: string, identities: readonly SqlIdentity[]) {
      if (identities.length > 0) held.set(where, [...(held.get(where) ?? []), ...identities])
    },
  }
}

function storageOf(options: PluginDataOptions) {
  const held = receipts()
  const { storage } = options
  const settled = (
    where: string,
    identity: SqlIdentity,
    result: CommitResultV2 | Awaited<ReturnType<SqlStorage['query']>>,
  ): Done | null => {
    if (result.kind === 'committed') {
      held.keep(where, [identity])
      return { response: result.responses[0].reply.response }
    }
    if (result.kind === 'rolled_back') held.keep(where, [identity])
    return null
  }
  // A visible change keeps its receipt: when its answer is lost, one query says whether it landed.
  async function recalled(where: string, identity: SqlIdentity): Promise<Done> {
    try {
      const found = await storage.query(identity)
      const done = settled(where, identity, found)
      if (done !== null) return done
      if (found.kind === 'not_committed' || found.kind === 'rolled_back')
        return { unavailable: NOTHING_CHANGED }
    } catch {
      return { unknown: true }
    }
    return { unknown: true }
  }
  async function commit(
    tenant: string,
    binding: TenantBinding,
    script: ScriptName,
    command: unknown,
    visible: boolean,
  ): Promise<Done> {
    const where = `${tenant}\u0000${binding.transactionDomain}`
    const identity: SqlIdentity = {
      scope: scopeOf(tenant),
      transactionDomain: binding.transactionDomain,
      operation: `plugin.${script}`,
      protocolVersion: '2',
      operationKey: randomUUID(),
      ...(visible ? {} : { recall: 'never' as const }),
    }
    const releases = visible ? held.take(where) : []
    const lost = (): Promise<Done> | Done =>
      visible ? recalled(where, identity) : { unavailable: NOTHING_CHANGED }
    let result: CommitResultV2
    try {
      result = await storage.commit({
        identity,
        combinationVersion: binding.combinationVersion,
        manifestDigest: binding.manifestDigest,
        commands: [{ participant: PARTICIPANT, facts: { script, command: json(command) } }],
        ...(releases.length > 0 && { releases }),
      })
    } catch {
      held.keep(where, releases)
      return lost()
    }
    if (result.kind !== 'committed') held.keep(where, releases)
    const done = visible ? settled(where, identity, result) : null
    if (done !== null) return done
    if (result.kind === 'committed') return { response: result.responses[0].reply.response }
    if (result.kind === 'unknown') return lost()
    const reason = 'reason' in result ? ` ${result.reason}` : ''
    return { unavailable: `${NOTHING_CHANGED} (${result.kind}${reason})` }
  }
  async function read(
    tenant: string,
    binding: TenantBinding,
    name: ReadName,
    request: object,
  ): Promise<Seen> {
    const requestKey = randomUUID()
    try {
      const result = await storage.read({
        domain: { scope: scopeOf(tenant), transactionDomain: binding.transactionDomain },
        handler: HANDLER,
        protocol: PROTOCOL,
        requestKey,
        input: json({ read: name, ...request }),
      })
      if (result.kind !== 'read' || result.requestKey !== requestKey)
        return { unavailable: `the storage did not answer the read (${result.kind})` }
      return { output: result.output as Readonly<Record<string, unknown>> }
    } catch (error) {
      return { unavailable: `the storage did not answer the read: ${String(error)}` }
    }
  }
  return { commit, read }
}

const toBase64 = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')

/** The pieces of `head` followed by `data`, numbered from `first`: only the first piece can hold bytes of both. */
function piecesOf(head: Uint8Array, data: Uint8Array, first: number) {
  const size = head.length + data.length
  const count = Math.ceil(size / CHUNK_BYTES)
  const at = (index: number): Chunk => {
    const from = index * CHUNK_BYTES
    const to = Math.min(size, from + CHUNK_BYTES)
    const part =
      from >= head.length
        ? data.subarray(from - head.length, to - head.length)
        : Buffer.concat([
            head.subarray(from, Math.min(to, head.length)),
            data.subarray(0, Math.max(0, to - head.length)),
          ])
    return { seq: first + index, data: toBase64(part) }
  }
  const groups = Math.max(1, Math.ceil(count / CHUNKS_PER_COMMAND))
  const group = (index: number): readonly Chunk[] => {
    const start = index * CHUNKS_PER_COMMAND
    const end = Math.min(count, start + CHUNKS_PER_COMMAND)
    return Array.from({ length: Math.max(0, end - start) }, (_, offset) => at(start + offset))
  }
  return { size, groups, group }
}

type Start = Readonly<{ generation: string; at: number; head: Uint8Array; expected: Expected }>

const answered = <T>(
  done: Done,
  ok: (response: Readonly<Record<string, unknown>>) => DataAnswer<T>,
): DataAnswer<T> =>
  'response' in done ? ok((done.response ?? {}) as Readonly<Record<string, unknown>>) : done

/** Plugin data over SQL: one storage domain per tenant, the plugin a column of every row. */
export function createSqlPluginData(options: PluginDataOptions): PluginData {
  const { commit, read } = storageOf(options)
  const now = options.now ?? Date.now
  const inTurn = oneAfterAnother()
  async function bound<T>(
    tenant: string,
    run: (binding: TenantBinding) => Promise<DataAnswer<T>>,
  ): Promise<DataAnswer<T>> {
    try {
      const binding = await options.bind(tenant)
      return binding === null ? NO_DOMAIN : await run(binding)
    } catch (error) {
      return { unavailable: `the storage domain of the tenant cannot be opened: ${String(error)}` }
    }
  }
  const changing = <T>(
    tenant: string,
    plugin: string,
    run: (binding: TenantBinding) => Promise<DataAnswer<T>>,
  ) => inTurn(`${tenant}\u0000${plugin}`, () => bound(tenant, run))

  async function startOf(
    tenant: string,
    binding: TenantBinding,
    plugin: string,
    key: string,
    append: boolean,
  ): Promise<Start | DataAnswer<never>> {
    if (!append)
      return { generation: randomUUID(), at: 0, head: new Uint8Array(), expected: { kind: 'any' } }
    const seen = await read(tenant, binding, 'tail', { plugin, key })
    if ('unavailable' in seen) return seen
    const tail = seen.output
    if (tail['kind'] === 'data') return { refused: 'not-bytes' }
    if (tail['kind'] === 'absent')
      return {
        generation: randomUUID(),
        at: 0,
        head: new Uint8Array(),
        expected: { kind: 'absent' },
      }
    if (tail['kind'] !== 'bytes') return DAMAGED
    const generation = String(tail['generation'])
    const bytes = Number(tail['bytes'])
    const head = Buffer.from(String(tail['tail']), 'base64')
    return {
      generation,
      at: bytes - head.length,
      head,
      expected: { kind: 'bytes', generation, bytes },
    }
  }

  return {
    get: (tenant, plugin, key) =>
      bound<Found<{ value: JsonValue }>>(tenant, async binding => {
        const seen = await read(tenant, binding, 'get', { plugin, key })
        if ('unavailable' in seen) return seen
        const { kind, value } = seen.output
        if (kind === 'absent') return { ok: { found: false } }
        if (kind === 'bytes') return { refused: 'is-bytes' }
        return { ok: { found: true, value: JSON.parse(String(value)) as JsonValue } }
      }),
    put: (tenant, plugin, key, value) =>
      changing(tenant, plugin, async binding => {
        const command = { plugin, key, value: JSON.stringify(value), updated: now() }
        return answered(await commit(tenant, binding, 'put', command, true), () => ({ ok: null }))
      }),
    write: (tenant, plugin, key, data, append) =>
      changing(tenant, plugin, async binding => {
        const start = await startOf(tenant, binding, plugin, key, append)
        if (!('generation' in start)) return start
        const { generation, at, head, expected } = start
        const pieces = piecesOf(head, data, at / CHUNK_BYTES)
        const bytes = at + pieces.size
        for (let index = 0; index < pieces.groups - 1; index += 1) {
          const command = { plugin, key, generation, chunks: pieces.group(index), settle: null }
          const done = await commit(tenant, binding, 'write', command, false)
          if (!('response' in done)) return { unavailable: NOTHING_CHANGED }
        }
        const settle = { bytes, updated: now(), expected }
        const command = { plugin, key, generation, chunks: pieces.group(pieces.groups - 1), settle }
        return answered(await commit(tenant, binding, 'write', command, true), response =>
          response['ok'] === 'written' ? { ok: { bytes } } : CHANGED,
        )
      }),
    read: (tenant, plugin, key, { offset, length }) =>
      bound<Found<ReadPage>>(tenant, async binding => {
        const seen = await read(tenant, binding, 'range', { plugin, key, offset, length })
        if ('unavailable' in seen) return seen
        const { kind } = seen.output
        if (kind === 'absent') return { ok: { found: false } }
        if (kind === 'data') return { refused: 'not-bytes' }
        if (kind === 'past-end') return { refused: 'past-end' }
        if (kind !== 'bytes') return DAMAGED
        const data = Buffer.from(String(seen.output['data']), 'base64')
        const bytes = Number(seen.output['bytes'])
        const end = offset + data.length
        return { ok: { found: true, data, bytes, next: end < bytes ? end : null } }
      }),
    delete: (tenant, plugin, key) =>
      changing(tenant, plugin, async binding =>
        answered(await commit(tenant, binding, 'remove', { plugin, key }, true), response => ({
          ok: { deleted: response['ok'] === true },
        })),
      ),
    list: (tenant, plugin, { prefix, after, limit }) =>
      bound(tenant, async binding => {
        const seen = await read(tenant, binding, 'list', { plugin, prefix, after, limit })
        if ('unavailable' in seen) return seen
        const rows = (seen.output['entries'] ?? []) as readonly ListedEntry[]
        const matching = rows.filter(row => row.key.startsWith(prefix))
        const more = matching.length > limit
        const entries = matching.slice(0, limit)
        return { ok: { entries, next: more ? (entries.at(-1)?.key ?? null) : null } }
      }),
    clear: (tenant, plugin) =>
      changing(tenant, plugin, async binding =>
        answered(await commit(tenant, binding, 'clear', { plugin }, true), response => ({
          ok: { deleted: Number(response['ok'] ?? 0) },
        })),
      ),
    describe: (tenant, plugin) =>
      bound(tenant, async binding => {
        const seen = await read(tenant, binding, 'describe', { plugin })
        if ('unavailable' in seen) return seen
        const { entries, bytes, updated } = seen.output
        return {
          ok: {
            entries: Number(entries),
            bytes: Number(bytes),
            updated: updated === null ? null : Number(updated),
          },
        }
      }),
  }
}
