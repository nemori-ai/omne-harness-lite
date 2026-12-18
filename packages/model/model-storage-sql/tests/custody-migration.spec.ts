// A database of the earlier release, where the tenant share counted the calls that still kept their
// request, takes the custody migration on its first open: the share it counts afterwards is the
// number of calls whose result is still in producer custody (#2403).
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { decodeDispatchId, type ModelCallId } from '@omne-harness/model-contract'
import type { CallAccountReport, WriteContext } from '@omne-harness/model-contract/provider'
import { CUSTODY_MIGRATION, TABLES, modelStorageMaterials } from '@omne-harness/model-storage-sql'
import type { MigrationModule, QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { HELD_CALLS_SQL } from '../src/reads.ts'
import { callId, instanceId, opId, proof, sqlCommands, tenantOf, textOf, unbox } from './fixture.ts'

const A = tenantOf('a')
const B = tenantOf('b')
const LOST = {
  kind: 'failed',
  fault: { cause: 'stream-lost', diagnostic: 'socket closed', upstreamStatus: null },
} as const
const COST: CallAccountReport = {
  usage: [],
  cost: [{ state: 'known', lexeme: '0.0000916', unit: 'openrouter-credit', source: 'billable' }],
  trimmed: { state: 'unknown', unit: 'token' },
  place: 'openrouter/OpenAI',
  duration: { state: 'unknown' },
  revision: '1',
}
// The statement the earlier release counted the share with.
const EARLIER_HELD_SQL = 'SELECT COUNT(*) FROM md_call WHERE tenant = ? AND request IS NOT NULL'

type End = 'producer' | 'warm' | 'late' | 'abandoned' | 'released'

/** Calls in each custody and cleanup state that the earlier release left with their request kept. */
async function storeOfEveryEnd() {
  const subject = sqlCommands([A, B])
  const { commands, core } = subject
  async function call(tenant: typeof A, name: string, end: End): Promise<ModelCallId> {
    const id = callId(name)
    const admit = core.admitOf(tenant, id, opId(`admit-${name}`))
    const warmth = end === 'warm' ? { warmth: { until: '2026-10-19T02:00:00.000Z' } } : {}
    unbox(await commands.admit({ ...admit, ...warmth }))
    if (end === 'producer') return id
    const access = { principal: admit.principal, tenant, call: id }
    const execution = unbox(
      await commands.claim({
        ...access,
        instance: instanceId(),
        operation: opId(`claim-${name}`),
        continuity: proof(id),
      }),
    )
    let serial = 0
    const write = async (): Promise<WriteContext> => ({
      ...execution,
      operation: opId(`${name}-${++serial}`),
      expected: unbox(await commands.loadRecovery(access)).state.revision,
    })
    const dispatch = unbox(decodeDispatchId(`mdisp_${name}`))
    const supplier = admit.request.suppliers[0]
    unbox(
      await commands.prepareDispatch({
        ...(await write()),
        dispatch,
        supplier,
        policyDecision: null,
      }),
    )
    unbox(
      await commands.recordMaterialization({
        ...(await write()),
        dispatch,
        receipt: {
          supplier: supplier.adoption,
          representation: admit.request.representation,
          payloadDigest: 'a'.repeat(64),
        },
        window: 'w-1',
      }),
    )
    unbox(await commands.recordSend({ ...(await write()), dispatch, state: 'started' }))
    unbox(
      await commands.preserve({
        ...(await write()),
        dispatch,
        window: 'w-1',
        facts: [
          { kind: 'response', request: `gen-${name}` },
          { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
          { kind: 'block-delta', index: '0', delta: 'half' },
          { kind: 'ended', termination: LOST },
        ],
      }),
    )
    const result = unbox(await commands.settle({ ...(await write()), termination: LOST })).version
    if (end === 'abandoned') {
      unbox(
        await commands.abandon({
          ...access,
          operation: opId(`abandon-${name}`),
          result,
          basis: { kind: 'refused', refusal: 'conflict' },
        }),
      )
      return id
    }
    unbox(
      await commands.handoff({
        ...access,
        operation: opId(`ack-${name}`),
        result,
        evidence: { kind: 'processed', completion: proof(`${id}/${result}`, 'consumer') },
      }),
    )
    if (end === 'late')
      unbox(
        await commands.recordLateFact({
          ...access,
          dispatch,
          operation: opId(`late-${name}`),
          source: proof(`${id}/${dispatch}`, 'supplier'),
          fact: { kind: 'account', event: 'cost-lookup', value: COST },
        }),
      )
    const cleaned = unbox(
      await commands.advanceCleanup({ ...execution, operation: opId(`cleanup-${name}`) }),
    )
    expect(cleaned).toMatchObject(
      end === 'released' ? { cleanup: 'released' } : { cleanup: 'blocked' },
    )
    return id
  }
  await call(A, 'producer', 'producer')
  await call(A, 'warm', 'warm')
  await call(A, 'late', 'late')
  await call(A, 'abandoned', 'abandoned')
  await call(A, 'released', 'released')
  await call(B, 'other', 'producer')
  return subject
}

function rowsOf(db: DatabaseSync, sql: string, params: readonly SqlValue[]): QueryRows {
  const statement = db.prepare(sql)
  statement.setReadBigInts(true)
  const bound = params.map(value => (typeof value === 'boolean' ? Number(value) : value))
  if (/^\s*SELECT/iu.test(sql)) {
    const rows = statement.all(...bound) as Record<string, never>[]
    const columns = rows[0] === undefined ? [] : Object.keys(rows[0])
    return {
      columns,
      rows: rows.map(row => columns.map(name => row[name] ?? null)),
      changes: 0n,
      lastInsertRowid: null,
    }
  }
  const result = statement.run(...bound)
  return { columns: [], rows: [], changes: BigInt(result.changes), lastInsertRowid: null }
}

async function migrations() {
  return Promise.all(
    modelStorageMaterials().migrations.map(async item => ({
      id: item.id,
      module: ((await import(/* @vite-ignore */ item.moduleUrl)) as { default: MigrationModule })
        .default,
    })),
  )
}

describe('the custody migration', () => {
  it('counts the share of a database of the earlier release as the calls still in producer custody', async () => {
    const subject = await storeOfEveryEnd()
    const columns = TABLES.call.columns.map(column => column.name)
    const kept = subject.sqlite.rows(
      subject.domain,
      `SELECT ${columns.join(', ')} FROM md_call`,
      [],
    )
    const all = await migrations()
    const db = new DatabaseSync(':memory:')
    const port = { execute: (sql: string, params: readonly SqlValue[]) => rowsOf(db, sql, params) }
    for (const { id, module } of all) if (id !== CUSTODY_MIGRATION.id) module.up(port)
    const insert = `INSERT INTO md_call (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
    for (const row of kept) port.execute(insert, row)
    const count = (sql: string, tenant: typeof A) => port.execute(sql, [textOf(tenant)]).rows
    expect(count(EARLIER_HELD_SQL, A)).toEqual([[4n]])

    const custody = all.find(item => item.id === CUSTODY_MIGRATION.id)?.module
    if (custody === undefined) throw new Error('the materials list no custody migration')
    custody.up(port)
    expect(custody.verify(port)).toEqual({ kind: 'verified' })
    expect(count(HELD_CALLS_SQL, A)).toEqual([[1n]])
    expect(count(HELD_CALLS_SQL, B)).toEqual([[1n]])
    expect(subject.sqlite.rows(subject.domain, HELD_CALLS_SQL, [textOf(A)])).toEqual([[1n]])
  })
})
