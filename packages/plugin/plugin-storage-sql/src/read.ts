import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { describePlugin, listEntries, loadChunks, loadEntry, type SqlPort } from './rows.ts'
import { CHUNK_BYTES, HANDLER, PROTOCOL, READS, type ReadName } from './schema.ts'

type ReadRequest = Readonly<{
  read: ReadName
  plugin: string
  key: string
  offset: number
  length: number
  prefix: string
  after: string
  limit: number
}>

const base64 = (parts: readonly Uint8Array[], from: number, to: number) =>
  Buffer.concat(parts).subarray(from, to).toString('base64')

/** The bytes of one key from `offset`, at most `length` of them, read in one snapshot with the row that says how many there are. */
function range(port: SqlPort, request: ReadRequest) {
  const entry = loadEntry(port, request.plugin, request.key)
  if (entry === null) return { kind: 'absent' }
  if (entry.kind === 'data') return { kind: 'data' }
  if (request.offset > entry.bytes) return { kind: 'past-end', bytes: entry.bytes }
  const end = Math.min(entry.bytes, request.offset + request.length)
  if (end === request.offset) return { kind: 'bytes', bytes: entry.bytes, data: '' }
  const first = Math.floor(request.offset / CHUNK_BYTES)
  const last = Math.floor((end - 1) / CHUNK_BYTES)
  const parts = loadChunks(port, request.plugin, request.key, entry.generation, first, last)
  if (parts.length === 0) return { kind: 'damaged' }
  const at = first * CHUNK_BYTES
  return { kind: 'bytes', bytes: entry.bytes, data: base64(parts, request.offset - at, end - at) }
}

/** What an append starts from: the generation, the length, and the bytes of the last piece that is not full. */
function tail(port: SqlPort, request: ReadRequest) {
  const entry = loadEntry(port, request.plugin, request.key)
  if (entry === null) return { kind: 'absent' }
  if (entry.kind === 'data') return { kind: 'data' }
  const kept = entry.bytes % CHUNK_BYTES
  const seq = Math.floor(entry.bytes / CHUNK_BYTES)
  const parts =
    kept === 0 ? [] : loadChunks(port, request.plugin, request.key, entry.generation, seq, seq)
  if (kept > 0 && parts.length === 0) return { kind: 'damaged' }
  const { generation, bytes } = entry
  return { kind: 'bytes', generation, bytes, tail: base64(parts, 0, kept) }
}

const RUN: Record<ReadName, (port: SqlPort, request: ReadRequest) => unknown> = {
  get(port, request) {
    const entry = loadEntry(port, request.plugin, request.key)
    if (entry === null) return { kind: 'absent' }
    return entry.kind === 'data' ? { kind: 'data', value: entry.value } : { kind: 'bytes' }
  },
  tail,
  range,
  list(port, request) {
    return {
      entries: listEntries(port, request.plugin, request.prefix, request.after, request.limit + 1),
    }
  },
  describe(port, request) {
    return describePlugin(port, request.plugin)
  },
}

/** The requests come from this member's own store; only the name of the read is checked. */
export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    const request = input as ReadRequest
    if (!READS.includes(request.read)) return { kind: 'failed', diagnostic: 'unknown_plugin_read' }
    return { kind: 'read', output: RUN[request.read](port, request) as JsonValue }
  },
} satisfies ReadHandlerModule
