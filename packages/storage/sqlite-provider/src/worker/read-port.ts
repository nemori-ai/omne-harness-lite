import { constants as C, type DatabaseSync } from 'node:sqlite'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule, ReadPort } from '@omne-harness/sql-contract/worker'
import { isStrictJson, utf8Length, writeJson } from '../json.ts'
import { MaterialMismatch, type ModuleCache } from './modules.ts'
import { BASE_FUNCTIONS, compiledOnce, type Decision, readPolicy, SqlGateway } from './ports.ts'
import type { HandlerSpec, ReaderReply } from './reader-protocol.ts'
import type { StatementTally } from './statements.ts'

export function readDecision(readTables: readonly string[]): Decision {
  const tables = new Set(readTables)
  return (action, arg1, arg2) => {
    switch (action) {
      case C.SQLITE_SELECT:
      case C.SQLITE_RECURSIVE:
        return true
      case C.SQLITE_READ:
        return arg1 !== null && tables.has(arg1)
      case C.SQLITE_FUNCTION:
        return arg2 !== null && BASE_FUNCTIONS.has(arg2.toLowerCase())
      default:
        return false
    }
  }
}

const HAS_LIMIT = /\blimit\b/i

class HandlerPort implements ReadPort {
  missingLimit = false
  readonly committed: boolean
  private readonly gateway: SqlGateway

  constructor(gateway: SqlGateway, committed: boolean) {
    this.gateway = gateway
    this.committed = committed
  }

  execute(
    sql: string,
    params: Parameters<ReadPort['execute']>[1],
  ): ReturnType<ReadPort['execute']> {
    if (!HAS_LIMIT.test(sql)) {
      this.missingLimit = true
      throw new Error('statement has no LIMIT')
    }
    return this.gateway.execute(sql, params)
  }
}

export type ReaderState = {
  db: DatabaseSync | null
  readonly modules: ModuleCache
  readonly tally: StatementTally | null
}

type Settled = ReaderReply & { fatal?: boolean }

const failed = (diagnostic: string): Settled => ({ kind: 'read_failed', diagnostic })

const markersSeen = new WeakMap<DatabaseSync, Set<string>>()

/** A marker is written once and stays, so markers a connection saw are not looked up again on it. */
function missingMarkers(db: DatabaseSync, spec: HandlerSpec): boolean {
  let seen = markersSeen.get(db)
  if (seen === undefined) markersSeen.set(db, (seen = new Set()))
  const wanted = spec.requiresMigrations.map(ref => JSON.stringify([ref.owner, ref.id]))
  if (wanted.every(marker => seen.has(marker))) return false
  const rows = compiledOnce(db, 'select owner, id from _sql_migration').all() as {
    owner: string
    id: string
  }[]
  for (const row of rows) seen.add(JSON.stringify([row.owner, row.id]))
  return wanted.some(marker => !seen.has(marker))
}

function judgeOutcome(spec: HandlerSpec, outcome: unknown): Settled {
  const kind = (outcome as { kind?: unknown } | null)?.kind
  if (kind === 'failed') return failed('handler_failed')
  if (kind !== 'read') return failed('handler_outcome_invalid')
  const output = (outcome as { output?: unknown }).output
  if (!isStrictJson(output)) return failed('output_not_json')
  const bytes = utf8Length(writeJson(output))
  return bytes > spec.maxOutputBytes ? { kind: 'read_limit' } : { kind: 'read', output, bytes }
}

type Material = Pick<HandlerSpec, 'moduleUrl' | 'codeDigest'>

async function handlerOf(state: ReaderState, spec: Material): Promise<ReadHandlerModule | Settled> {
  try {
    return await state.modules.load<ReadHandlerModule>(spec.moduleUrl, spec.codeDigest)
  } catch (error) {
    return failed(error instanceof MaterialMismatch ? 'material_mismatch' : 'material_unreadable')
  }
}

export async function runLoad(state: ReaderState, spec: Material): Promise<ReaderReply> {
  const loaded = await handlerOf(state, spec)
  return 'kind' in loaded ? loaded : { kind: 'loaded' }
}

/** A read on a connection that holds an open transaction runs inside it: the handler cannot write, and no other writer moves what it sees. */
export async function runRead(
  state: ReaderState,
  spec: HandlerSpec,
  input: JsonValue,
): Promise<Settled> {
  const db = state.db
  if (db === null) return failed('connection_closed')
  const module = await handlerOf(state, spec)
  if ('kind' in module) return module
  const nested = db.isTransaction
  let gateway: SqlGateway | null = null
  let result: Settled
  try {
    if (!nested) db.exec('BEGIN')
    if (missingMarkers(db, spec)) result = { kind: 'schema_unavailable' }
    else {
      gateway = new SqlGateway(db, readDecision(spec.readTables), {
        maxRows: spec.maxRowsRead,
        policy: readPolicy(spec.readTables),
        ...(state.tally === null ? {} : { counted: { tally: state.tally, owner: spec.handler } }),
      })
      const port = new HandlerPort(gateway, !nested)
      let outcome: unknown
      let threw = false
      try {
        outcome = module.read(input, port)
      } catch {
        threw = true
      }
      if (gateway.rowLimitHit) result = { kind: 'read_limit' }
      else if (gateway.violated || port.missingLimit) result = failed('read_port_violation')
      else if (threw) result = failed('handler_threw')
      else if (gateway.dataFailure || gateway.environmentFailure !== null)
        result = failed('statement_failed')
      else result = judgeOutcome(spec, outcome)
    }
  } catch {
    result = failed('read_error')
  }
  try {
    gateway?.close()
    if (nested) return db.isTransaction ? result : { ...failed('cleanup_failed'), fatal: true }
    if (db.isTransaction) db.exec('ROLLBACK')
    if (db.isTransaction) return { ...failed('cleanup_failed'), fatal: true }
  } catch {
    return { ...failed('cleanup_failed'), fatal: true }
  }
  return result
}
