import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { CHUNK_BYTES, type Chunk, type Expected } from './schema.ts'

/** One statement at a time, inside the transaction of a commit or of a read; a read refuses a statement with no LIMIT. */
export type SqlPort = Readonly<{ execute(sql: string, params: readonly SqlValue[]): QueryRows }>

export type EntryRow = Readonly<{
  kind: 'data' | 'bytes'
  value: string | null
  bytes: number
  generation: string
  updated: number
}>

export type ListedRow = Readonly<{ key: string; kind: string; bytes: number; updated: number }>

export function loadEntry(port: SqlPort, plugin: string, key: string): EntryRow | null {
  const found = port.execute(
    'SELECT kind, value, bytes, generation, updated FROM plugin_entries WHERE plugin = ? AND key = ? LIMIT 1',
    [plugin, key],
  ).rows[0]
  if (found === undefined) return null
  return {
    kind: found[0] === 'bytes' ? 'bytes' : 'data',
    value: found[1] === null ? null : String(found[1]),
    bytes: Number(found[2]),
    generation: String(found[3]),
    updated: Number(found[4]),
  }
}

const dropChunks = (port: SqlPort, plugin: string, key: string) =>
  port.execute('DELETE FROM plugin_chunks WHERE plugin = ? AND key = ?', [plugin, key])

export function saveData(
  port: SqlPort,
  plugin: string,
  key: string,
  value: string,
  updated: number,
) {
  port.execute(
    "INSERT OR REPLACE INTO plugin_entries (plugin, key, kind, value, bytes, generation, updated) VALUES (?, ?, 'data', ?, ?, '', ?)",
    [plugin, key, value, Buffer.byteLength(value, 'utf8'), updated],
  )
  dropChunks(port, plugin, key)
}

export function putChunks(
  port: SqlPort,
  plugin: string,
  key: string,
  generation: string,
  chunks: readonly Chunk[],
) {
  for (const { seq, data } of chunks)
    port.execute(
      'INSERT OR REPLACE INTO plugin_chunks (plugin, key, generation, seq, data) VALUES (?, ?, ?, ?, ?)',
      [plugin, key, generation, seq, Buffer.from(data, 'base64')],
    )
}

export function meets(entry: EntryRow | null, expected: Expected): boolean {
  if (expected.kind === 'any') return true
  if (expected.kind === 'absent') return entry === null
  return (
    entry?.kind === 'bytes' &&
    entry.generation === expected.generation &&
    entry.bytes === expected.bytes
  )
}

export function piecesComplete(
  port: SqlPort,
  plugin: string,
  key: string,
  generation: string,
  bytes: number,
): boolean {
  const wanted = Math.ceil(bytes / CHUNK_BYTES)
  const [row] = port.execute(
    'SELECT COUNT(*) FROM plugin_chunks WHERE plugin = ? AND key = ? AND generation = ? AND seq < ? LIMIT 1',
    [plugin, key, generation, wanted],
  ).rows
  return Number(row?.[0] ?? 0) === wanted
}

/** The key now holds `bytes` bytes of this generation; pieces of another generation or past the end go. */
export function settleBytes(
  port: SqlPort,
  plugin: string,
  key: string,
  generation: string,
  bytes: number,
  updated: number,
) {
  port.execute(
    "INSERT OR REPLACE INTO plugin_entries (plugin, key, kind, value, bytes, generation, updated) VALUES (?, ?, 'bytes', NULL, ?, ?, ?)",
    [plugin, key, bytes, generation, updated],
  )
  port.execute(
    'DELETE FROM plugin_chunks WHERE plugin = ? AND key = ? AND (generation <> ? OR seq >= ?)',
    [plugin, key, generation, Math.ceil(bytes / CHUNK_BYTES)],
  )
}

export function removeEntry(port: SqlPort, plugin: string, key: string): boolean {
  const removed = port.execute('DELETE FROM plugin_entries WHERE plugin = ? AND key = ?', [
    plugin,
    key,
  ]).changes
  dropChunks(port, plugin, key)
  return removed > 0n
}

export function clearPlugin(port: SqlPort, plugin: string): number {
  const removed = port.execute('DELETE FROM plugin_entries WHERE plugin = ?', [plugin]).changes
  port.execute('DELETE FROM plugin_chunks WHERE plugin = ?', [plugin])
  return Number(removed)
}

export function loadChunks(
  port: SqlPort,
  plugin: string,
  key: string,
  generation: string,
  first: number,
  last: number,
): readonly Uint8Array[] {
  const rows = port.execute(
    'SELECT seq, data FROM plugin_chunks WHERE plugin = ? AND key = ? AND generation = ? AND seq >= ? AND seq <= ? ORDER BY seq LIMIT ?',
    [plugin, key, generation, first, last, last - first + 1],
  ).rows
  return rows.every((row, at) => Number(row[0]) === first + at)
    ? rows.map(row => row[1] as Uint8Array)
    : []
}

export function listEntries(
  port: SqlPort,
  plugin: string,
  prefix: string,
  after: string,
  limit: number,
): readonly ListedRow[] {
  return port
    .execute(
      'SELECT key, kind, bytes, updated FROM plugin_entries WHERE plugin = ? AND key >= ? AND key > ? ORDER BY key LIMIT ?',
      [plugin, prefix, after, limit],
    )
    .rows.map(row => ({
      key: String(row[0]),
      kind: String(row[1]),
      bytes: Number(row[2]),
      updated: Number(row[3]),
    }))
}

export function describePlugin(port: SqlPort, plugin: string) {
  const [row] = port.execute(
    'SELECT COUNT(*), COALESCE(SUM(bytes), 0), MAX(updated) FROM plugin_entries WHERE plugin = ? LIMIT 1',
    [plugin],
  ).rows
  return {
    entries: Number(row?.[0] ?? 0),
    bytes: Number(row?.[1] ?? 0),
    updated: row?.[2] === null || row?.[2] === undefined ? null : Number(row[2]),
  }
}
