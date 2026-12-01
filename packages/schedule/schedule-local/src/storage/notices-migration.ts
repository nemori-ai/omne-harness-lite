import { createScheduleDefinitionRef } from '@omne-harness/schedule'
import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'
import { canonical } from './encoding.ts'
import { NOTICES_MIGRATION, NOTICES_TABLES } from './dispatch-schema.ts'

const JSON_COLUMNS = [
  ['sc_schedules', 'record'],
  ['sc_definitions', 'definition'],
  ['sc_revisions', 'record'],
  ['sc_operations', 'result'],
  ['sc_outbox', 'event'],
  ['sc_dispatch', 'state'],
  ['sc_receipts', 'receipt'],
  ['sc_jobs', 'job'],
  ['sc_lapses', 'lapse'],
] as const

/** The contract no longer has a purpose's notifications: drop them, and name each definition by its content again. */
function rewrite(value: unknown, refs: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return refs.get(value) ?? value
  if (Array.isArray(value)) return value.map(item => rewrite(item, refs))
  if (value === null || typeof value !== 'object') return value
  const entries = Object.entries(value).filter(
    ([key]) => !(key === 'notifications' && (value as { kind?: unknown }).kind === 'execution'),
  )
  return Object.fromEntries(entries.map(([key, item]) => [key, rewrite(item, refs)]))
}

function rows(port: MigrationPort, sql: string) {
  return port.execute(sql, []).rows
}

function definitionRefs(port: MigrationPort) {
  const refs = new Map<string, string>()
  const none = new Map<string, string>()
  for (const [rowid, owner, scheduleId, revision, ref, text] of rows(
    port,
    'SELECT rowid, owner, schedule_id, revision, definition_ref, definition FROM sc_definitions',
  )) {
    const definition = rewrite(JSON.parse(String(text)), none)
    const next = createScheduleDefinitionRef({
      owner: JSON.parse(String(owner)),
      scheduleId: scheduleId as never,
      definitionRevision: Number(revision),
      definition: definition as never,
    })
    if (next === String(ref)) continue
    refs.set(String(ref), next)
    port.execute('UPDATE sc_definitions SET definition_ref = ? WHERE rowid = ?', [
      next,
      Number(rowid),
    ])
  }
  return refs
}

export default {
  ...NOTICES_MIGRATION,
  up(port) {
    port.execute(
      'CREATE TABLE sc_job_notices (owner TEXT NOT NULL, job_id TEXT NOT NULL, event TEXT NOT NULL, state TEXT NOT NULL, notice TEXT NOT NULL, PRIMARY KEY(owner, job_id, event))',
      [],
    )
    port.execute(
      "CREATE INDEX sc_job_notices_open ON sc_job_notices(owner, job_id) WHERE state IN ('pending', 'unknown')",
      [],
    )
    const refs = definitionRefs(port)
    for (const [table, column] of JSON_COLUMNS)
      for (const [rowid, text] of rows(port, `SELECT rowid, ${column} FROM ${table}`)) {
        const next = canonical(rewrite(JSON.parse(String(text)), refs))
        if (next !== String(text))
          port.execute(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`, [next, Number(rowid)])
      }
  },
  verify(port) {
    for (const table of NOTICES_TABLES) port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    const none = new Map<string, string>()
    for (const [table, column] of JSON_COLUMNS)
      for (const [, text] of rows(port, `SELECT rowid, ${column} FROM ${table}`))
        if (
          canonical(rewrite(JSON.parse(String(text)), none)) !== canonical(JSON.parse(String(text)))
        )
          return { kind: 'failed', diagnostic: `${table} keeps notifications` }
    return { kind: 'verified' }
  },
} satisfies MigrationModule
