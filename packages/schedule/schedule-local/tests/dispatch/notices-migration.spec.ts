// @module-tag slow
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createScheduleDefinitionRef } from '@omne-harness/schedule'
import type { MigrationPort, SqlCell, SqlValue } from '@omne-harness/sql-contract/worker'
import management from '../../src/storage/migration.ts'
import dispatch from '../../src/storage/dispatch-migration.ts'
import notices from '../../src/storage/notices-migration.ts'
import drb from '../../src/storage/drb-migration.ts'
import { canonical } from '../../src/storage/encoding.ts'
import { recordSchema, revisionSchema } from '../../src/storage/schema.ts'
import { jobRecordSchema } from '../../src/storage/dispatch-jobs.ts'
import { saveRecord } from '../../src/storage/records.ts'
import { dispatchWorld, everyMinute, MINUTE } from './world.ts'

const JSON_COLUMNS: Record<string, string> = {
  sc_schedules: 'record',
  sc_definitions: 'definition',
  sc_revisions: 'record',
  sc_operations: 'result',
  sc_outbox: 'event',
  sc_dispatch: 'state',
  sc_receipts: 'receipt',
  sc_jobs: 'job',
  sc_lapses: 'lapse',
}
const TABLES = [
  ...Object.keys(JSON_COLUMNS),
  'sc_observations',
  'sc_watch',
  'sc_sources',
  'sc_job_events',
]

function portOf(db: DatabaseSync): MigrationPort {
  return {
    execute(sql, params) {
      const statement = db.prepare(sql)
      statement.setReturnArrays(true)
      const rows = statement.all(...(params as never[])) as unknown as SqlCell[][]
      return { columns: [], rows, changes: 0n, lastInsertRowid: null }
    },
  }
}

/** The shape stored before the contract dropped a purpose's notifications: hand-written on purpose, it is the old shape. */
function oldShape(value: unknown, refs: ReadonlyMap<string, string>, extra: unknown): unknown {
  if (typeof value === 'string') return refs.get(value) ?? value
  if (Array.isArray(value)) return value.map(item => oldShape(item, refs, extra))
  if (value === null || typeof value !== 'object') return value
  const next = Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, oldShape(item, refs, extra)]),
  )
  return (value as { kind?: unknown }).kind === 'execution' && 'work' in value
    ? { ...next, notifications: extra }
    : next
}

const OLD_NOTIFICATIONS = [{ on: 'failed', channel: 'inbox' }]

describe(
  "the notices migration rewrites records stored with a purpose's notifications",
  { tags: ['slow'], timeout: 300_000 },
  () => {
    it('drops them, names each definition by its content again, and the old schedule saves again', async () => {
      const w = await dispatchWorld({ programs: {} })
      const ids = [
        await w.create(everyMinute(), 'empty'),
        await w.create(everyMinute({ label: 'Second' }), 'full'),
      ]
      const dispatcher = w.dispatcher()
      await dispatcher.round()
      w.time.advance(MINUTE)
      await dispatcher.round()
      const current = Object.fromEntries(
        TABLES.map(table => [table, w.rows(`SELECT * FROM ${table} ORDER BY rowid`)]),
      )
      await dispatcher.close()
      await w.close()
      const extraOf = (row: Record<string, unknown>) =>
        row['schedule_id'] === ids[1] ? OLD_NOTIFICATIONS : []
      const refs = new Map<string, string>()
      for (const row of current['sc_definitions'] ?? []) {
        const old = oldShape(JSON.parse(String(row['definition'])), new Map(), extraOf(row))
        refs.set(
          String(row['definition_ref']),
          createScheduleDefinitionRef({
            owner: JSON.parse(String(row['owner'])),
            scheduleId: row['schedule_id'] as never,
            definitionRevision: Number(row['revision']),
            definition: old as never,
          }),
        )
      }
      expect(refs.size).toBe(2)
      const db = new DatabaseSync(':memory:')
      const port = portOf(db)
      management.up(port)
      dispatch.up(port)
      for (const table of TABLES)
        for (const row of current[table] ?? []) {
          const column = JSON_COLUMNS[table]
          // The release before the DRB column wrote no such column.
          const { drb_ref: _drb, ...stored }: Record<string, unknown> = { ...row }
          if (column !== undefined)
            stored[column] = canonical(
              oldShape(JSON.parse(String(row[column])), refs, extraOf(row)),
            )
          if (table === 'sc_definitions')
            stored['definition_ref'] = refs.get(String(row['definition_ref']))
          const names = Object.keys(stored)
          port.execute(
            `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
            Object.values(stored) as SqlValue[],
          )
        }
      const before = db.prepare('SELECT record FROM sc_schedules').all()
      expect(before.every(row => String(row['record']).includes('"notifications"'))).toBe(true)
      notices.up(port)
      expect(notices.verify(port)).toEqual({ kind: 'verified' })
      drb.up(port)
      const migrated = Object.fromEntries(
        TABLES.map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]),
      )
      expect(migrated).toEqual(current)
      expect(db.prepare('SELECT * FROM sc_job_notices').all()).toEqual([])
      for (const row of migrated['sc_schedules'] ?? []) {
        const record = recordSchema.parse(JSON.parse(String(row['record'])))
        expect(record.definitionRef).toBe(createScheduleDefinitionRef(record.view))
        saveRecord(port as never, {
          ...record,
          view: { ...record.view, control: 'paused' },
        })
      }
      for (const row of migrated['sc_revisions'] ?? [])
        revisionSchema.parse(JSON.parse(String(row['record'])))
      const jobs = (migrated['sc_jobs'] ?? []).map(row =>
        jobRecordSchema.parse(JSON.parse(String(row['job']))),
      )
      expect(jobs.length).toBe(2)
    })
  },
)
