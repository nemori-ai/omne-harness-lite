import { DatabaseSync } from 'node:sqlite'
import type { DrbStore } from '@omne-harness/drb'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import migration from '../../src/storage/migration.ts'
import consumers from '../../src/storage/migration-consumers.ts'
import follow from '../../src/storage/migration-follow.ts'
import onlyFor from '../../src/storage/migration-only-for.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { storeOver } from '../../src/storage/store.ts'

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

/** What a read of the storage worker is given: it takes no statement without a limit. */
function readPortOf(db: DatabaseSync) {
  const port = portOf(db)
  return {
    ...port,
    execute(sql: string, params: readonly SqlValue[]) {
      if (!/\blimit\b/iu.test(sql)) throw new Error('statement has no LIMIT')
      return port.execute(sql, params)
    },
  }
}

/** The participant, the read handler and the migration on node:sqlite in the test process: one database per tenant, one transaction per commit. What the storage worker runs, without the worker. */
export function createInProcessStore(): DrbStore {
  const databases = new Map<string, DatabaseSync>()
  const open = (tenant: string) => {
    let db = databases.get(tenant)
    if (db === undefined) {
      db = new DatabaseSync(':memory:')
      migration.up(portOf(db))
      consumers.up(portOf(db))
      follow.up(portOf(db))
      onlyFor.up(portOf(db))
      databases.set(tenant, db)
    }
    return db
  }
  return storeOver({
    async commit(tenant, script, command) {
      const db = open(tenant)
      db.exec('BEGIN')
      try {
        const reply = participant.execute({ script, command: json(command) }, portOf(db))
        if (reply.kind !== 'participated') throw new Error(reply.kind)
        db.exec('COMMIT')
        return { kind: 'committed', value: json(reply.response) as never }
      } catch {
        db.exec('ROLLBACK')
        return { kind: 'rolled-back' }
      }
    },
    async read(tenant, name, args) {
      try {
        const outcome = reader.read(json({ read: name, args }), readPortOf(open(tenant)))
        return outcome.kind === 'read'
          ? { kind: 'read', value: json(outcome.output) as never }
          : { kind: 'unavailable' }
      } catch {
        return { kind: 'unavailable' }
      }
    },
  })
}
