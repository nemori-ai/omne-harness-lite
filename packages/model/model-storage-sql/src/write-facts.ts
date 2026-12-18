import type { JsonValue } from '@omne-harness/sql-contract'
import { CALL_WRITTEN, nextVersion, parseCells, parseRow, type Row } from './documents.ts'
import { DISPATCH_FACT_WRITTEN } from './fact-effort-schema.ts'
import { TABLES, type Table } from './schema.ts'

export class FactError extends Error {}

export function isFactRecord(
  value: JsonValue | undefined,
): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type CarriedChunk = Readonly<{ seq: number; text: string }>

export type BodyManifest = Readonly<{
  digest: string
  chunks: readonly string[]
  carried: readonly CarriedChunk[]
  sweep: boolean
  at: number
  staleBefore: number
}>

const CHUNK_DIGEST = /^[0-9a-f]{64}$/

function checkedRow(table: Table, raw: unknown, tenant: string, call: string): Row {
  const row = parseRow(table, raw)
  if ('failure' in row) throw new FactError(`${table.name} row`)
  if (row.ok['tenant'] !== tenant || row.ok['call'] !== call)
    throw new FactError(`${table.name} scope`)
  return row.ok
}

function checkedCells(table: Table, raw: unknown, tenant: string, call: string): Row {
  const row = parseCells(table, raw)
  if ('failure' in row) throw new FactError(`${table.name} cells`)
  if (row.ok['tenant'] !== tenant || row.ok['call'] !== call)
    throw new FactError(`${table.name} scope`)
  return row.ok
}

function cellsList(raw: JsonValue | undefined, table: Table, tenant: string, call: string): Row[] {
  if (!Array.isArray(raw)) throw new FactError(`${table.name} changes`)
  return raw.map(item => {
    const row = checkedCells(table, item, tenant, call)
    if (Object.keys(row).length <= table.primaryKey.length)
      throw new FactError(`${table.name} change without a cell`)
    return row
  })
}

function rowList(raw: JsonValue | undefined, table: Table, tenant: string, call: string): Row[] {
  if (!Array.isArray(raw)) throw new FactError(`${table.name} rows`)
  return raw.map(item => checkedRow(table, item, tenant, call))
}

export function text(raw: JsonValue | undefined, name: string): string {
  if (typeof raw !== 'string' || raw === '') throw new FactError(name)
  return raw
}

function slotOf(raw: JsonValue | undefined): string {
  if (raw === undefined || raw === null) return 'local'
  if (typeof raw !== 'string' || raw === '' || raw.length > 64) throw new FactError('slot')
  return raw
}

function shareOf(raw: JsonValue | undefined): number | null {
  if (raw === null) return null
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1) throw new FactError('share')
  return raw
}

export function count(raw: JsonValue | undefined, name: string, least: number): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < least)
    throw new FactError(name)
  return raw
}

function chunksOf(raw: JsonValue | undefined): readonly string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new FactError('body.chunks')
  return raw.map(item => {
    if (typeof item !== 'string' || !CHUNK_DIGEST.test(item)) throw new FactError('body.chunks')
    return item
  })
}

function carriedOf(raw: JsonValue | undefined, total: number): readonly CarriedChunk[] {
  if (!Array.isArray(raw)) throw new FactError('body.carried')
  return raw.map(item => {
    if (!isFactRecord(item)) throw new FactError('body.carried')
    const seq = count(item['seq'], 'body.carried', 0)
    const carried = item['text']
    if (seq >= total || typeof carried !== 'string') throw new FactError('body.carried')
    return { seq, text: carried }
  })
}

function manifestOf(raw: JsonValue | undefined): BodyManifest | null {
  if (raw === null) return null
  if (!isFactRecord(raw)) throw new FactError('body')
  const chunks = chunksOf(raw['chunks'])
  const sweep = raw['sweep']
  if (typeof sweep !== 'boolean') throw new FactError('body.sweep')
  const carried = carriedOf(raw['carried'], chunks.length)
  const at = count(raw['at'], 'body.at', 0)
  const staleBefore = count(raw['staleBefore'], 'body.staleBefore', 0)
  if (staleBefore > at) throw new FactError('body.staleBefore')
  return { digest: text(raw['digest'], 'body.digest'), chunks, carried, sweep, at, staleBefore }
}

type PartKeyCells = Readonly<{ seq: number; block: number; part: number }>

function partKeys(raw: JsonValue | undefined): PartKeyCells[] {
  if (!Array.isArray(raw)) throw new FactError('removeParts')
  const index = (value: JsonValue, key: string): number => {
    const cell = isFactRecord(value) ? value[key] : null
    if (typeof cell !== 'number' || !Number.isSafeInteger(cell) || cell < 0)
      throw new FactError('removeParts')
    return cell
  }
  return raw.map(item => ({
    seq: index(item, 'seq'),
    block: index(item, 'block'),
    part: index(item, 'part'),
  }))
}

export type StagedRange = Readonly<{ seq: number; block: number; from: number; to: number }>

function stagedRanges(raw: JsonValue | undefined): StagedRange[] {
  if (!Array.isArray(raw)) throw new FactError('adoptParts')
  return raw.map(item => {
    if (!isFactRecord(item)) throw new FactError('adoptParts')
    const from = count(item['from'], 'adoptParts.from', 0)
    return {
      seq: count(item['seq'], 'adoptParts.seq', 0),
      block: count(item['block'], 'adoptParts.block', 0),
      from,
      to: count(item['to'], 'adoptParts.to', from),
    }
  })
}

function expectedVersion(raw: JsonValue | undefined): number | null {
  if (raw === null) return null
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1)
    throw new FactError('expected')
  return raw
}

function writtenCallRow(
  raw: JsonValue | undefined,
  expected: number | null,
  tenant: string,
  call: string,
) {
  if (raw === null) return null
  const row =
    expected === null
      ? checkedRow(CALL_WRITTEN, raw, tenant, call)
      : checkedCells(CALL_WRITTEN, raw, tenant, call)
  if (row['row_version'] !== nextVersion(expected)) throw new FactError('row_version')
  return row
}

export function writeFacts(facts: Readonly<Record<string, JsonValue>>) {
  const tenant = text(facts['tenant'], 'tenant')
  const call = text(facts['call'], 'call')
  const expected = expectedVersion(facts['expected'])
  const row = writtenCallRow(facts['row'], expected, tenant, call)
  const binding =
    facts['binding'] === null ? null : checkedRow(TABLES.operation, facts['binding'], tenant, call)
  if (row === null && (binding === null || expected !== null)) throw new FactError('shape')
  const rest = facts['rest']
  if (typeof rest !== 'boolean') throw new FactError('rest')
  return {
    tenant,
    call,
    expected,
    row,
    binding,
    dispatches: rowList(facts['dispatches'], TABLES.dispatch, tenant, call),
    dispatchChanges: cellsList(facts['dispatchChanges'], TABLES.dispatch, tenant, call),
    dispatchFacts: rowList(facts['dispatchFacts'], DISPATCH_FACT_WRITTEN, tenant, call),
    removeParts: partKeys(facts['removeParts']),
    parts: rowList(facts['parts'], TABLES.part, tenant, call),
    adoptParts: stagedRanges(facts['adoptParts']),
    slot: slotOf(facts['slot']),
    share: shareOf(facts['share']),
    body: manifestOf(facts['body']),
    rest,
  }
}

export type WriteFacts = ReturnType<typeof writeFacts>
