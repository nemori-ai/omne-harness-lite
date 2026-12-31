import { DatabaseSync } from 'node:sqlite'
import type { JsonValue, SqlStorage } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import migration from '../../src/storage/migration.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { createSqlReviews } from '../../src/storage/store.ts'

function portOf(db: DatabaseSync) {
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

type Commit = Parameters<SqlStorage['commit']>[0]
type Read = Parameters<SqlStorage['read']>[0]
type Broken = 'unknown' | 'other-key' | 'unreadable'

/** What the storage worker runs, on node:sqlite in the test process, so that coverage and mutation can see it. */
export function inProcessReviews(broken: { now?: Broken } = {}) {
  const databases = new Map<string, DatabaseSync>()
  const open = (tenant: string) => {
    const known = databases.get(tenant)
    if (known !== undefined) return known
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    migration.verify(portOf(db))
    databases.set(tenant, db)
    return db
  }
  const storage = {
    async commit({ identity, commands }: Commit) {
      const facts = commands[0]?.facts
      const { tenant } = identity.scope as { tenant: string }
      const reply = participant.execute(facts as Record<string, JsonValue>, portOf(open(tenant)))
      if (broken.now === 'unknown') return { kind: 'unknown' }
      if (reply.kind !== 'participated') return { kind: 'rolled-back' }
      return { kind: 'committed', responses: [{ reply }] }
    },
    async read({ domain, input, requestKey }: Read) {
      const { tenant } = domain.scope as { tenant: string }
      const found = reader.read(input, portOf(open(tenant)))
      if (found.kind !== 'read' || broken.now === 'unreadable') return { kind: 'failed' }
      const key = broken.now === 'other-key' ? 'another' : requestKey
      return { kind: 'read', requestKey: key, output: found.output }
    },
  } as unknown as SqlStorage
  const bind = async (tenant: string) =>
    tenant === 'nowhere'
      ? null
      : { transactionDomain: tenant, combinationVersion: 'fixture/1', manifestDigest: 'digest' }
  return { reviews: createSqlReviews({ storage, bind }), database: open }
}
