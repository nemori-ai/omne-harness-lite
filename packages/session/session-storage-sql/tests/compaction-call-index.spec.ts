import { expect, it } from 'vitest'
import type { HistoryEntry } from '@omne-harness/session-contract'
import { indexCompactionCall, openCompactionCalls } from '../src/worker/compaction-calls.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const basis = (record: string) => ({
  owner: 'agent',
  record,
  revision: '1',
  digest: `sha256:${record}`,
})
const origin = { owner: 'agent', via: 'same-log', source: basis('origin') }
// The stored form of a Session entry body: JSON as a tagged tree.
const tagged = (plain: unknown): unknown => {
  if (plain === null) return { kind: 'null' }
  if (typeof plain === 'string') return { kind: 'string', value: plain }
  const entries = Object.entries(plain as object).map(([key, value]) => ({
    key,
    value: tagged(value),
  }))
  return { kind: 'object', entries }
}
const rowOf = (id: string, kind: string, payload: unknown) =>
  ({ id, revision: id, kind, payload: tagged(payload), origin }) as unknown as HistoryEntry
const binding = (call: string) => ({
  producer: { kind: 'tool', call },
  action: 'action',
  consumer: { owner: 'agent', work: 'w', position: 'p', purpose: 'action' },
  request: basis('request'),
  initiatingAttempt: null,
})
const bound = (id: string, call: string, association: unknown) =>
  rowOf(id, 'call.bound', {
    consumption: 'c',
    registration: { kind: 'associated', binding: binding(call), purpose: 'action' },
    association,
    kind: 'tool',
  })

it('unbinds a call whose association is taken back, and binds it again on the next association', () => {
  const { port, db } = migratedPort()
  const scope = { tenant: 't', session: 's' }
  try {
    indexCompactionCall(port, scope, bound('1', 'lost', null))
    expect(openCompactionCalls(port, scope).flatMap(call => call.entries)).toEqual(['1'])
    const taken = rowOf('2', 'call.unassociated', { consumption: 'c', basis: basis('not-taken') })
    indexCompactionCall(port, scope, taken)
    expect(openCompactionCalls(port, scope).flatMap(call => call.entries)).toEqual([])
    indexCompactionCall(port, scope, bound('3', 'again', basis('associated')))
    expect(openCompactionCalls(port, scope).flatMap(call => call.entries)).toEqual(['1', '3'])
  } finally {
    db.close()
  }
})

it.each([0, 2000, 20000])(
  'reads only current protection with %i completed call identities',
  count => {
    const { port, db } = migratedPort()
    try {
      if (count > 0)
        db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ${count})
      INSERT INTO sl_compaction_call SELECT 't', 's', 'old-' || i, 'entry-' || i, NULL, 1, 1, 0, 0 FROM n`)
      port.execute('INSERT INTO sl_compaction_call VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        't',
        's',
        'current',
        'origin',
        'association',
        1n,
        2n,
        1n,
        1n,
      ])
      const observed: { sql: string; rows: number }[] = []
      const read = {
        execute: (sql: string, params: Parameters<typeof port.execute>[1]) => {
          const result = port.execute(sql, params)
          observed.push({ sql, rows: result.rows.length })
          return result
        },
      }
      expect(openCompactionCalls(read, { tenant: 't', session: 's' })).toEqual([
        { consumption: 'current', entries: ['origin', 'association'] },
      ])
      expect(observed.map(item => item.rows)).toEqual([1])
      const statement = observed[0]?.sql
      if (statement === undefined) throw new Error('missing query')
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${statement}`).all('t', 's')
      expect(JSON.stringify(plan)).toContain('USING INDEX sl_compaction_open_call_idx')
    } finally {
      db.close()
    }
  },
)
