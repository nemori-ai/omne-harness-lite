import { readEntrySchemaOnly } from '../entry-codec.ts'
import { segmentAt } from './segments.ts'
import { readSharedBlobs } from './shared-blobs.ts'
import { readHistoryEntryText, sharedBodyDigests } from './shared-messages.ts'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import {
  big,
  handler,
  oneRow,
  packed,
  PAGE_ROWS,
  rowsOf,
  scopeOf,
  type Executor,
} from './support.ts'

const MAX_KINDS = 64

type Page = Readonly<{
  bind: readonly string[]
  forward: boolean
  edge: bigint
  upper: bigint
  kinds: readonly string[]
}>

/** Backward the edge alone bounds a page (never past upper+1); with upper too, the planner walked down from upper. */
export function pageQuery(page: Page): Readonly<{ sql: string; params: readonly SqlValue[] }> {
  const { bind, forward, edge, upper, kinds } = page
  const bounds = forward ? 'position > ? AND position <= ?' : 'position <= ?'
  const order = `ORDER BY position ${forward ? 'ASC' : 'DESC'}`
  const within = [...bind, ...(forward ? [edge, upper] : [edge - 1n])]
  const most = BigInt(PAGE_ROWS + 1)
  // A page of each kind by its index, then the first of them all: several kinds in one IN walked back to the rarest.
  const ofKind = `SELECT position FROM (SELECT position FROM sl_entry
    WHERE tenant = ? AND session = ? AND ${bounds} AND kind = ? ${order} LIMIT ?)`
  const named = `position IN (${kinds.map(() => ofKind).join(' UNION ALL ')})`
  return {
    sql: `SELECT position, entry, bytes,
        (SELECT at FROM sl_commit_time WHERE tenant = sl_entry.tenant AND session = sl_entry.session
          AND commit_seq = sl_entry.revision LIMIT 1) AS at
      FROM sl_entry
      WHERE tenant = ? AND session = ? AND ${kinds.length === 0 ? bounds : named}
      ${order} LIMIT ?`,
    params:
      kinds.length === 0
        ? [...within, most]
        : [...bind, ...kinds.flatMap(kind => [...within, kind, most]), most],
  }
}

type Input = Readonly<{
  mode: 'begin' | 'since' | 'next'
  kinds: string[]
  direction: 'forward' | 'backward'
  from: string | null
  edge: string | null
  upper: string | null
  pageBytes: number
}>

function prewarmSharedBlobs(port: Executor, tenant: string, rawEntries: readonly string[]): void {
  const digests = new Set<string>()
  for (const raw of rawEntries) for (const digest of sharedBodyDigests(raw)) digests.add(digest)
  if (digests.size > 0) readSharedBlobs(port, tenant, [...digests])
}

export default handler('session.history', (raw, port) => {
  const scope = scopeOf(raw)
  const input = raw as unknown as Input
  if (
    scope === null ||
    !Array.isArray(input.kinds) ||
    input.kinds.length > MAX_KINDS ||
    !input.kinds.every(kind => typeof kind === 'string') ||
    !Number.isInteger(input.pageBytes) ||
    input.pageBytes < 1
  )
    throw new Error('invalid input')
  const bind = [scope.tenant, scope.session]
  const journal = oneRow(
    port,
    'SELECT tail FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    bind,
  )
  if (journal === undefined) return { kind: 'absent' }
  const head = oneRow(
    port,
    'SELECT COALESCE(MAX(position), 0) AS p FROM sl_entry WHERE tenant = ? AND session = ? LIMIT 1',
    bind,
  )
  const forward = input.direction === 'forward'
  let upper = big(head?.['p'] ?? 0n)
  let edge: bigint
  if (input.mode === 'next') {
    if (input.edge === null || input.upper === null) throw new Error('invalid input')
    edge = BigInt(input.edge)
    upper = BigInt(input.upper)
  } else if (input.from !== null) {
    const found = oneRow(
      port,
      'SELECT position FROM sl_entry WHERE tenant = ? AND session = ? AND position = ? LIMIT 1',
      [...bind, BigInt(input.from)],
    )
    if (found === undefined)
      return { kind: 'invalid', field: input.mode === 'since' ? 'after' : 'from' }
    edge = BigInt(input.from)
  } else edge = forward ? 0n : upper + 1n
  const query = pageQuery({ bind, forward, edge, upper, kinds: input.kinds })
  const rows = rowsOf(port, query.sql, query.params)
  const taken: typeof rows = []
  let bytes = 0
  let cut = false
  for (const row of rows.slice(0, PAGE_ROWS)) {
    const size = Number(row['bytes'])
    if (taken.length > 0 && bytes + size > input.pageBytes) {
      cut = true
      break
    }
    taken.push(row)
    bytes += size
  }
  const exhausted = !cut && rows.length <= PAGE_ROWS
  const lastTaken = taken[taken.length - 1]
  const lastPosition = lastTaken === undefined ? edge : big(lastTaken['position'])
  const positions = new Set(taken.map(row => big(row['position'])))
  let annotations: unknown[] = []
  let segment = 1
  if (taken.length > 0) {
    const all = [...positions]
    const low = all.reduce((a, b) => (a < b ? a : b))
    const high = all.reduce((a, b) => (a > b ? a : b))
    segment = segmentAt(port, scope, low)?.ordinal ?? 1
    const seen = new Set<bigint>()
    annotations = rowsOf(
      port,
      `SELECT a.target AS target, e.position AS position, e.entry AS entry
         FROM sl_annotation_idx a JOIN sl_entry e
           ON e.tenant = a.tenant AND e.session = a.session AND e.position = a.position
        WHERE a.tenant = ? AND a.session = ? AND a.target BETWEEN ? AND ? AND a.position <= ?
        ORDER BY a.position LIMIT ?`,
      [...bind, low, high, upper, BigInt(PAGE_ROWS)],
    )
      .filter(row => {
        const position = big(row['position'])
        if (!positions.has(big(row['target'])) || positions.has(position) || seen.has(position))
          return false
        seen.add(position)
        return true
      })
      .map(row => packed(row['entry']))
  }
  const upperRow = oneRow(
    port,
    'SELECT revision FROM sl_entry WHERE tenant = ? AND session = ? AND position = ? LIMIT 1',
    [...bind, upper],
  )
  const sample =
    taken[0] ??
    oneRow(
      port,
      'SELECT entry FROM sl_entry WHERE tenant = ? AND session = ? ORDER BY position DESC LIMIT 1',
      bind,
    )
  const rawEntries = taken.map(row => packed(row['entry']))
  prewarmSharedBlobs(port, scope.tenant, rawEntries)
  return {
    kind: 'page',
    upper: String(upperRow?.['revision'] ?? journal['tail']),
    interpreter: sample === undefined ? null : readEntrySchemaOnly(packed(sample['entry'])),
    entries: rawEntries.map(raw => readHistoryEntryText(port, scope.tenant, raw)),
    times: taken.map(row => row['at'] ?? null) as never,
    scannedThrough: String(lastPosition),
    next: exhausted
      ? null
      : { edge: String(lastPosition), upper: String(upper), direction: input.direction },
    exhausted,
    ...(segment === 1 ? {} : { segment }),
    annotations: annotations as never,
  }
})
