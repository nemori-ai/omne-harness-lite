import { readFileSync } from 'node:fs'
import type { JsonValue, SqlIdentity } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { evidence, sessionId } from '@omne-harness/session-contract/testing'
import {
  blobDigest,
  decodeExecutionBlobsReply,
  decodeExecutionRecordBlob,
  decodeExecutionRecordEvents,
  decodeExecutionRecordFacts,
  decodeExecutionRecordOpen,
  decodeExecutionRecordOperation,
  decodeExecutionRecordReply,
  decodeExecutionRecordRetired,
  decodeExecutionSweepReply,
  EXECUTION_BATCH_MAX_FACTS,
  EXECUTION_FACT_MAX_BYTES,
  executionRecordBlobFacts,
  executionRecordFacts,
  executionRecordSweepFacts,
  type ExecutionBlobRecord,
  type ExecutionFactRecord,
  type ExecutionRecordWrite,
} from '../src/participants.ts'
import { canonicalText } from '../src/codec.ts'
import { preadmissionFacts } from '../src/preadmission.ts'
import { sessionStorageMaterials } from '../src/materials.ts'
import factBlobMigration from '../src/worker/fact-blob-migration.ts'
import executionRecord from '../src/worker/execution-record.ts'
import readBlob from '../src/worker/read-blob.ts'
import readExecutionBatches from '../src/worker/read-execution-batches.ts'
import readExecutionEvents from '../src/worker/read-execution-events.ts'
import readExecutionOpen from '../src/worker/read-execution-open.ts'
import readExecutionOperation from '../src/worker/read-execution-operation.ts'
import { app, TENANT_A, TENANT_B, TENANT_C, textOf, type App } from './fixtures/app.ts'
import { FIXTURE_READ_OUTPUT_LIMIT_BYTES } from './fixtures/read-limit.ts'
import { packedLiteral, unpacked } from './fixtures/packed.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const SESSION = 'session-1'

it('shares the complete compaction body across durable custody and handoff blobs', async () => {
  const a = await session()
  const message = { role: 'compaction', blocks: [{ kind: 'text', text: 'one stored summary' }] }
  const payloads = [
    canonicalText({ outcome: { kind: 'completed', message } }),
    canonicalText({ request: { candidate: message }, decision: { message } }),
  ]
  const committed = await a.provider.storage.commit({
    identity: identity('shared-compaction'),
    combinationVersion: 'c1',
    manifestDigest: 'a'.repeat(64),
    commands: [
      executionRecordBlobFacts({ tenant: TENANT_A, blobs: payloads.map(value => block(value)) }),
    ],
  })
  expect(committed.kind).toBe('committed')
  const stored = a.provider.select('dom_0', 'SELECT digest, payload FROM sl_blob').rows
  expect(stored).toHaveLength(3)
  expect(stored.filter(row => unpacked(row[1]).includes('one stored summary'))).toHaveLength(1)
  for (const payload of payloads) {
    const result = decodeExecutionRecordBlob(
      await read(a, 'execution-record.blob', {
        tenant: textOf(TENANT_A),
        digest: blobDigest(payload),
      }),
    )
    expect(result).toMatchObject({ kind: 'blob', payload, digest: blobDigest(payload) })
  }
})

const block = (payload: string, media = 'application/json'): ExecutionBlobRecord => ({
  digest: blobDigest(payload),
  media,
  payload,
})

function factsOf(n: number, execution: string, event = true): ExecutionFactRecord[] {
  const envelope: ExecutionFactRecord = { kind: 'batch', body: { n } }
  if (!event) return [envelope]
  return [
    envelope,
    {
      execution,
      kind: 'event',
      event: {
        sequence: String(n),
        source: evidence(`agent/${execution}/event/${String(n)}`),
        kinds: ['observed'],
        consequences: [{ kind: 'observed' }],
      },
      body: { event: n },
    },
  ]
}

function nth(n: number, over: Partial<ExecutionRecordWrite> = {}): ExecutionRecordWrite {
  const execution = over.execution ?? 'exe_1'
  return {
    tenant: TENANT_A,
    session: sessionId(SESSION),
    execution,
    settledBy: null,
    expected: n === 1 ? null : String(n - 1),
    revision: String(n),
    published: String(n - 1),
    operation: `aop_${String(n)}`,
    digest: `sha256:op-${String(n)}`,
    facts: factsOf(n, execution),
    blobs: [],
    items: [],
    boundaries: [
      {
        execution,
        revision: String(n),
        receipt: evidence(`agent/${execution}/${String(n)}`),
        emittedThrough: String(n),
        acknowledged: '0',
        ended: null,
      },
    ],
    admissions: [],
    ...over,
  }
}

const identity = (name: string, tenant: TenantId = TENANT_A): SqlIdentity => ({
  scope: { kind: 'tenant', tenant: textOf(tenant) },
  transactionDomain: tenant === TENANT_A ? 'dom_0' : 'dom_1',
  operation: name,
  protocolVersion: '2',
  operationKey: `${name}#1`,
})

async function commit(a: App, write: ExecutionRecordWrite, name: string = write.operation) {
  const result = await a.provider.storage.commit({
    identity: identity(name, write.tenant),
    combinationVersion: 'c1',
    manifestDigest: 'a'.repeat(64),
    commands: [executionRecordFacts(write)],
  })
  if (result.kind !== 'committed' && result.kind !== 'rolled_back')
    throw new Error(`the commit did not end: ${JSON.stringify(result)}`)
  const reply = result.responses[0]?.reply
  if (reply === undefined) throw new Error('no reply')
  return { kind: result.kind, reply: decodeExecutionRecordReply(reply) }
}

async function read(a: App, handler: string, input: JsonValue, tenant: TenantId = TENANT_A) {
  const result = await a.provider.storage.read({
    domain: {
      scope: { kind: 'tenant', tenant: textOf(tenant) },
      transactionDomain: tenant === TENANT_A ? 'dom_0' : 'dom_1',
    },
    handler,
    protocol: '1',
    requestKey: 'r',
    input,
  })
  if (result.kind !== 'read') throw new Error(`read ${handler}: ${JSON.stringify(result)}`)
  return result.output
}

const count = (a: App, table: string, domain = 'dom_0'): number =>
  Number(a.provider.select(domain, `SELECT COUNT(*) AS n FROM ${table}`).rows[0]?.[0] ?? 0)

const agentRows = (a: App) => ({
  facts: count(a, 'er_fact'),
  blobs: count(a, 'er_block'),
  operations: count(a, 'er_operation'),
  roots: count(a, 'er_root'),
  heads: count(a, 'er_execution'),
})

async function session(tenant: TenantId = TENANT_A): Promise<App> {
  const a = await app()
  const created = await a.create(tenant, SESSION)
  if (!('ok' in created)) throw new Error('create failed')
  return a
}

const factsRead = async (a: App, after: string, execution?: string) =>
  decodeExecutionRecordFacts(
    await read(a, 'execution-record.facts', {
      tenant: textOf(TENANT_A),
      session: SESSION,
      after,
      ...(execution === undefined ? {} : { execution }),
    }),
  )

describe('the migration execution-record/006-fact-blob', () => {
  const materials = sessionStorageMaterials({
    readOutputLimitBytes: FIXTURE_READ_OUTPUT_LIMIT_BYTES,
  })

  it('runs after the migrations whose tables it drops', () => {
    const descriptor = materials.migrations.find(item => item.id === '006-fact-blob')
    expect(descriptor?.owner).toBe('execution-record')
    expect(descriptor?.requires.map(ref => ref.id).sort()).toEqual([
      '001-execution-record',
      '004-state-parts',
      '005-fact-body',
    ])
  })

  it('leaves er_fact and sl_blob, an er_operation without answer, and none of the retired tables', () => {
    const { port } = migratedPort()
    const names = port
      .execute(`SELECT name, sql FROM sqlite_schema WHERE type = 'table' LIMIT 100`)
      .rows.map(row => [String(row[0]), String(row[1])] as const)
    const tables = new Map(names)
    expect(tables.has('er_fact')).toBe(true)
    expect(tables.has('sl_blob')).toBe(true)
    for (const retired of [
      'er_state',
      'er_state_part',
      'er_fact_idx',
      'er_fact_body',
      'er_batch_idx',
    ])
      expect(tables.has(retired), retired).toBe(false)
    expect(tables.get('er_operation')).not.toMatch(/\banswer\b/)
    expect(factBlobMigration.verify(port as never)).toEqual({ kind: 'verified' })
  })

  it('verify fails on a database where it did not run', () => {
    const { port } = migratedPort()
    port.execute('DROP TABLE sl_blob')
    expect(factBlobMigration.verify(port as never).kind).toBe('failed')
  })

  it('the participant owns er_fact and sl_blob, and the session participant reads er_fact', () => {
    const record = materials.participants.find(value => value.participant === 'execution-record')
    const sessionParticipant = materials.participants.find(value => value.participant === 'session')
    expect(record?.ownedTables).toEqual(expect.arrayContaining(['er_fact', 'sl_blob']))
    expect(sessionParticipant?.readTables).toContain('er_fact')
    expect(sessionParticipant?.readTables).not.toContain('er_fact_idx')
  })
})

describe('one publication appends one batch', () => {
  it('writes the batch at the next publication, the envelope alone names the operation, and no answer is stored', async () => {
    const a = await session()
    const write = nth(1, { blobs: [block('{"content":"hello"}')] })
    expect(await commit(a, write)).toEqual({
      kind: 'committed',
      reply: { kind: 'published', published: '1', digest: 'sha256:op-1' },
    })
    const rows = a.provider
      .select(
        'dom_0',
        'SELECT pub, ord, execution, kind, eseq, op, kinds, event, body FROM er_fact ORDER BY pub, ord',
      )
      .rows.map(row => [
        ...row.slice(0, 7),
        row[7] === null ? null : unpacked(row[7]),
        unpacked(row[8]),
      ])
    expect(rows).toEqual([
      [1n, 0n, 'exe_1', 'batch', null, 'aop_1', '[]', null, '{"n":1}'],
      [
        1n,
        1n,
        'exe_1',
        'event',
        1n,
        null,
        '["observed"]',
        canonicalText({
          consequences: [{ kind: 'observed' }],
          control: null,
          source: evidence('agent/exe_1/event/1'),
        }),
        '{"event":1}',
      ],
    ])
    expect(a.provider.select('dom_0', 'SELECT * FROM er_operation').rows).toEqual([
      [textOf(TENANT_A), 'aop_1', SESSION, 'exe_1', 'sha256:op-1', 1n],
    ])
    expect(a.provider.select('dom_0', 'SELECT execution FROM er_block').rows).toEqual([['exe_1']])
    expect(count(a, 'sl_blob')).toBe(0)
    expect(a.provider.select('dom_0', 'SELECT published FROM er_root').rows).toEqual([[1n]])
  })

  it('the participant only appends facts and deletes them only with their settled execution', () => {
    const source = readFileSync(
      new URL('../src/worker/execution-record.ts', import.meta.url),
      'utf8',
    )
    expect(source).toMatch(/'INSERT INTO er_fact \(/u)
    expect(source).not.toMatch(/(UPDATE|REPLACE INTO|OR IGNORE INTO) er_fact\b/u)
    expect(source.match(/DELETE FROM er_fact\b[^']*/gu)).toEqual([
      'DELETE FROM er_fact WHERE tenant = ? AND execution = ?',
    ])
  })

  it('the statements of a later publication carry as many bytes as an earlier one: nothing is rewritten', () => {
    const { port } = migratedPort()
    const bytes: number[] = []
    for (let n = 1; n <= 50; n += 1) {
      let written = 0
      const counting = {
        ...port,
        execute: (sql: string, params: readonly SqlValue[] = []) => {
          if (!/^\s*SELECT/i.test(sql))
            written += params.reduce<number>(
              (total, value) => total + (typeof value === 'string' ? value.length : 8),
              0,
            )
          return port.execute(sql, params)
        },
      }
      const reply = executionRecord.execute(
        structuredClone(executionRecordFacts(nth(n)).facts) as never,
        counting as never,
      )
      expect(reply.kind).toBe('participated')
      bytes.push(written)
    }
    expect(bytes[49]).toBe(bytes[10])
  })

  it.each([
    ['no fact', { facts: [] }, 'no fact'],
    [
      'more facts than a batch holds',
      {
        facts: Array.from({ length: EXECUTION_BATCH_MAX_FACTS + 1 }, (_, index) => ({
          kind: 'fact',
          body: index,
        })),
      },
      `${String(EXECUTION_BATCH_MAX_FACTS + 1)} facts in one batch`,
    ],
    [
      'a body past the bound',
      { facts: [{ kind: 'batch', body: 'x'.repeat(EXECUTION_FACT_MAX_BYTES) }] },
      'a fact',
    ],
    [
      'two events of one sequence',
      { facts: [...factsOf(1, 'exe_1'), ...factsOf(1, 'exe_1').slice(1)] },
      'two facts emit one event',
    ],
    [
      'a block whose digest is not its payload',
      { blobs: [{ ...block('a'), payload: 'b' }] },
      'a blob',
    ],
  ] satisfies readonly (readonly [string, Partial<ExecutionRecordWrite>, string])[])(
    'refuses %s as unsupported, names the rule it breaks, and writes nothing',
    async (_, over, rule) => {
      const a = await session()
      const result = await commit(a, nth(1, over))
      expect(result).toMatchObject({
        kind: 'rolled_back',
        reply: { kind: 'unsupported', reason: `the publication is malformed: ${rule}` },
      })
      expect(agentRows(a)).toEqual({ facts: 0, blobs: 0, operations: 0, roots: 0, heads: 0 })
    },
  )

  it('a fact without a body or a kind is refused', () => {
    const { port } = migratedPort()
    const { facts } = executionRecordFacts(nth(1))
    const raw = facts['write'] as Readonly<Record<string, JsonValue>>
    for (const fact of [{ kind: 'batch' }, { body: 1 }, { kind: '', body: 1 }]) {
      const command = { ...facts, write: { ...raw, facts: [fact] } }
      expect(executionRecord.execute(command as never, port as never).kind).toBe('unsupported')
    }
    expect(port.execute('SELECT COUNT(*) FROM er_fact').rows).toEqual([[0n]])
  })

  it('a body at the bound is taken', async () => {
    const a = await session()
    const body = 'x'.repeat(EXECUTION_FACT_MAX_BYTES - 2)
    expect((await commit(a, nth(1, { facts: [{ kind: 'batch', body }] }))).kind).toBe('committed')
  })
})

describe('the two gates of a concurrent write', () => {
  it('two writers prepared on one count: the second is a revision conflict, reads after its head and appends next', async () => {
    const a = await session()
    const first = nth(1, { operation: 'aop_writer_1', digest: 'sha256:w1' })
    const second = nth(1, {
      operation: 'aop_writer_2',
      digest: 'sha256:w2',
      facts: [{ kind: 'batch', body: { writer: 2 } }],
    })
    expect((await commit(a, first)).reply.kind).toBe('published')
    expect(await commit(a, second)).toEqual({
      kind: 'rolled_back',
      reply: { kind: 'revision-conflict', revision: '1', published: '1' },
    })
    const missed = await factsRead(a, '0')
    expect(missed?.kind === 'facts' ? missed.batches.map(batch => batch.operation) : null).toEqual([
      'aop_writer_1',
    ])
    expect(
      await commit(a, { ...second, expected: '1', revision: '2', published: '1' }, 'aop_writer_2b'),
    ).toEqual({
      kind: 'committed',
      reply: { kind: 'published', published: '2', digest: 'sha256:w2' },
    })
    expect(count(a, 'er_fact')).toBe(3)
  })

  it('a writer of another execution on a stale count is a revision conflict: the count is the gate of the session', async () => {
    const a = await session()
    expect((await commit(a, nth(1))).reply.kind).toBe('published')
    const other = nth(1, {
      execution: 'exe_2',
      operation: 'aop_other',
      digest: 'sha256:other',
      facts: factsOf(1, 'exe_2'),
      boundaries: [],
    })
    expect(await commit(a, other)).toEqual({
      kind: 'rolled_back',
      reply: { kind: 'revision-conflict', revision: null, published: '1' },
    })
    expect(count(a, 'er_fact')).toBe(2)
  })

  it('a write that passes the count check at a taken position collides on the primary key and leaves nothing', async () => {
    const a = await session()
    a.provider.seed(
      'dom_0',
      `INSERT INTO er_fact (tenant, session, pub, ord, execution, kind, eseq, op, kinds, event, body)
       VALUES (?, ?, 1, 0, 'exe_0', 'batch', NULL, 'aop_seed', '[]', NULL, ${packedLiteral('{"seed":true}')})`,
      [textOf(TENANT_A), SESSION],
    )
    const result = await commit(a, nth(1, { blobs: [block('{"collides":true}')] }))
    expect(result).toMatchObject({ kind: 'rolled_back', reply: { kind: 'failed' } })
    expect(agentRows(a)).toEqual({ facts: 1, blobs: 0, operations: 0, roots: 0, heads: 0 })
    expect(
      a.provider
        .select('dom_0', 'SELECT op, body FROM er_fact')
        .rows.map(([op, body]) => [op, unpacked(body)]),
    ).toEqual([['aop_seed', '{"seed":true}']])
  })

  it('an operation with a batch is a conflict that names its digest and publication', async () => {
    const a = await session()
    await commit(a, nth(1))
    expect(
      await commit(a, nth(1, { published: '1', expected: '1', revision: '2' }), 'again'),
    ).toEqual({
      kind: 'rolled_back',
      reply: { kind: 'operation-conflict', digest: 'sha256:op-1', published: '1' },
    })
  })

  it('an operation whose key row is lost still has one batch: the envelope index refuses a second', async () => {
    const a = await session()
    await commit(a, nth(1))
    a.provider.seed('dom_0', 'DELETE FROM er_operation')
    const again = nth(1, {
      published: '1',
      expected: '1',
      revision: '2',
      facts: [{ kind: 'batch', body: { again: true } }],
    })
    expect(await commit(a, again, 'again')).toMatchObject({
      kind: 'rolled_back',
      reply: { kind: 'failed' },
    })
    expect(count(a, 'er_fact')).toBe(2)
  })

  it('an event sequence of an execution is written once', async () => {
    const a = await session()
    await commit(a, nth(1))
    const repeat = nth(2, { facts: factsOf(1, 'exe_1') })
    expect(await commit(a, repeat)).toMatchObject({
      kind: 'rolled_back',
      reply: { kind: 'failed' },
    })
    expect(count(a, 'er_fact')).toBe(2)
  })
})

describe('a failure inside the commit leaves neither the batch nor its blocks', () => {
  it.each([
    ['the second fact row', /INSERT INTO er_fact/u, 2],
    ['the block', /INSERT OR IGNORE INTO er_block/u, 1],
    ['the operation key', /INSERT INTO er_operation/u, 1],
    ['the head row', /INTO er_execution/u, 1],
    ['the publication count', /INTO er_root/u, 1],
  ] as const)('a failure at %s', async (_, pattern, nthStatement) => {
    const a = await session()
    const write = nth(1, { blobs: [block('{"content":"kept once"}')] })
    a.provider.failWrite(pattern, nthStatement, 19)
    expect(await commit(a, write)).toMatchObject({ kind: 'rolled_back', reply: { kind: 'failed' } })
    expect(agentRows(a)).toEqual({ facts: 0, blobs: 0, operations: 0, roots: 0, heads: 0 })
    expect(await factsRead(a, '0')).toEqual({
      kind: 'facts',
      published: '0',
      batches: [],
      next: null,
    })
    expect((await commit(a, write, 'retry')).reply.kind).toBe('published')
    expect(agentRows(a)).toEqual({ facts: 2, blobs: 1, operations: 1, roots: 1, heads: 1 })
  })
})

describe('the stored form of facts and blocks (sql-contract §10.1)', () => {
  it('keeps a short value as text, compresses a long one, and reads both back unchanged', async () => {
    const a = await session()
    const short = block('{"content":"hi"}')
    const long = block(JSON.stringify({ content: 'a long content block '.repeat(50) }))
    const longBody = { text: 'a long fact body '.repeat(20) }
    const [, event] = factsOf(1, 'exe_1')
    if (event === undefined) throw new Error('no event fact')
    const write = nth(1, {
      blobs: [short, long],
      facts: [{ kind: 'batch', body: longBody }, event],
    })
    expect((await commit(a, write)).kind).toBe('committed')

    const markers = a.provider
      .select('dom_0', 'SELECT event, body FROM er_fact ORDER BY pub, ord')
      .rows.map(([stored, body]) => [
        stored === null ? null : (stored as Uint8Array)[0],
        (body as Uint8Array)[0],
      ])
    expect(markers).toEqual([
      [null, 1],
      [1, 0],
    ])
    const blobs = new Map(
      a.provider
        .select('dom_0', 'SELECT digest, payload FROM er_block')
        .rows.map(([digest, payload]) => [String(digest), payload as Uint8Array]),
    )
    expect(blobs.get(short.digest)?.[0]).toBe(0)
    expect(blobs.get(long.digest)?.[0]).toBe(1)

    const facts = await factsRead(a, '0')
    expect(facts).toMatchObject({
      kind: 'facts',
      batches: [{ facts: [{ body: longBody }, { body: { event: 1 } }] }],
    })
    for (const one of [short, long])
      expect(
        decodeExecutionRecordBlob(
          await read(a, 'execution-record.blob', {
            tenant: textOf(TENANT_A),
            execution: 'exe_1',
            digest: one.digest,
          }),
        ),
      ).toMatchObject({ kind: 'blob', payload: one.payload })
  })
})

describe('content blocks', () => {
  it('an execution writes no row of a content the shared table already holds, and reads it from there', async () => {
    const a = await session()
    const one = block('{"content":"held before"}')
    const shared = await a.provider.storage.commit({
      identity: identity('aop_held_first'),
      combinationVersion: 'c1',
      manifestDigest: 'a'.repeat(64),
      commands: [executionRecordBlobFacts({ tenant: TENANT_A, blobs: [one] })],
    })
    expect(shared.kind).toBe('committed')
    expect((await commit(a, nth(1, { blobs: [one] }))).kind).toBe('committed')
    expect(count(a, 'er_block')).toBe(0)
    expect(count(a, 'sl_blob')).toBe(1)
  })

  it('an execution holds one row per digest: twice in one write and again later; the blocks intent without an execution writes the shared table, and the execution then keeps no copy of what it holds', async () => {
    const a = await session()
    const one = block('{"content":"same"}')
    expect((await commit(a, nth(1, { blobs: [one, one] }))).kind).toBe('committed')
    expect((await commit(a, nth(2, { blobs: [one] }))).kind).toBe('committed')
    expect(count(a, 'er_block')).toBe(1)
    const stored = await a.provider.storage.commit({
      identity: identity('aop_blocks'),
      combinationVersion: 'c1',
      manifestDigest: 'a'.repeat(64),
      commands: [executionRecordBlobFacts({ tenant: TENANT_A, blobs: [one, block('other')] })],
    })
    if (stored.kind !== 'committed') throw new Error(JSON.stringify(stored))
    expect(decodeExecutionBlobsReply(stored.responses[0]!.reply)).toEqual({
      kind: 'stored',
      digests: [one.digest, blobDigest('other')],
    })
    expect(count(a, 'sl_blob')).toBe(2)
    expect(
      decodeExecutionRecordBlob(
        await read(a, 'execution-record.blob', { tenant: textOf(TENANT_A), digest: one.digest }),
      ),
    ).toEqual({
      kind: 'blob',
      digest: one.digest,
      media: 'application/json',
      size: String(Buffer.byteLength(one.payload)),
      payload: one.payload,
    })
    const ahead = await a.provider.storage.commit({
      identity: identity('aop_blocks_ahead'),
      combinationVersion: 'c1',
      manifestDigest: 'a'.repeat(64),
      commands: [
        executionRecordBlobFacts({
          tenant: TENANT_A,
          execution: 'exe_1',
          blobs: [block('third'), { ...block('fourth'), shared: true }],
        }),
      ],
    })
    expect(ahead.kind).toBe('committed')
    expect(
      a.provider
        .select('dom_0', 'SELECT execution, digest FROM er_block ORDER BY digest')
        .rows.map(row => row.map(String)),
    ).toEqual([['exe_1', blobDigest('third')]])
    expect(count(a, 'sl_blob')).toBe(3)
    expect(
      decodeExecutionRecordBlob(
        await read(a, 'execution-record.blob', {
          tenant: textOf(TENANT_A),
          execution: 'exe_1',
          digest: one.digest,
        }),
      ),
    ).toMatchObject({ kind: 'blob', digest: one.digest, payload: one.payload })
  })

  it('blocks alone without a valid block are refused and write nothing', async () => {
    const a = await session()
    const refused = await a.provider.storage.commit({
      identity: identity('aop_blocks_bad'),
      combinationVersion: 'c1',
      manifestDigest: 'a'.repeat(64),
      commands: [
        executionRecordBlobFacts({ tenant: TENANT_A, blobs: [{ ...block('a'), payload: 'b' }] }),
      ],
    })
    expect(refused.kind).toBe('rolled_back')
    expect(count(a, 'sl_blob')).toBe(0)
  })
})

describe('the reads of the fact family', () => {
  it('after a publication: only the batches after it, whole, with the count of the snapshot', async () => {
    const a = await session()
    for (let n = 1; n <= 3; n += 1) await commit(a, nth(n))
    const page = await factsRead(a, '1')
    expect(page).toMatchObject({ kind: 'facts', published: '3', next: null })
    expect(page?.kind === 'facts' ? page.batches.map(batch => batch.published) : null).toEqual([
      '2',
      '3',
    ])
    expect(page?.kind === 'facts' ? page.batches[0] : null).toEqual({
      published: '2',
      operation: 'aop_2',
      facts: [
        {
          ord: 0,
          execution: 'exe_1',
          kind: 'batch',
          sequence: null,
          kinds: [],
          event: null,
          body: { n: 2 },
        },
        expect.objectContaining({ ord: 1, sequence: '2', kinds: ['observed'], body: { event: 2 } }),
      ],
    })
    expect(await factsRead(a, '3')).toEqual({
      kind: 'facts',
      published: '3',
      batches: [],
      next: null,
    })
  })

  it('a page holds whole batches: one the row bound cuts goes to the next page, one larger than a page is read whole', () => {
    const { port } = migratedPort()
    seedSession(port, TENANT_A)
    const sizes = [200, 200, 200, EXECUTION_BATCH_MAX_FACTS, 5, EXECUTION_BATCH_MAX_FACTS]
    const wide = (n: number) =>
      Array.from({ length: sizes[n - 1]! }, (_, index) => ({
        kind: index === 0 ? 'batch' : 'fact',
        body: { n, index },
      }))
    for (let n = 1; n <= sizes.length; n += 1) publishOn(port, nth(n, { facts: wide(n) }))
    const pages: number[][] = []
    for (let after: string | null = '0'; after !== null;) {
      const page = decodeExecutionRecordFacts(
        handlerRead(port, readExecutionBatches, factsInput(TENANT_A, after)),
      )
      if (page?.kind !== 'facts') throw new Error('the facts do not read')
      pages.push(page.batches.map(batch => batch.facts.length))
      after = page.next
    }
    expect(pages).toEqual([
      [200, 200],
      [200],
      [EXECUTION_BATCH_MAX_FACTS],
      [5],
      [EXECUTION_BATCH_MAX_FACTS],
    ])
  })

  it('a gap after the publication answers missing, not a shorter log', async () => {
    const a = await session()
    for (let n = 1; n <= 3; n += 1) await commit(a, nth(n))
    a.provider.seed('dom_0', 'DELETE FROM er_fact WHERE pub = 2')
    expect(await factsRead(a, '0')).toEqual({ kind: 'missing', published: '3' })
    a.provider.seed('dom_0', 'DELETE FROM er_fact WHERE pub = 3 AND ord = 0')
    expect(await factsRead(a, '2')).toEqual({ kind: 'missing', published: '3' })
  })

  it('a session published before the fact family answers missing on every read', async () => {
    const a = await session()
    a.provider.seed('dom_0', 'INSERT INTO er_root (tenant, session, published) VALUES (?, ?, 7)', [
      textOf(TENANT_A),
      SESSION,
    ])
    a.provider.seed(
      'dom_0',
      `INSERT INTO er_execution (tenant, execution, session, revision, receipt, emitted_through, ended)
       VALUES (?, 'exe_old', ?, 3, '{}', 3, NULL)`,
      [textOf(TENANT_A), SESSION],
    )
    const missing = { kind: 'missing', published: '7' }
    expect(await factsRead(a, '0')).toEqual(missing)
    expect(await factsRead(a, '0', 'exe_old')).toEqual(missing)
    expect(
      await read(a, 'execution-record.open-executions', {
        tenant: textOf(TENANT_A),
        session: SESSION,
      }),
    ).toEqual(missing)
    expect(
      await read(a, 'execution-record.events', {
        tenant: textOf(TENANT_A),
        session: SESSION,
        execution: 'exe_old',
        after: '0',
      }),
    ).toEqual(missing)
  })

  it('with an execution: only the facts of that execution, and the open executions without the ended one', async () => {
    const a = await session()
    await commit(a, nth(1))
    await commit(
      a,
      nth(2, {
        execution: 'exe_2',
        expected: null,
        revision: '1',
        operation: 'aop_e2',
        facts: factsOf(1, 'exe_2'),
        boundaries: [
          {
            execution: 'exe_2',
            revision: '1',
            receipt: evidence('agent/exe_2/1'),
            emittedThrough: '1',
            acknowledged: '0',
            ended: null,
          },
        ],
      }),
    )
    await commit(
      a,
      nth(3, {
        expected: '1',
        revision: '2',
        boundaries: [
          {
            execution: 'exe_1',
            revision: '2',
            receipt: evidence('agent/exe_1/2'),
            emittedThrough: '3',
            acknowledged: '0',
            ended: { sequence: '3', source: evidence('agent/exe_1/event/3') },
          },
        ],
      }),
    )
    const own = await factsRead(a, '0', 'exe_2')
    expect(own?.kind === 'facts' ? own.batches.map(batch => batch.published) : null).toEqual(['2'])
    expect(
      own?.kind === 'facts'
        ? own.batches.flatMap(batch => batch.facts.map(fact => fact.execution))
        : null,
    ).toEqual(['exe_2', 'exe_2'])
    expect(
      decodeExecutionRecordOpen(
        await read(a, 'execution-record.open-executions', {
          tenant: textOf(TENANT_A),
          session: SESSION,
        }),
      ),
    ).toEqual({
      kind: 'open',
      published: '3',
      executions: [
        {
          execution: 'exe_2',
          revision: '1',
          receipt: evidence('agent/exe_2/1'),
          emittedThrough: '1',
        },
      ],
      next: null,
    })
  })

  it('the events after a sequence, by the event index, with the head of the execution', () => {
    const { port } = migratedPort()
    seedSession(port, TENANT_A)
    for (let n = 1; n <= 5; n += 1) publishOn(port, nth(n))
    const rows: number[] = []
    const output = handlerRead(
      port,
      readExecutionEvents,
      { tenant: textOf(TENANT_A), session: SESSION, execution: 'exe_1', after: '3' },
      rows,
    )
    const page = decodeExecutionRecordEvents(output)
    expect(page).toMatchObject({ kind: 'events', revision: '5', emittedThrough: '5', next: null })
    expect(page?.kind === 'events' ? page.events.map(event => event.sequence) : null).toEqual([
      '4',
      '5',
    ])
    expect(page?.kind === 'events' ? page.events[0] : null).toEqual({
      sequence: '4',
      published: '4',
      ord: 1,
      kind: 'event',
      kinds: ['observed'],
      source: evidence('agent/exe_1/event/4'),
      consequences: [{ kind: 'observed' }],
      control: null,
      batch: null,
      body: { event: 4 },
    })
    expect(rows.at(-1)).toBe(2)
  })

  it('the batch of an operation is read with its key; no answer is stored', async () => {
    const a = await session()
    await commit(a, nth(1))
    const found = decodeExecutionRecordOperation(
      await read(a, 'execution-record.operation', { tenant: textOf(TENANT_A), operation: 'aop_1' }),
    )
    expect(found).toMatchObject({
      digest: 'sha256:op-1',
      session: SESSION,
      execution: 'exe_1',
      published: '1',
    })
    expect(
      found !== null && found !== 'malformed' ? found.facts.map(fact => fact.ord) : null,
    ).toEqual([0, 1])
    expect(
      await read(a, 'execution-record.operation', {
        tenant: textOf(TENANT_A),
        operation: 'aop_none',
      }),
    ).toBeNull()
  })

  it('a session that does not exist and an execution of another session answer denied', async () => {
    const a = await session()
    await commit(a, nth(1))
    expect(
      await read(a, 'execution-record.facts', {
        tenant: textOf(TENANT_A),
        session: 'session-x',
        after: '0',
      }),
    ).toEqual({ kind: 'denied' })
    expect(
      await read(a, 'execution-record.open-executions', {
        tenant: textOf(TENANT_A),
        session: 'session-x',
      }),
    ).toEqual({ kind: 'denied' })
    expect(await a.create(TENANT_A, 'session-2')).toHaveProperty('ok')
    expect(
      await read(a, 'execution-record.events', {
        tenant: textOf(TENANT_A),
        session: 'session-2',
        execution: 'exe_1',
        after: '0',
      }),
    ).toEqual({ kind: 'denied' })
  })

  it('malformed inputs are refused, not read as the start', () => {
    const { port } = migratedPort()
    seedSession(port, TENANT_A)
    for (const input of [
      factsInput(TENANT_A, '-1'),
      factsInput(TENANT_A, '1.5'),
      { ...factsInput(TENANT_A, '0'), execution: '' },
    ])
      expect(() => handlerRead(port, readExecutionBatches, input)).toThrow('invalid input')
  })
})

type Port = ReturnType<typeof migratedPort>['port']
type Handler = typeof readExecutionBatches

function seedSession(port: Port, tenant: TenantId, name = SESSION): void {
  port.execute(
    `INSERT INTO sl_journal (tenant, session, tail, commit_seq, epoch) VALUES (?, ?, 0, 0, '0')`,
    [textOf(tenant), name],
  )
}

function publishOn(port: Port, write: ExecutionRecordWrite): void {
  const reply = executionRecord.execute(
    structuredClone(executionRecordFacts(write).facts) as never,
    port as never,
  )
  expect(reply.kind).toBe('participated')
}

const factsInput = (tenant: TenantId, after: string) => ({
  tenant: textOf(tenant),
  session: SESSION,
  after,
})

function handlerRead(
  port: Port,
  module: Handler,
  input: JsonValue,
  rows: number[] = [],
): JsonValue {
  const outcome = module.read(input, {
    execute: (sql: string, params: readonly SqlValue[]) => {
      const result = port.execute(sql, params)
      rows.push(result.rows.length)
      return result
    },
  } as never)
  if (outcome.kind !== 'read') throw new Error('the handler did not read')
  return outcome.output
}

describe('another tenant in the same tables', () => {
  function shared() {
    const { port } = migratedPort()
    const one = block('{"content":"shared"}')
    for (const tenant of [TENANT_A, TENANT_B]) {
      seedSession(port, tenant)
      publishOn(
        port,
        nth(1, {
          tenant,
          blobs: [{ ...one, media: `text/${textOf(tenant).slice(0, 7)}` }],
          facts: [
            { kind: 'batch', body: { owner: textOf(tenant) } },
            { ...factsOf(1, 'exe_1')[1]!, body: { event: textOf(tenant) } },
          ],
        }),
      )
    }
    return { port, one }
  }

  it('each tenant reads its own rows of the same names', () => {
    const { port, one } = shared()
    for (const tenant of [TENANT_A, TENANT_B]) {
      const facts = decodeExecutionRecordFacts(
        handlerRead(port, readExecutionBatches, factsInput(tenant, '0')),
      )
      expect(facts?.kind === 'facts' ? facts.batches[0]?.facts[0]?.body : null).toEqual({
        owner: textOf(tenant),
      })
      const found = decodeExecutionRecordBlob(
        handlerRead(port, readBlob, {
          tenant: textOf(tenant),
          execution: 'exe_1',
          digest: one.digest,
        }),
      )
      expect(found).toMatchObject({ media: `text/${textOf(tenant).slice(0, 7)}` })
      const operation = decodeExecutionRecordOperation(
        handlerRead(port, readExecutionOperation, { tenant: textOf(tenant), operation: 'aop_1' }),
      )
      expect(
        operation !== null && operation !== 'malformed' ? operation.facts[0]?.body : null,
      ).toEqual({
        owner: textOf(tenant),
      })
      const events = decodeExecutionRecordEvents(
        handlerRead(port, readExecutionEvents, {
          tenant: textOf(tenant),
          session: SESSION,
          execution: 'exe_1',
          after: '0',
        }),
      )
      expect(events?.kind === 'events' ? events.events.map(event => event.body) : null).toEqual([
        { event: textOf(tenant) },
      ])
      expect(
        port.execute('SELECT COUNT(*) FROM er_block WHERE tenant = ?', [textOf(tenant)]).rows,
      ).toEqual([[1n]])
    }
  })

  it('a tenant without the names gets the answers of names that do not exist', () => {
    const { port, one } = shared()
    const c = textOf(TENANT_C)
    expect(handlerRead(port, readExecutionBatches, factsInput(TENANT_C, '0'))).toEqual({
      kind: 'denied',
    })
    expect(handlerRead(port, readExecutionOpen, { tenant: c, session: SESSION })).toEqual({
      kind: 'denied',
    })
    expect(
      handlerRead(port, readExecutionEvents, {
        tenant: c,
        session: SESSION,
        execution: 'exe_1',
        after: '0',
      }),
    ).toEqual({ kind: 'denied' })
    expect(
      handlerRead(port, readBlob, { tenant: c, execution: 'exe_1', digest: one.digest }),
    ).toEqual({
      kind: 'denied',
    })
    expect(handlerRead(port, readExecutionOperation, { tenant: c, operation: 'aop_1' })).toBeNull()
  })

  it('a tenant with the session but not the execution or the block gets the answers of names that do not exist', () => {
    const { port, one } = shared()
    seedSession(port, TENANT_C)
    const c = textOf(TENANT_C)
    expect(
      decodeExecutionRecordFacts(
        handlerRead(port, readExecutionBatches, factsInput(TENANT_C, '0')),
      ),
    ).toEqual({
      kind: 'facts',
      published: '0',
      batches: [],
      next: null,
    })
    expect(handlerRead(port, readExecutionOpen, { tenant: c, session: SESSION })).toEqual({
      kind: 'open',
      published: '0',
      executions: [],
      next: null,
    })
    expect(
      handlerRead(port, readExecutionEvents, {
        tenant: c,
        session: SESSION,
        execution: 'exe_1',
        after: '0',
      }),
    ).toEqual({ kind: 'denied' })
    expect(
      handlerRead(port, readBlob, { tenant: c, execution: 'exe_1', digest: one.digest }),
    ).toEqual({
      kind: 'denied',
    })
  })

  it('a write of one tenant never meets the rows of another: its count, operation and block are its own', () => {
    const { port } = shared()
    publishOn(port, nth(2, { tenant: TENANT_B, blobs: [block('{"content":"shared"}')] }))
    const counts = port.execute(
      'SELECT tenant, published FROM er_root ORDER BY tenant LIMIT 10',
    ).rows
    expect(new Map(counts.map(row => [String(row[0]), row[1]]))).toEqual(
      new Map([
        [textOf(TENANT_A), 1n],
        [textOf(TENANT_B), 2n],
      ]),
    )
  })
})

describe('the two phases of the reclaim', () => {
  // A publication that ends the execution and settles it, by the writer generation it names.
  const settling = (n: number, execution: string, generation: string, revision = 1) =>
    nth(n, {
      execution,
      expected: revision === 1 ? null : String(revision - 1),
      revision: String(revision),
      operation: `aop_${execution}`,
      facts: factsOf(revision, execution),
      boundaries: [
        {
          execution,
          revision: String(revision),
          receipt: evidence(`agent/${execution}/${String(revision)}`),
          emittedThrough: String(revision),
          acknowledged: String(revision),
          ended: { sequence: String(revision), source: evidence(`agent/${execution}/ended`) },
        },
      ],
      settledBy: generation,
    })

  async function sweep(a: App, generation: string) {
    const result = await a.provider.storage.commit({
      identity: identity(`sweep-${generation}`),
      combinationVersion: 'c1',
      manifestDigest: 'a'.repeat(64),
      commands: [executionRecordSweepFacts(TENANT_A, generation)],
    })
    if (result.kind !== 'committed') throw new Error(`the sweep did not commit: ${result.kind}`)
    return decodeExecutionSweepReply(result.responses[0]!.reply)
  }

  const rows = (a: App, table: string) =>
    a.provider
      .select('dom_0', `SELECT execution FROM ${table} ORDER BY execution`)
      .rows.map(row => String(row[0]))

  it('a sweep deletes the tombstones and operation records an earlier writer generation settled, and keeps those of its own generation', async () => {
    const a = await session()
    expect((await commit(a, settling(1, 'exe_old', 'gen_old'))).reply.kind).toBe('published')
    expect((await commit(a, settling(2, 'exe_now', 'gen_now'))).reply.kind).toBe('published')
    expect(rows(a, 'er_execution')).toEqual(['exe_now', 'exe_old'])
    expect(rows(a, 'er_fact')).toEqual([])

    expect(await sweep(a, 'gen_now')).toEqual({ kind: 'swept', swept: '1' })
    expect(rows(a, 'er_execution')).toEqual(['exe_now'])
    expect(rows(a, 'er_operation')).toEqual(['exe_now'])
    expect(
      decodeExecutionRecordRetired(
        await read(a, 'execution-record.retired', {
          tenant: textOf(TENANT_A),
          generation: 'gen_now',
        }),
      ),
    ).toEqual({ kind: 'retired', settled: false, waiting: [] })

    expect(await sweep(a, 'gen_next')).toEqual({ kind: 'swept', swept: '1' })
    expect(rows(a, 'er_execution')).toEqual([])
    expect(rows(a, 'er_operation')).toEqual([])
  })

  const blockRead = async (a: App, execution: string | null, digest: string) =>
    decodeExecutionRecordBlob(
      await read(a, 'execution-record.blob', {
        tenant: textOf(TENANT_A),
        ...(execution === null ? {} : { execution }),
        digest,
      }),
    )

  it('the settling publication deletes the blocks its execution wrote, and keeps the shared bodies and the same block of another execution', async () => {
    const a = await session()
    const own = block('{"checkpoint":"own"}')
    const message = { role: 'compaction', blocks: [{ kind: 'text', text: 'one kept summary' }] }
    const custody = {
      ...block(canonicalText({ outcome: { kind: 'completed', message } })),
      shared: true,
    }
    expect(
      (await commit(a, nth(1, { execution: 'exe_old', blobs: [own, custody] }))).reply.kind,
    ).toBe('published')
    expect(
      (
        await commit(
          a,
          nth(2, { execution: 'exe_other', expected: null, revision: '1', blobs: [own] }),
        )
      ).reply.kind,
    ).toBe('published')
    expect(rows(a, 'er_block')).toEqual(['exe_old', 'exe_other'])
    const shared = count(a, 'sl_blob')
    expect(shared).toBe(2)

    expect((await commit(a, settling(3, 'exe_old', 'gen_now', 2))).reply.kind).toBe('published')
    expect(rows(a, 'er_block')).toEqual(['exe_other'])
    expect(count(a, 'sl_blob')).toBe(shared)
    expect(await blockRead(a, 'exe_old', own.digest)).toEqual({ kind: 'denied' })
    expect(await blockRead(a, 'exe_other', own.digest)).toMatchObject({ payload: own.payload })
    expect(await blockRead(a, 'exe_old', custody.digest)).toMatchObject({
      payload: custody.payload,
    })
    expect(await blockRead(a, null, custody.digest)).toMatchObject({ payload: custody.payload })
  })

  it('after the settle and the sweep of the next writer generation no er_ table with an execution column holds a row of the execution, but the admission index', async () => {
    const a = await session()
    const prepared = await a.provider.storage.commit({
      identity: identity('preadmission-gone'),
      combinationVersion: 'c1',
      manifestDigest: 'a'.repeat(64),
      commands: [
        preadmissionFacts({
          phase: 'intent',
          tenant: TENANT_A,
          handoff: 'handoff-gone',
          entry: null,
          session: sessionId(SESSION),
          execution: 'exe_gone',
          intent: {
            request: 'r',
            origin: null,
            principal: null,
            qualification: null,
            adoption: null,
            materials: null,
          },
        }),
      ],
    })
    expect(prepared.kind).toBe('committed')
    const opened = nth(1, {
      execution: 'exe_gone',
      blobs: [block('{"checkpoint":"gone"}')],
      items: [{ family: 'exec', item: '', change: 'opened', open: true, body: { opened: 1 } }],
      contents: [{ family: 'material', item: 'kept-until-release', payload: '{"held":1}' }],
      admissions: [
        {
          input: 'input-gone',
          execution: 'exe_gone',
          operation: 'aop_1',
          accepted: evidence('accepted-gone'),
          grant: evidence('grant-gone'),
          attachment: 'attachment-gone',
        },
      ],
    })
    expect((await commit(a, opened)).reply.kind).toBe('published')
    expect((await commit(a, settling(2, 'exe_gone', 'gen_old', 2))).reply.kind).toBe('published')
    expect(await sweep(a, 'gen_new')).toEqual({ kind: 'swept', swept: '1' })

    const tables = a.provider
      .select(
        'dom_0',
        "SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 3) = 'er_' ORDER BY name",
      )
      .rows.map(row => String(row[0]))
      .filter(name =>
        a.provider
          .select('dom_0', `SELECT name FROM pragma_table_info('${name}')`)
          .rows.some(row => row[0] === 'execution'),
      )
    expect(tables).toEqual(expect.arrayContaining(['er_block', 'er_fact', 'er_item']))
    const held = (table: string) =>
      Number(
        a.provider.select('dom_0', `SELECT COUNT(*) FROM ${table} WHERE execution = 'exe_gone'`)
          .rows[0]?.[0],
      )
    for (const table of tables.filter(name => name !== 'er_admission_idx'))
      expect(held(table), table).toBe(0)
    expect(held('er_admission_idx')).toBe(1)
  })
})
