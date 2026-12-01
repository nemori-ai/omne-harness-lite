import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { notificationSqlMaterials } from '@omne-harness/notification-local'
import { filterSchema, recipientKey, type Subscription } from '@omne-harness/notification-contract'
import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'
import { sqlTxn } from '../../src/storage/facts.ts'
import { subscriptionSchema } from '../../src/storage/schema.ts'

const { migrations } = notificationSqlMaterials()
const load = async (id: string) =>
  z
    .custom<MigrationModule>(value => typeof value === 'object' && value !== null)
    .parse((await import(migrations.find(each => each.id === id)?.moduleUrl ?? '')).default)
const rows = z.array(z.array(z.union([z.string(), z.number(), z.bigint(), z.null()])))

function port(db: DatabaseSync): MigrationPort {
  return {
    execute(sql, params) {
      const statement = db.prepare(sql)
      statement.setReturnArrays(true)
      const bound = params.map(value => (typeof value === 'boolean' ? Number(value) : value))
      const columns = statement.columns().map(column => column.name)
      if (columns.length > 0)
        return {
          columns,
          rows: rows.parse(statement.all(...bound)),
          changes: 0n,
          lastInsertRowid: null,
        }
      statement.run(...bound)
      return { columns, rows: [], changes: 0n, lastInsertRowid: null }
    },
  }
}

const old: Subscription = subscriptionSchema.parse({
  recipient: { kind: 'agent', ref: 'a1' },
  source: 'demo.builds',
  type: 'failed',
  scope: { kind: 'all' },
  level: 'strong',
  note: 'from before filters',
  term: { kind: 'standing' },
  creator: { kind: 'system', principalRef: 'p' },
  expired: false,
})

it('opens a store written before filters, reads its subscriptions as unfiltered, and keeps a filtered one beside each', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    const sql = port(db)
    ;(await load('notification-1')).up(sql)
    db.prepare(
      'INSERT INTO nt_subscriptions (recipient, source, type, scope, record) VALUES (?, ?, ?, ?, ?)',
    ).run(
      recipientKey(old.recipient),
      old.source,
      old.type,
      JSON.stringify(old.scope),
      JSON.stringify(old),
    )
    const filters = await load('notification-5')
    filters.up(sql)
    expect(filters.verify(sql)).toEqual({ kind: 'verified' })
    const txn = sqlTxn(sql)
    expect(txn.subscription(old)).toEqual(old)
    const narrowed = {
      ...old,
      level: 'weak' as const,
      filter: filterSchema.parse({ service: { equals: 'billing' } }),
    }
    txn.putSubscription(narrowed)
    expect(txn.subscriptionsOf(old.recipient)).toEqual([old, narrowed])
    expect(txn.subscription(narrowed)).toEqual(narrowed)
    expect(
      txn.subscription({ ...old, filter: filterSchema.parse({ service: { equals: 'auth' } }) }),
    ).toBe(null)
    expect(db.prepare('SELECT count(*) AS n FROM nt_subscriptions').get()).toEqual({ n: 0 })
    txn.deleteSubscription(old)
    expect(txn.subscriptionsFor(old.source, old.type)).toEqual([narrowed])
  } finally {
    db.close()
  }
})
