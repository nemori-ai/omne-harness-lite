import { DatabaseSync } from 'node:sqlite'
import type { DispatchStore, StoreAnswer, StoreRead } from '@omne-harness/dispatch'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import migration from '../../src/storage/migration.ts'
import line from '../../src/storage/migration-line.ts'
import byDispatcher from '../../src/storage/migration-dispatcher.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

export function portOf(db: DatabaseSync) {
  return {
    execute(sql: string, params: readonly SqlValue[]) {
      const statement = db.prepare(sql)
      statement.setReadBigInts(true)
      statement.setReturnArrays(true)
      const rows = statement.all(...(params as never[])) as unknown as (readonly never[])[]
      return { columns: [], rows, changes: 0n, lastInsertRowid: null }
    },
    requireFact(): never {
      throw new Error('this participant requires no facts')
    },
    provideFact(): never {
      throw new Error('this participant provides no facts')
    },
  }
}

export const migrations = [migration, line, byDispatcher]

export function migrate(db: DatabaseSync): void {
  for (const each of migrations) each.up(portOf(db))
}

/**
 * The participant, the read handler and the migrations of this member on node:sqlite in the
 * test process: one database per tenant, one transaction per commit. It is what the storage
 * worker runs, without the worker, so that coverage and mutation can see it.
 */
export function createInProcessStore(): DispatchStore {
  const databases = new Map<string, DatabaseSync>()
  const open = (tenant: string) => {
    let db = databases.get(tenant)
    if (db === undefined) {
      db = new DatabaseSync(':memory:')
      migrate(db)
      databases.set(tenant, db)
    }
    return db
  }

  async function commit<T>(
    tenant: string,
    script: string,
    command: unknown,
  ): Promise<StoreAnswer<T>> {
    const db = open(tenant)
    db.exec('BEGIN')
    try {
      const reply = participant.execute({ script, command: json(command) }, portOf(db))
      if (reply.kind !== 'participated') throw new Error(reply.kind)
      db.exec('COMMIT')
      return { kind: 'committed', value: json(reply.response) as T }
    } catch {
      db.exec('ROLLBACK')
      return { kind: 'rolled-back' }
    }
  }

  async function read<T>(tenant: string, name: string, ...args: unknown[]): Promise<StoreRead<T>> {
    try {
      const outcome = reader.read(json({ read: name, args }), portOf(open(tenant)))
      return outcome.kind === 'read'
        ? { kind: 'read', value: json(outcome.output) as T }
        : { kind: 'unavailable' }
    } catch {
      return { kind: 'unavailable' }
    }
  }

  return {
    accept: (tenant, command) => commit(tenant, 'accept', command),
    apply: (tenant, command) => commit(tenant, 'apply', command),
    recordDelivery: (tenant, command) => commit(tenant, 'recordDelivery', command),
    recordNotice: (tenant, command) => commit(tenant, 'recordNotice', command),
    confirmStop: (tenant, command) => commit(tenant, 'confirmStop', command),
    dropCopies: (tenant, command) => commit(tenant, 'dropCopies', command),
    dispatch: (tenant, id) => read(tenant, 'dispatch', id),
    ofSession: (tenant, session) => read(tenant, 'ofSession', session),
    openOf: (tenant, dispatcher) => read(tenant, 'openOf', dispatcher),
    list: (tenant, query) => read(tenant, 'list', query),
    unfinished: tenant => read(tenant, 'unfinished'),
  }
}
