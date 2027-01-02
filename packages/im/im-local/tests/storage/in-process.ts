import { DatabaseSync } from 'node:sqlite'
import type { ImStore, StoreAnswer, StoreRead } from '@omne-harness/im'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import briefs from '../../src/storage/migration-briefs.ts'
import jobs from '../../src/storage/migration-jobs.ts'
import migration from '../../src/storage/migration.ts'
import cards from '../../src/storage/migration-cards.ts'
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

export function migrated(db: DatabaseSync): void {
  for (const each of [migration, cards, briefs, jobs]) each.up(portOf(db))
}

/**
 * The participant, the read handler and the migration of this member on node:sqlite in the
 * test process: one database per tenant, one transaction per commit. It is what the storage
 * worker runs, without the worker, so that coverage and mutation can see it.
 */
export function createInProcessStore(databases = new Map<string, DatabaseSync>()): ImStore {
  const open = (tenant: string) => {
    let db = databases.get(tenant)
    if (db === undefined) {
      db = new DatabaseSync(':memory:')
      migrated(db)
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
    write: (tenant, command) => commit(tenant, 'write', command),
    forgets: (tenant, before) => commit(tenant, 'forgets', before),
    heeds: (tenant, asked) => read(tenant, 'heeds', asked),
    exchange: (tenant, id) => read(tenant, 'exchange', id),
    byKey: (tenant, key) => read(tenant, 'byKey', key),
    words: (tenant, exchange) => read(tenant, 'words', exchange),
    word: (tenant, account, id) => read(tenant, 'word', account, id),
    sending: (tenant, id) => read(tenant, 'sending', id),
    account: (tenant, id) => read(tenant, 'account', id),
    answeredBy: (tenant, session) => read(tenant, 'answeredBy', session),
    sessions: (tenant, home) => read(tenant, 'sessions', home),
    goingOn: (tenant, account, place) => read(tenant, 'goingOn', account, place),
    cards: (tenant, account, ofThese) => read(tenant, 'cards', account, ofThese),
    card: (tenant, account, by) => read(tenant, 'card', account, by),
    page: (tenant, before, limit) => read(tenant, 'page', before, limit),
    brief: (tenant, id) => read(tenant, 'brief', id),
    briefs: tenant => read(tenant, 'briefs'),
    opened: (tenant, session) => read(tenant, 'opened', session),
    answering: tenant => read(tenant, 'answering'),
    answered: tenant => read(tenant, 'answered'),
    job: (tenant, id) => read(tenant, 'job', id),
    jobs: tenant => read(tenant, 'jobs'),
    owing: (tenant, now) => read(tenant, 'owing', now),
  }
}
