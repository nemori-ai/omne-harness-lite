import type { JsonValue } from '@omne-harness/sql-contract'
import { evidence, sessionId } from '@omne-harness/session-contract/testing'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { blobDigest } from '../src/codec.ts'
import {
  decodeExecutionRecordReply,
  executionRecordBlobFacts,
  executionRecordDiscardFacts,
  executionRecordFacts,
  executionRecordSweepFacts,
  type ExecutionBlobRecord,
  type ExecutionRecordWrite,
} from '../src/participants.ts'
import { SHARED_MEDIA, splitContent, type StoredContent } from '../src/shared-content.ts'
import executionRecord from '../src/worker/execution-record.ts'
import { readSharedBlob } from '../src/worker/shared-blobs.ts'
import { TENANT_A, textOf } from './fixtures/app.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const TENANT = textOf(TENANT_A)
const BUDGET = 66
const page = (letter: string): string => letter.repeat(64)
const [P1, P2, P3] = [page('a'), page('b'), page('c')] as const
const C1 = P1 + P2
const C2 = P3 + P2

const recordOf = (row: StoredContent): ExecutionBlobRecord =>
  row.media === SHARED_MEDIA
    ? { ...row, shared: true }
    : { digest: row.digest, media: row.media, payload: row.payload, shared: true }
const rowsOf = (content: string): readonly ExecutionBlobRecord[] =>
  splitContent(content, 'text/plain', BUDGET).map(recordOf)
const whole = (payload: string): ExecutionBlobRecord => ({
  digest: blobDigest(payload),
  media: 'text/plain',
  payload,
  shared: true,
})

function publication(n: number, over: Partial<ExecutionRecordWrite>): ExecutionRecordWrite {
  const execution = 'exe_1'
  return {
    tenant: TENANT_A,
    session: sessionId('session-1'),
    execution,
    settledBy: null,
    expected: n === 1 ? null : String(n - 1),
    revision: String(n),
    published: String(n - 1),
    operation: `aop_${String(n)}`,
    digest: `sha256:op-${String(n)}`,
    facts: [{ kind: 'batch', body: { n } }],
    blobs: [],
    items: [],
    boundaries: [
      {
        execution,
        revision: String(n),
        receipt: evidence(`agent/${execution}/${String(n)}`),
        emittedThrough: '0',
        acknowledged: '0',
        ended: null,
      },
    ],
    admissions: [],
    ...over,
  }
}

function store() {
  const { port, db } = migratedPort()
  let published = 0
  const commit = (command: Readonly<{ facts: JsonValue }>) => {
    db.exec('BEGIN')
    let reply: ReturnType<typeof executionRecord.execute>
    try {
      reply = executionRecord.execute(structuredClone(command.facts) as never, port as never)
    } catch (error) {
      reply = { kind: 'failed', diagnostic: String(error) }
    }
    db.exec(reply.kind === 'participated' ? 'COMMIT' : 'ROLLBACK')
    return reply
  }
  const rows = () =>
    port
      .execute('SELECT digest, pending, generation FROM sl_blob ORDER BY digest')
      .rows.map(row => ({
        digest: String(row[0]),
        pending: row[1] === 1n,
        generation: row[2] === null ? null : String(row[2]),
      }))
  return {
    port,
    rows,
    has: (digest: string) => rows().some(row => row.digest === digest),
    pending: () =>
      rows()
        .filter(row => row.pending)
        .map(row => row.digest),
    ahead: (blobs: readonly ExecutionBlobRecord[], generation?: string) =>
      commit(
        executionRecordBlobFacts({
          tenant: TENANT_A,
          blobs,
          ...(generation === undefined ? {} : { generation }),
        }),
      ),
    publish(over: Partial<ExecutionRecordWrite>) {
      const reply = commit(executionRecordFacts(publication(published + 1, over)))
      if (reply.kind === 'participated') published += 1
      return decodeExecutionRecordReply(reply as never)
    },
    discard: (digests: readonly string[]) => commit(executionRecordDiscardFacts(TENANT_A, digests)),
    sweep: (generation: string) => commit(executionRecordSweepFacts(TENANT_A, generation)),
    read: (digest: string) => readSharedBlob(port as never, TENANT, digest),
  }
}

describe('shared content written ahead of its record', () => {
  it('awaits a record under the generation of its writer, and no longer once a record names it, with every content it names', () => {
    const s = store()
    const rows = rowsOf(C1)
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(s.ahead([row], 'g1').kind).toBe('participated')
    expect(s.rows()).toEqual(
      rows
        .map(row => ({ digest: row.digest, pending: true, generation: 'g1' }))
        .sort((left, right) => left.digest.localeCompare(right.digest)),
    )
    expect(s.publish({ claims: [blobDigest(C1)] })).toMatchObject({ kind: 'published' })
    expect(s.pending()).toEqual([])
    expect(s.read(blobDigest(C1))?.payload).toBe(C1)
  })

  it('awaits nothing when the commit that writes it is its own record', () => {
    const s = store()
    expect(s.ahead([whole('alone')]).kind).toBe('participated')
    expect(s.rows()).toEqual([{ digest: blobDigest('alone'), pending: false, generation: null }])
  })

  it('refuses an envelope while a content it names is not there, names what is missing, and writes nothing', () => {
    const s = store()
    const [first, second, envelope] = rowsOf(C1) as [
      ExecutionBlobRecord,
      ExecutionBlobRecord,
      ExecutionBlobRecord,
    ]
    s.ahead([first], 'g1')
    expect(decodeExecutionRecordReply(s.ahead([envelope], 'g1') as never)).toEqual({
      kind: 'content-missing',
      missing: [second.digest],
    })
    expect(s.rows().map(row => row.digest)).toEqual([first.digest])
    s.ahead([second], 'g1')
    expect(s.ahead([envelope], 'g1').kind).toBe('participated')
  })

  it('refuses an envelope whose contents do not join to its digest', () => {
    const s = store()
    const [first, second, envelope] = rowsOf(C1) as [
      ExecutionBlobRecord,
      ExecutionBlobRecord,
      ExecutionBlobRecord,
    ]
    s.ahead([first, second], 'g1')
    const reply = s.ahead([{ ...envelope, digest: blobDigest(C2) }], 'g1')
    expect(reply.kind).toBe('failed')
    expect(s.has(blobDigest(C2))).toBe(false)
  })

  it('publishes nothing while a content the record names is not whole, and says which is missing', () => {
    const s = store()
    const rows = rowsOf(C1)
    for (const row of rows) s.ahead([row], 'g1')
    s.sweep('g2')
    expect(s.rows()).toEqual([])
    expect(s.publish({ claims: [blobDigest(C1)] })).toEqual({
      kind: 'content-missing',
      missing: [blobDigest(C1)],
    })
    for (const row of rows) s.ahead([row], 'g2')
    s.discard([rows[0]!.digest])
    expect(s.publish({ claims: [blobDigest(C1)] })).toEqual({
      kind: 'content-missing',
      missing: [rows[0]!.digest],
    })
    expect(s.pending()).toHaveLength(2)
    expect(s.publish({ claims: [] })).toMatchObject({ kind: 'published', published: '1' })
  })

  it('ends the wait of a content that a record writes itself', () => {
    const s = store()
    s.ahead([whole('early')], 'g1')
    expect(s.pending()).toEqual([blobDigest('early')])
    expect(s.publish({ blobs: [whole('early')] })).toMatchObject({ kind: 'published' })
    expect(s.pending()).toEqual([])
  })

  it('discards only what still awaits a record, and sweeps only what another generation left awaiting one', () => {
    const s = store()
    for (const row of rowsOf(C1)) s.ahead([row], 'g1')
    s.publish({ claims: [blobDigest(C1)] })
    for (const row of rowsOf(C2)) s.ahead([row], 'g1')
    const p3 = blobDigest(P3)
    expect(s.pending().sort()).toEqual([p3, blobDigest(C2)].sort())
    s.sweep('g1')
    expect(s.pending()).toHaveLength(2)
    s.discard([p3, blobDigest(P2)])
    expect(s.has(p3)).toBe(false)
    expect(s.has(blobDigest(P2))).toBe(true)
    s.sweep('g2')
    expect(s.pending()).toEqual([])
    expect(s.read(blobDigest(C1))?.payload).toBe(C1)
  })
})

describe('the copy an execution keeps of a content it also writes ahead as shared', () => {
  const own = (payload: string): ExecutionBlobRecord => ({ ...whole(payload), shared: false })
  const kept = (s: ReturnType<typeof store>) =>
    s.port.execute('SELECT digest FROM er_block ORDER BY digest').rows.map(row => String(row[0]))

  it('keeps its own copy while the shared one only awaits a record', () => {
    const s = store()
    s.ahead([whole('body')], 'g1')
    expect(s.publish({ blobs: [own('body')] })).toMatchObject({ kind: 'published' })
    expect(kept(s)).toEqual([blobDigest('body')])
  })

  it('keeps its own copy when the same content is written ahead, and still has it once that is discarded', () => {
    const s = store()
    s.publish({ blobs: [own('body')] })
    s.ahead([whole('body')], 'g1')
    expect(kept(s)).toEqual([blobDigest('body')])
    s.discard([blobDigest('body')])
    expect(s.has(blobDigest('body'))).toBe(false)
    expect(kept(s)).toEqual([blobDigest('body')])
  })

  it('drops its own copy once a record claims the shared one: the content is kept once', () => {
    const s = store()
    s.publish({ blobs: [own('body')] })
    s.ahead([whole('body')], 'g1')
    expect(s.publish({ claims: [blobDigest('body')] })).toMatchObject({ kind: 'published' })
    expect(kept(s)).toEqual([])
    expect(s.pending()).toEqual([])
    expect(s.read(blobDigest('body'))?.payload).toBe('body')
  })
})

type Attempt = Readonly<{ content: string; sent: number }>
type Step =
  | Readonly<{ kind: 'begin'; writer: number; content: 0 | 1 }>
  | Readonly<{ kind: 'send'; writer: number }>
  | Readonly<{ kind: 'publish'; writer: number }>
  | Readonly<{ kind: 'refuse'; writer: number }>
  | Readonly<{ kind: 'sweep' }>
  | Readonly<{ kind: 'crash' }>

const writer = fc.integer({ min: 0, max: 2 })
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('begin' as const),
      writer,
      content: fc.constantFrom(0, 1),
    }),
  },
  { weight: 7, arbitrary: fc.record({ kind: fc.constant('send' as const), writer }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('publish' as const), writer }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('refuse' as const), writer }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'sweep' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'crash' as const }) },
)

function interleavings(numRuns: number): void {
  fc.assert(
    fc.property(fc.array(step, { minLength: 12, maxLength: 60 }), steps => {
      const s = store()
      const contents = [C1, C2] as const
      const attempts = new Map<number, Attempt>()
      const named = new Set<string>()
      let generation = 1
      let swept = false
      const tag = () => `g${String(generation)}`
      for (const next of steps) {
        const attempt = 'writer' in next ? attempts.get(next.writer) : undefined
        if (next.kind === 'begin' && attempt === undefined)
          attempts.set(next.writer, { content: contents[next.content], sent: 0 })
        else if (next.kind === 'send' && attempt !== undefined) {
          const rows = rowsOf(attempt.content)
          const row = rows[Math.min(attempt.sent, rows.length - 1)]!
          const reply = decodeExecutionRecordReply(s.ahead([row], tag()) as never)
          attempts.set(next.writer, {
            ...attempt,
            sent: reply.kind === 'content-missing' ? 0 : attempt.sent + 1,
          })
        } else if (next.kind === 'publish' && attempt !== undefined) {
          const reply = s.publish({ claims: [blobDigest(attempt.content)] })
          if (reply.kind === 'published') {
            named.add(attempt.content)
            attempts.delete(next.writer)
          } else {
            expect(reply.kind).toBe('content-missing')
            attempts.set(next.writer, { ...attempt, sent: 0 })
          }
        } else if (next.kind === 'refuse' && attempt !== undefined) {
          s.discard(rowsOf(attempt.content).map(row => row.digest))
          attempts.delete(next.writer)
        } else if (next.kind === 'sweep') {
          s.sweep(tag())
          swept = true
        } else if (next.kind === 'crash') {
          attempts.clear()
          generation += 1
          swept = false
        }
        for (const content of named) expect(s.read(blobDigest(content))?.payload).toBe(content)
        if (swept && attempts.size === 0) {
          const reachable = new Set(
            [...named].flatMap(content => rowsOf(content)).map(row => row.digest),
          )
          expect(s.rows().filter(row => row.pending || !reachable.has(row.digest))).toEqual([])
        }
        expect(new Set(s.rows().map(row => row.digest)).size).toBe(s.rows().length)
      }
    }),
    { numRuns },
  )
}

describe('any interleaving of writers, sweeps and crashes (the SharedContent model)', () => {
  const holds =
    'keeps every named content whole, deletes nothing a record names, and leaves no orphan at rest'
  it(holds, () => interleavings(120))
  // Heavy CPU: every run migrates a fresh database and replays up to 60 commits.
  it(`${holds}, over many more interleavings`, { tags: ['slow'] }, () => interleavings(2000))
})
