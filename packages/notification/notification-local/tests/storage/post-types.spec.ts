import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { notificationSqlMaterials } from '@omne-harness/notification-local'
import type { Subscription } from '@omne-harness/notification-contract'
import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'
import { sendOf, sqlTxn, strategyOf } from '../../src/storage/facts.ts'
import {
  sendRecordSchema,
  strategyRecordSchema,
  subscriptionSchema,
} from '../../src/storage/schema.ts'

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

const subscription = (source: string, type: string): Subscription =>
  subscriptionSchema.parse({
    recipient: { kind: 'person' },
    source,
    type,
    scope: { kind: 'subject', equals: 'ses_1' },
    level: 'strong',
    note: null,
    term: { kind: 'standing' },
    creator: { kind: 'system', principalRef: 'p' },
    expired: false,
  })
const sent = (source: string, type: string) =>
  sendRecordSchema.parse({
    identity: { tenant: 't1', source, eventId: `${source}-1` },
    event: {
      type,
      subject: 'ses_1',
      at: '2026-11-18T06:00:00.000Z',
      content: { title: '周报', body: '', locator: null },
      replaceKey: null,
      renotify: false,
      named: [{ kind: 'person' }],
      origin: null,
    },
    external: false,
    acceptedAt: '2026-11-18T06:00:00.000Z',
    recipients: [{ kind: 'person' }],
  })
const strategy = (type: string) =>
  strategyRecordSchema.parse({
    chosen: {
      kind: 'notification.tiered',
      params: {
        assign: [
          { source: 'agent.posts', type, scope: null, batch: 'weekly' },
          { source: 'owner.posts', type: 'post', scope: null, batch: 'weekly' },
        ],
        quiet: [{ breakthrough: { named: false, types: [{ source: 'agent.posts', type }] } }],
      },
    },
    revision: 1,
    since: '2026-11-18T06:00:00.000Z',
  })

it('opens a store written while agents posted one type: its posts, subscriptions and choices are the routine one, the other sources untouched', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    const sql = port(db)
    for (const id of ['notification-1', 'notification-3', 'notification-5'])
      (await load(id)).up(sql)
    const txn = sqlTxn(sql)
    for (const source of ['agent.posts', 'owner.posts']) {
      txn.putSubscription(subscription(source, 'post'))
      txn.insertSend(sent(source, 'post'))
    }
    txn.putStrategy({ kind: 'person' }, strategy('post'))
    const renamed = await load('notification-7')
    renamed.up(sql)
    expect(renamed.verify(sql)).toEqual({ kind: 'verified' })
    expect(txn.subscriptionsOf({ kind: 'person' })).toEqual([
      subscription('agent.posts', 'routine'),
      subscription('owner.posts', 'post'),
    ])
    const { source, type } = subscription('agent.posts', 'post')
    expect(txn.subscriptionsFor(source, type)).toEqual([])
    expect(sendOf(sql, 'agent.posts', 'agent.posts-1')).toEqual(sent('agent.posts', 'routine'))
    expect(sendOf(sql, 'owner.posts', 'owner.posts-1')).toEqual(sent('owner.posts', 'post'))
    expect(strategyOf(sql, { kind: 'person' })).toEqual(strategy('routine'))
  } finally {
    db.close()
  }
})
