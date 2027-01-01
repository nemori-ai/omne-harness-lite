import { DatabaseSync } from 'node:sqlite'
import type { StoreAnswer, StoreRead, WorkspaceStore } from '@omne-harness/workspace'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import migration from '../../src/storage/migration.ts'
import sources from '../../src/storage/migration-sources.ts'
import adoptions from '../../src/storage/migration-adoptions.ts'
import changes from '../../src/storage/migration-changes.ts'
import copies from '../../src/storage/migration-copies.ts'
import moreOfCopies from '../../src/storage/migration-copies-more.ts'
import rulesReach from '../../src/storage/migration-rules-reach.ts'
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

export type InProcessStore = WorkspaceStore & Readonly<{ db: DatabaseSync }>

/** What the storage worker runs, on node:sqlite in the test process: one transaction per commit. */
export function createInProcessStore(): InProcessStore {
  const db = new DatabaseSync(':memory:')
  migration.up(portOf(db))
  sources.up(portOf(db))
  adoptions.up(portOf(db))
  changes.up(portOf(db))
  copies.up(portOf(db))
  moreOfCopies.up(portOf(db))
  rulesReach.up(portOf(db))

  async function commit<T>(script: string, command: unknown): Promise<StoreAnswer<T>> {
    db.exec('BEGIN')
    try {
      const reply = participant.execute({ script, command: json(command) }, portOf(db))
      if (reply.kind !== 'participated') throw new Error(reply.diagnostic)
      db.exec('COMMIT')
      return { kind: 'committed', value: json(reply.response) as T }
    } catch {
      db.exec('ROLLBACK')
      return { kind: 'rolled-back' }
    }
  }

  async function read<T>(name: string, ...args: string[]): Promise<StoreRead<T>> {
    try {
      const outcome = reader.read(json({ read: name, args }), portOf(db))
      return outcome.kind === 'read'
        ? { kind: 'read', value: json(outcome.output) as T }
        : { kind: 'unavailable' }
    } catch {
      return { kind: 'unavailable' }
    }
  }

  return {
    db,
    register: command => commit('register', command),
    associate: command => commit('associate', command),
    dissociate: command => commit('dissociate', command),
    govern: command => commit('govern', command),
    setRulesReach: command => commit('set-rules-reach', command),
    destroy: command => commit('destroy', command),
    adopt: command => commit('adopt', command),
    recordChange: command => commit('record-change', command),
    noteUnrecorded: command => commit('note-unrecorded', command),
    onCopies: (script, command) => commit(script, command),
    state: (tenant, workspace) => read('state', tenant, workspace),
    memberships: tenant => read('memberships', tenant),
    operation: (tenant, operation) => read('operation', tenant, operation),
    sourceRevision: (tenant, workspace) => read('source-revision', tenant, workspace),
    adoption: (tenant, key) => read('adoption', tenant, key),
    change: (tenant, id, atMs) => read('change', tenant, id, String(atMs)),
    changesFrom: (instance, atMs) => read('changes-from', instance, String(atMs)),
    copy: copy => read('copy', copy),
    copiesIn: workspace => read('copies-in', workspace),
    copiesLaidOut: limit => read('copies-laid-out', String(limit)),
    copiesFor: (tenant, line) => read('copies-for', tenant, line),
    sourceAt: source => read('source-at', source),
    landings: (source, before, limit) =>
      read('landings', source, String(before ?? Number.MAX_SAFE_INTEGER), String(limit)),
    landing: landing => read('landing', landing),
    keptOver: (atMs, limit) => read('kept-over', String(atMs), String(limit)),
    landingsDue: (atMs, limit) => read('landings-due', String(atMs), String(limit)),
    landingsSorted: (tenant, line) => read('landings-sorted', tenant, line),
    tellingsOwed: limit => read('tellings-owed', String(limit)),
    changes: ({ instance, after, limit, atMs }) =>
      read('changes', instance, String(after), String(limit), String(atMs)),
  }
}
