import { DatabaseSync } from 'node:sqlite'
import type { NotificationStore, StoreAnswer, StoreRead } from '@omne-harness/notification'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import migration from '../../src/storage/migration.ts'
import members from '../../src/storage/migration-members.ts'
import strategies from '../../src/storage/migration-strategies.ts'
import pulls from '../../src/storage/migration-pulls.ts'
import filters from '../../src/storage/migration-filters.ts'
import closedScopes from '../../src/storage/migration-closed-scopes.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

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

/**
 * The participant, the read handler and the migration of this member on node:sqlite in the
 * test process: one database per tenant, one transaction per commit. It is what the storage
 * worker runs, without the worker, so that coverage and mutation can see it.
 */
export function createInProcessStore(): NotificationStore {
  const databases = new Map<string, DatabaseSync>()
  const open = (tenant: string) => {
    let db = databases.get(tenant)
    if (db === undefined) {
      db = new DatabaseSync(':memory:')
      migration.up(portOf(db))
      members.up(portOf(db))
      strategies.up(portOf(db))
      pulls.up(portOf(db))
      filters.up(portOf(db))
      closedScopes.up(portOf(db))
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
    mark: (tenant, command) => commit(tenant, 'mark', command),
    snooze: (tenant, command) => commit(tenant, 'snooze', command),
    subscribe: (tenant, command) => commit(tenant, 'subscribe', command),
    setBeat: (tenant, command) => commit(tenant, 'setBeat', command),
    setStrategy: (tenant, command) => commit(tenant, 'setStrategy', command),
    setFocus: (tenant, command) => commit(tenant, 'setFocus', command),
    setCeiling: (tenant, command) => commit(tenant, 'setCeiling', command),
    noteStrategyFailure: (tenant, command) => commit(tenant, 'noteStrategyFailure', command),
    destination: (tenant, command) => commit(tenant, 'destination', command),
    formStrong: (tenant, command) => commit(tenant, 'formStrong', command),
    formBeat: (tenant, command) => commit(tenant, 'formBeat', command),
    remind: (tenant, command) => commit(tenant, 'remind', command),
    recordDelivery: (tenant, command) => commit(tenant, 'recordDelivery', command),
    setPullState: (tenant, command) => commit(tenant, 'setPullState', command),
    closeScope: (tenant, command) => commit(tenant, 'closeScope', command),
    prune: (tenant, command) => commit(tenant, 'prune', command),
    send: (tenant, identity) => read(tenant, 'send', identity),
    box: (tenant, query) => read(tenant, 'box', query),
    notification: (tenant, ref) => read(tenant, 'notification', ref),
    subscription: (tenant, key) => read(tenant, 'subscription', key),
    subscriptions: (tenant, recipient) => read(tenant, 'subscriptions', recipient),
    tenantSubscriptions: tenant => read(tenant, 'tenantSubscriptions'),
    beat: (tenant, recipient) => read(tenant, 'beat', recipient),
    strategy: (tenant, recipient) => read(tenant, 'strategy', recipient),
    focus: (tenant, recipient) => read(tenant, 'focus', recipient),
    destinations: (tenant, recipient) => read(tenant, 'destinations', recipient),
    delivery: (tenant, now) => read(tenant, 'delivery', now),
    pendingStrong: (tenant, ref, now) => read(tenant, 'pendingStrong', ref, now),
    unresolved: (tenant, recipient) => read(tenant, 'unresolved', recipient),
    subscriptionsFor: (tenant, source, type) => read(tenant, 'subscriptionsFor', source, type),
    reminded: (tenant, recipient) => read(tenant, 'reminded', recipient),
    attention: (tenant, recipient, identities, limit) =>
      read(tenant, 'attention', recipient, identities, limit),
    pullStates: tenant => read(tenant, 'pullStates'),
  }
}
