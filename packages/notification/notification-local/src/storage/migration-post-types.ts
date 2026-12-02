import type { MigrationModule, MigrationPort, SqlValue } from '@omne-harness/sql-contract/worker'
import { POST_TYPES_MIGRATION, STRATEGIES_TABLE, SUBSCRIPTIONS_TABLE } from './schema.ts'

const SOURCE = 'agent.posts'
const OLD = 'post'
const NEW = 'routine'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Every `{ source: agent.posts, type: post }` in a value, at any depth, made the routine one. */
function renamed(value: Json): Json {
  if (Array.isArray(value)) return value.map(renamed)
  if (value === null || typeof value !== 'object') return value
  const out = Object.fromEntries(Object.entries(value).map(([key, each]) => [key, renamed(each)]))
  return out.source === SOURCE && out.type === OLD ? { ...out, type: NEW } : out
}

function sent(record: Json): Json {
  const send = record as { event: { type: string } }
  return send.event.type === OLD ? { ...send, event: { ...send.event, type: NEW } } : record
}

function rewrite(
  port: MigrationPort,
  table: string,
  where: [string, SqlValue[]],
  edit: (record: Json) => Json,
): void {
  const found = port.execute(`SELECT rowid, record FROM ${table} WHERE ${where[0]}`, where[1]).rows
  for (const [rowid, record] of found) {
    const next = JSON.stringify(edit(JSON.parse(String(record)) as Json))
    port.execute(`UPDATE ${table} SET record = ? WHERE rowid = ?`, [next, rowid ?? null])
  }
}

/** Agents post an urgent and a routine type now. The one type they posted before was always weak for people, so its posts, the subscriptions to it and the strategies that name it become the routine one. A migration that ran is never edited: this is a seventh one. */
export default {
  ...POST_TYPES_MIGRATION,
  up(port) {
    rewrite(port, 'nt_sends', ['source = ?', [SOURCE]], sent)
    rewrite(port, SUBSCRIPTIONS_TABLE, ['source = ? AND type = ?', [SOURCE, OLD]], renamed)
    port.execute(`UPDATE ${SUBSCRIPTIONS_TABLE} SET type = ? WHERE source = ? AND type = ?`, [
      NEW,
      SOURCE,
      OLD,
    ])
    rewrite(port, STRATEGIES_TABLE, ['1 = 1', []], renamed)
  },
  verify(port) {
    const sql = `SELECT count(*) FROM ${SUBSCRIPTIONS_TABLE} WHERE source = ? AND type = ?`
    const left = Number(port.execute(sql, [SOURCE, OLD]).rows[0]?.[0])
    return left === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `${left} subscriptions to ${SOURCE} ${OLD} are left` }
  },
} satisfies MigrationModule
