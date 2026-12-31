import { randomUUID } from 'node:crypto'
import {
  decodeModelCallId,
  type FixedModelRequest,
  type ModelCallId,
  type ModelFailure,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import { judgeStoredModelRequest, unreadableRow } from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  commandTextBytes,
  type DomainRef,
  type JsonValue,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import {
  unpackText,
  type ReadHandlerModule,
  type ReadPort,
  type SqlCell,
} from '@omne-harness/sql-contract/worker'
import { parseCallRead, type CallRead } from './documents.ts'
import { PROTOCOL, TABLES, type Table } from './schema.ts'

export const CALL_HANDLER = 'model.call'
export const PENDING_HANDLER = 'model.pending'
export const REQUEST_HANDLER = 'model.request'
export const REQUEST_READ_MAX_OUTPUT_BYTES = 4 * 1024 * 1024
export const REQUEST_READ_MAX_ROWS = 2
export const CALL_READ_MAX_OUTPUT_BYTES = 4 * 1024 * 1024
export const CALL_READ_MAX_ROWS = 20_000
export const CALL_PAGE_BYTES = 1024 * 1024
export const CALL_PAGE_ROWS = 4096
export const CALL_READ_ATTEMPTS = 4
const PART_BATCH_ROWS = 32
export const PENDING_READ_MAX_ROWS = 1001
export const PENDING_PAGE_MAX = 1000

const DEPENDENCY = 'model-records'

/** The tenant's share in use: its calls whose result is still in producer custody. */
export const HELD_CALLS_SQL = `SELECT COUNT(*) AS held
  FROM md_call WHERE tenant = ? AND producer = 1`

export const unavailable = (diagnostic: string): ModelFailure => ({
  kind: 'unavailable',
  dependency: DEPENDENCY,
  diagnostic,
})

// A cell that does not read goes out as an object, which no column of a row takes: the reader of the row refuses it.
const UNREADABLE_CELL = Object.freeze({ unreadable: true })
type Cell = string | number | null | typeof UNREADABLE_CELL

function jsonCell(cell: SqlCell | undefined): Cell {
  if (cell === null || cell === undefined || typeof cell === 'string') return cell ?? null
  if (cell instanceof Uint8Array) return unpackedCell(cell)
  const value = typeof cell === 'bigint' ? Number(cell) : cell
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : UNREADABLE_CELL
}

function unpackedCell(cell: Uint8Array): Cell {
  try {
    return unpackText(cell)
  } catch {
    return UNREADABLE_CELL
  }
}

const columnList = (table: Table): string => table.columns.map(item => item.name).join(', ')

export function rows(port: ReadPort, sql: string, params: readonly (string | bigint)[]) {
  const result = port.execute(sql, params)
  return result.rows.map(cells =>
    Object.fromEntries(result.columns.map((name, at) => [name, jsonCell(cells[at])])),
  )
}

function textInput(input: Readonly<Record<string, unknown>>, key: string): string {
  const value = input[key]
  if (typeof value !== 'string' || value === '') throw new Error(`invalid input ${key}`)
  return value
}

function isObject(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function record(input: JsonValue): Readonly<Record<string, unknown>> {
  if (!isObject(input)) throw new Error('invalid input')
  return input
}

export type PartKey = readonly [seq: number, block: number, part: number]

function partKey(value: unknown): PartKey | null {
  if (value === null) return null
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every(item => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0)
  )
    throw new Error('invalid input after')
  return [Number(value[0]), Number(value[1]), Number(value[2])]
}

function readCallRows(input: JsonValue, port: ReadPort): JsonValue {
  const scope = record(input)
  const tenant = textInput(scope, 'tenant')
  const call = textInput(scope, 'call')
  const after = partKey(scope['after'])
  if (after !== null) return nextPartsOf(port, tenant, call, after)
  const operation = scope['operation'] === null ? null : textInput(scope, 'operation')
  const read = callRowsOf(port, tenant, call, operation)
  if (read === 'over-bound') throw new Error('the call exceeds the row bound')
  return { ...read.view, more: read.more }
}

type Rows = ReturnType<typeof rows>
type PartPage = Readonly<{ parts: Rows; more: PartKey | null }>

const keyOf = (row: Rows[number]): PartKey => [
  Number(row['seq']),
  Number(row['block']),
  Number(row['part']),
]

/** One page of the parts of a call in (seq, block, part) order: at least one part, then parts while they fit. */
function partPage(port: ReadPort, tenant: string, call: string, after: PartKey | null): PartPage {
  const parts: Rows = []
  let used = 0
  for (let cursor = after; ;) {
    const batch = rows(
      port,
      `SELECT ${columnList(TABLES.part)} FROM md_part
        WHERE tenant = ? AND call = ? ${cursor === null ? '' : 'AND (seq, block, part) > (?, ?, ?)'}
        ORDER BY seq, block, part LIMIT ?`,
      [tenant, call, ...(cursor ?? []).map(BigInt), BigInt(PART_BATCH_ROWS)],
    )
    for (const row of batch) {
      const size = commandTextBytes(String(row['payload']))
      const last = parts[parts.length - 1]
      if (last !== undefined && (used + size > CALL_PAGE_BYTES || parts.length === CALL_PAGE_ROWS))
        return { parts, more: keyOf(last) }
      parts.push(row)
      used += size
    }
    const last = batch[batch.length - 1]
    if (last === undefined || batch.length < PART_BATCH_ROWS) return { parts, more: null }
    cursor = keyOf(last)
  }
}

function nextPartsOf(port: ReadPort, tenant: string, call: string, after: PartKey): JsonValue {
  const head = rows(port, 'SELECT row_version FROM md_call WHERE tenant = ? AND call = ? LIMIT 1', [
    tenant,
    call,
  ])[0]
  const page = partPage(port, tenant, call, after)
  return { version: head?.['row_version'] ?? null, parts: page.parts, more: page.more }
}

export type CallRows = Readonly<{
  view: Readonly<Record<string, JsonValue>>
  more: PartKey | null
}>

export function callRowsOf(
  port: ReadPort,
  tenant: string,
  call: string,
  operation: string | null,
): CallRows | 'over-bound' {
  const head = rows(
    port,
    `SELECT ${columnList(TABLES.call)} FROM md_call WHERE tenant = ? AND call = ? LIMIT 1`,
    [tenant, call],
  )[0]
  const bound =
    operation === null
      ? undefined
      : rows(
          port,
          `SELECT ${columnList(TABLES.operation)} FROM md_operation
            WHERE tenant = ? AND operation = ? LIMIT 1`,
          [tenant, operation],
        )[0]
  const held = rows(port, `${HELD_CALLS_SQL} LIMIT 1`, [tenant])[0]?.['held'] ?? 0
  const operationRow = bound ?? null
  if (head === undefined)
    return {
      view: { call: null, dispatches: [], parts: [], operation: operationRow, held },
      more: null,
    }
  const budget = CALL_READ_MAX_ROWS - 3 - CALL_PAGE_ROWS - PART_BATCH_ROWS
  const dispatches = rows(
    port,
    `SELECT ${columnList(TABLES.dispatch)} FROM md_dispatch
      WHERE tenant = ? AND call = ? ORDER BY seq LIMIT ?`,
    [tenant, call, BigInt(budget + 1)],
  )
  if (dispatches.length > budget) return 'over-bound'
  const page = partPage(port, tenant, call, null)
  return {
    view: { call: head, dispatches, parts: page.parts, operation: operationRow, held },
    more: page.more,
  }
}

function readPendingRows(input: JsonValue, port: ReadPort): JsonValue {
  const scope = record(input)
  const tenant = textInput(scope, 'tenant')
  const after = scope['after'] === null ? null : textInput(scope, 'after')
  const limit = scope['limit']
  if (
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > PENDING_PAGE_MAX
  )
    throw new Error('invalid input limit')
  const found = rows(
    port,
    `SELECT call FROM md_call
      WHERE tenant = ? AND pending = 1 ${after === null ? '' : 'AND call > ?'}
      ORDER BY call LIMIT ?`,
    [tenant, ...(after === null ? [] : [after]), BigInt(limit + 1)],
  )
  return {
    calls: found.slice(0, limit).map(row => String(row['call'])),
    more: found.length > limit,
  }
}

function readRequestChunk(input: JsonValue, port: ReadPort): JsonValue {
  const scope = record(input)
  const tenant = textInput(scope, 'tenant')
  const call = textInput(scope, 'call')
  const seq = scope['seq']
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0)
    throw new Error('invalid input seq')
  const held = rows(
    port,
    'SELECT request_digest FROM md_call WHERE tenant = ? AND call = ? AND request IS NOT NULL LIMIT 1',
    [tenant, call],
  )[0]
  if (held === undefined) return { chunk: null }
  const chunk = rows(
    port,
    `SELECT r.total AS total, c.body AS body FROM md_request r
      JOIN md_chunk c ON c.tenant = r.tenant AND c.chunk = r.chunk
      WHERE r.tenant = ? AND r.call = ? AND r.digest = ? AND r.seq = ? LIMIT 1`,
    [tenant, call, String(held['request_digest']), BigInt(seq)],
  )[0]
  return {
    chunk:
      chunk === undefined ? null : { total: chunk['total'] ?? null, body: chunk['body'] ?? null },
  }
}

export function handler(
  name: string,
  read: (input: JsonValue, port: ReadPort) => JsonValue,
): ReadHandlerModule {
  return {
    handler: name,
    protocol: PROTOCOL,
    read(input, port) {
      try {
        return { kind: 'read', output: read(input, port) }
      } catch (error) {
        return {
          kind: 'failed',
          diagnostic: error instanceof Error ? error.message : 'read failed',
        }
      }
    },
  }
}

export const callHandler: ReadHandlerModule = handler(CALL_HANDLER, readCallRows)
export const requestHandler: ReadHandlerModule = handler(REQUEST_HANDLER, readRequestChunk)
export const pendingHandler: ReadHandlerModule = handler(PENDING_HANDLER, readPendingRows)

export type DomainOf =
  | Readonly<{ kind: 'ready'; domain: DomainRef }>
  | Readonly<{ kind: 'unregistered' }>

export async function domainOf(
  domains: TenantDomainLookup,
  tenant: string,
): Promise<Outcome<DomainOf, ModelFailure>> {
  const found = await domains.lookup({ tenant })
  if (found.kind === 'unavailable') return fail(unavailable(`tenant domain: ${found.diagnostic}`))
  if (found.kind === 'unregistered') return succeed({ kind: 'unregistered' })
  const scope = found.domain.scope
  if (scope.kind !== 'tenant' || scope.tenant !== tenant)
    return fail(unavailable('the tenant domain lookup answered another scope'))
  return succeed({ kind: 'ready', domain: found.domain })
}

export async function readHandler(
  storage: SqlStorage,
  domain: DomainRef,
  name: string,
  input: Readonly<Record<string, JsonValue>>,
): Promise<Outcome<JsonValue, ModelFailure>> {
  const result = await storage.read({
    domain,
    handler: name,
    protocol: PROTOCOL,
    requestKey: randomUUID(),
    input,
  })
  if (result.kind === 'read') return succeed(result.output)
  return fail(
    unavailable(`read ${name}: ${result.kind === 'cancelled' ? 'cancelled' : result.reason}`),
  )
}

export type CallReadInput = Readonly<{
  tenant: string
  call: ModelCallId
  operation: ModelOperationId | null
}>

type FirstPage = Readonly<{
  view: Readonly<Record<string, JsonValue>>
  version: JsonValue
  more: JsonValue
}>

function firstPage(output: JsonValue): FirstPage | null {
  if (!isObject(output)) return null
  const { more, ...view } = output
  if (more === undefined || !Array.isArray(view['parts'])) return null
  const head = view['call']
  const version = head !== undefined && isObject(head) ? head['row_version'] : undefined
  return { view, version: version ?? null, more }
}

async function wholeCall(
  storage: SqlStorage,
  domain: DomainRef,
  input: CallReadInput,
): Promise<Outcome<JsonValue | 'changed', ModelFailure>> {
  const scope = { tenant: input.tenant, call: input.call, operation: input.operation }
  const first = await readHandler(storage, domain, CALL_HANDLER, { ...scope, after: null })
  if ('failure' in first) return first
  const page = firstPage(first.ok)
  if (page === null) return fail(unreadableRow('read: shape'))
  const parts = [...(page.view['parts'] as readonly JsonValue[])]
  for (let after = page.more; after !== null;) {
    const next = await readHandler(storage, domain, CALL_HANDLER, { ...scope, after })
    if ('failure' in next) return next
    if (!isObject(next.ok)) return fail(unreadableRow('read: shape'))
    const { version, parts: more, more: cursor } = next.ok
    if (cursor === undefined || !Array.isArray(more)) return fail(unreadableRow('read: shape'))
    if (version !== page.version) return succeed('changed')
    parts.push(...more)
    after = cursor
  }
  return succeed({ ...page.view, parts })
}

/** The stored rows of a call, its pages put together; reads again from the first page when the call changed between two. */
export async function readCallView(
  storage: SqlStorage,
  domain: DomainRef,
  input: CallReadInput,
): Promise<Outcome<JsonValue, ModelFailure>> {
  for (let attempt = 0; attempt < CALL_READ_ATTEMPTS; attempt += 1) {
    const output = await wholeCall(storage, domain, input)
    if ('failure' in output || output.ok !== 'changed') return output
  }
  return fail(unavailable('the call changed under every read of its pages'))
}

export async function readCall(
  storage: SqlStorage,
  domain: DomainOf,
  input: CallReadInput,
): Promise<Outcome<CallRead, ModelFailure>> {
  if (domain.kind === 'unregistered') return succeed({ record: undefined, binding: null, held: 0 })
  const output = await readCallView(storage, domain.domain, input)
  if ('failure' in output) return output
  return parsedCall(output.ok, input)
}

export function parsedCall(
  output: JsonValue,
  input: CallReadInput,
): Outcome<CallRead, ModelFailure> {
  const parsed = parseCallRead(output, input)
  return 'failure' in parsed
    ? fail(unreadableRow(`${parsed.failure.field}: ${parsed.failure.reason}`))
    : parsed
}

export type PendingPage = Readonly<{ calls: readonly ModelCallId[]; next: ModelCallId | null }>

export async function readPending(
  storage: SqlStorage,
  domain: DomainOf,
  input: Readonly<{ tenant: string; after: ModelCallId | null; limit: number }>,
): Promise<Outcome<PendingPage, ModelFailure>> {
  if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > PENDING_PAGE_MAX)
    return fail({ kind: 'invalid', field: 'limit', reason: 'out-of-range' })
  if (domain.kind === 'unregistered') return succeed({ calls: [], next: null })
  const output = await readHandler(storage, domain.domain, PENDING_HANDLER, {
    tenant: input.tenant,
    after: input.after,
    limit: input.limit,
  })
  if ('failure' in output) return output
  const value = output.ok
  if (!isObject(value)) return fail(unreadableRow('pending: shape'))
  const { calls, more } = value
  if (!Array.isArray(calls) || typeof more !== 'boolean')
    return fail(unreadableRow('pending: shape'))
  const ids: ModelCallId[] = []
  for (const text of calls) {
    const id = decodeModelCallId(text)
    if ('failure' in id) return fail(unreadableRow('pending: call'))
    ids.push(id.ok)
  }
  return succeed({ calls: ids, next: more ? (ids[ids.length - 1] ?? null) : null })
}

export async function readRequestBody(
  storage: SqlStorage,
  domain: DomainOf,
  input: Readonly<{ tenant: string; call: ModelCallId }>,
): Promise<Outcome<FixedModelRequest | null, ModelFailure>> {
  if (domain.kind === 'unregistered') return succeed(null)
  const pieces: string[] = []
  for (let seq = 0, total = 1; seq < total; seq += 1) {
    const output = await readHandler(storage, domain.domain, REQUEST_HANDLER, { ...input, seq })
    if ('failure' in output) return output
    const chunk = isObject(output.ok) ? output.ok['chunk'] : undefined
    if (chunk === null && seq === 0) return succeed(null)
    if (chunk === undefined || chunk === null || !isObject(chunk))
      return fail(unavailable('the request body is not whole'))
    const { total: count, body } = chunk
    if (typeof count !== 'number' || count <= seq || typeof body !== 'string')
      return fail(unavailable('a request body chunk does not have the stored shape'))
    total = count
    pieces.push(body)
  }
  return storedRequest(pieces.join(''))
}

function storedRequest(text: string): Outcome<FixedModelRequest, ModelFailure> {
  const judged = judgeStoredModelRequest(text)
  if ('ok' in judged) return judged
  try {
    return succeed(JSON.parse(text) as FixedModelRequest)
  } catch {
    return fail(unavailable('the request body does not parse'))
  }
}
