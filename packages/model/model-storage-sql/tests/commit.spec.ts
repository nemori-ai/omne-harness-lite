import {
  isJudgedModelRequest,
  judgeFixedModelRequest,
  requestHead,
} from '@omne-harness/model-contract/provider'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeDispatchId,
  decodeModelCallId,
  decodeModelOperationId,
  decodeOutputCursor,
  decodeRevision,
  type FixedModelRequest,
  type LlmModelRequest,
  type ModelCallId,
  type ModelFailure,
  type ModelOperationId,
  type VisibleBlock,
} from '@omne-harness/model-contract'
import { decodeReadId } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import {
  inputDigestV2,
  type CommitRejectReason,
  type CommitRequestV2,
  type CommitResultV2,
  type JsonValue,
  type ReceiptV2,
  type SqlIdentity,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import {
  packText,
  unpackText,
  type QueryRows,
  type SqlValue,
} from '@omne-harness/sql-contract/worker'
import {
  CALL_HANDLER,
  PART_MERGE_THRESHOLD,
  REQUEST_CHUNK,
  REQUEST_MANIFEST,
  TABLES,
  callCustodyMigration,
  callHandler,
  createSqlModelStorage,
  dispatchFactEffortMigration,
  dispatchFactsMigration,
  modelMigration,
  quotaMigration,
  stagedPartMigration,
  requestChunkMigration,
  pendingHandler,
  requestHandler,
  type BindingBase,
  type CallDocument,
  type DispatchDocument,
  type SqlModelStorage,
  type SqlModelStorageOptions,
} from '@omne-harness/model-storage-sql'
import participant from '../src/commit.ts'
import { CALL_WRITTEN } from '../src/documents.ts'
import { CALL_PAGE_BYTES, CALL_PAGE_ROWS, CALL_READ_ATTEMPTS } from '../src/reads.ts'
import { columnNames } from '../src/rows.ts'
import { providerName } from './provider-name.ts'

function isObject(value: JsonValue | undefined): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const decoded = <T>(result: Outcome<T, unknown>): T => {
  if ('failure' in result) throw new Error('fixture identity does not decode')
  return result.ok
}

const OPEN_PART = packText('{"index":"0","mode":"append","content":"text"}')

function rowsOf(db: DatabaseSync, sql: string, params: readonly SqlValue[]): QueryRows {
  const statement = db.prepare(sql)
  statement.setReadBigInts(true)
  const bound = params.map(value => (typeof value === 'boolean' ? Number(value) : value))
  if (/^\s*(SELECT|WITH)/i.test(sql)) {
    const rows = statement.all(...bound)
    const columns = rows[0] === undefined ? [] : Object.keys(rows[0])
    return {
      columns,
      rows: rows.map(row => columns.map(name => (row[name] ?? null) as never)),
      changes: 0n,
      lastInsertRowid: null,
    }
  }
  const result = statement.run(...bound)
  return { columns: [], rows: [], changes: BigInt(result.changes), lastInsertRowid: null }
}

type Domain = { readonly db: DatabaseSync; readonly receipts: Map<string, ReceiptV2> }
type Held = { readonly request: CommitRequestV2; readonly domain: Domain; readonly key: string }
const HANDLERS = new Map(
  [callHandler, pendingHandler, requestHandler].map(item => [item.handler, item]),
)

function sqliteStorage() {
  const domains = new Map<string, Domain>()
  const hooks: {
    beforeCommit: (() => Promise<void>) | null
    loseNextReply: boolean
    holdNextCommit: boolean
  } = { beforeCommit: null, loseNextReply: false, holdNextCommit: false }
  const held = new Map<string, Held>()
  let commits = 0
  const domainOf = (name: string): Domain => {
    const found = domains.get(name)
    if (found !== undefined) return found
    const db = new DatabaseSync(':memory:')
    modelMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    dispatchFactsMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    dispatchFactEffortMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    requestChunkMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    quotaMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    callCustodyMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    stagedPartMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    const domain = { db, receipts: new Map<string, ReceiptV2>() }
    domains.set(name, domain)
    return domain
  }
  const execute = (domain: Domain, request: CommitRequestV2): ReceiptV2 => {
    const command = request.commands[0]
    if (command === undefined) throw new Error('no command')
    const head = {
      identity: request.identity,
      inputDigest: inputDigestV2(request),
      combinationVersion: request.combinationVersion,
      manifestDigest: request.manifestDigest,
    }
    domain.db.exec('BEGIN IMMEDIATE')
    const port = {
      execute: (sql: string, params: readonly SqlValue[]) => rowsOf(domain.db, sql, params),
      requireFact: () => null,
      provideFact: () => undefined,
    }
    let reply
    try {
      reply = participant.execute(structuredClone(command.facts), port)
    } catch (error) {
      reply = { kind: 'failed' as const, diagnostic: String(error) }
    }
    const entry = { participant: command.participant, protocol: participant.protocol }
    if (reply.kind === 'participated') {
      domain.db.exec('COMMIT')
      return { kind: 'committed', ...head, responses: [{ ...entry, reply }] }
    }
    domain.db.exec('ROLLBACK')
    const stopping =
      reply.kind === 'failed'
        ? {
            kind: 'failed' as const,
            category: 'participant_reported' as const,
            diagnostic: reply.diagnostic,
          }
        : reply
    return { kind: 'rolled_back', ...head, responses: [{ ...entry, reply: stopping }] }
  }
  const keyOf = (identity: SqlIdentity) => `${identity.operation}|${identity.operationKey}`
  const storage: SqlStorage = {
    database: {},
    registerCombination: input => Promise.resolve({ kind: 'registered', registration: input }),
    async commit(request): Promise<CommitResultV2> {
      const hook = hooks.beforeCommit
      hooks.beforeCommit = null
      if (hook !== null) await hook()
      commits += 1
      const domain = domainOf(request.identity.transactionDomain)
      const key = keyOf(request.identity)
      if (hooks.holdNextCommit) {
        hooks.holdNextCommit = false
        held.set(key, { request, domain, key })
        return { kind: 'unknown', identity: request.identity, diagnostic: null }
      }
      const keeps = request.identity.recall !== 'never'
      const existing = keeps ? domain.receipts.get(key) : undefined
      if (existing !== undefined)
        return existing.inputDigest === inputDigestV2(request)
          ? { ...existing, recalled: true }
          : { kind: 'identity_conflict', identity: request.identity, existing }
      const receipt = execute(domain, request)
      if (keeps) domain.receipts.set(key, receipt)
      if (hooks.loseNextReply) {
        hooks.loseNextReply = false
        return { kind: 'unknown', identity: request.identity, diagnostic: null }
      }
      return { ...receipt, recalled: false }
    },
    query(identity) {
      if (held.has(keyOf(identity)))
        return Promise.resolve({ kind: 'unknown', identity, diagnostic: null })
      const proofs = {
        writerGenerationExcluded: true,
        oldTransactionTerminated: true,
        databaseRecoveryFinished: true,
        authoritativeReadSucceeded: true,
        operationNotQueued: true,
      } as const
      if (identity.recall === 'never') return Promise.resolve({ kind: 'settled', identity, proofs })
      const found = domainOf(identity.transactionDomain).receipts.get(keyOf(identity))
      return Promise.resolve(found ?? { kind: 'not_committed', identity, proofs })
    },
    read(request) {
      const handler = HANDLERS.get(request.handler)
      const db = domainOf(request.domain.transactionDomain).db
      const outcome = handler?.read(request.input, {
        execute: (sql, params) => rowsOf(db, sql, params),
      })
      return Promise.resolve(
        outcome?.kind === 'read'
          ? { kind: 'read', requestKey: request.requestKey, output: outcome.output }
          : {
              kind: 'unavailable',
              requestKey: request.requestKey,
              reason: 'read_failed',
              diagnostic: outcome?.kind === 'failed' ? outcome.diagnostic : 'no handler',
            },
      )
    },
  }
  return {
    storage,
    hooks,
    commits: () => commits,
    release() {
      for (const item of held.values()) {
        const receipt = execute(item.domain, item.request)
        if (item.request.identity.recall !== 'never') item.domain.receipts.set(item.key, receipt)
      }
      held.clear()
    },
    rows: (domain: string, sql: string, params: readonly SqlValue[] = []) =>
      rowsOf(domainOf(domain).db, sql, params).rows,
    seed: (domain: string, sql: string, params: readonly SqlValue[]) =>
      rowsOf(domainOf(domain).db, sql, params),
  }
}

function tenantOf(letter: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: `org_${letter.repeat(26)}`,
      account: `acc_${letter.repeat(26)}`,
    }),
  )
  if (!parsed.ok) throw new Error('fixture tenant does not parse')
  return parsed.value
}
const textOf = (tenant: TenantId): string => {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new Error('fixture tenant does not encode')
  return text.value
}

const A = textOf(tenantOf('a'))
const B = textOf(tenantOf('b'))
const domainName = (tenant: string): string => (tenant === A ? 'domain-a' : 'domain-b')
const callId = (name: string): ModelCallId => decoded(decodeModelCallId(`mcall_${name}`))
const opId = (name: string): ModelOperationId => decoded(decodeModelOperationId(`mop_${name}`))
const ADOPTION = { owner: 'test', name: 'a', revision: '1', digest: '0'.repeat(64) }
const SUPPLIER = {
  adoption: ADOPTION,
  provider: providerName('provider'),
  model: 'model',
  credential: { layer: 'official' as const },
}
const REQUEST: LlmModelRequest = {
  kind: 'llm',
  profile: ADOPTION,
  suppliers: [SUPPLIER],
  fallback: false,
  retryPolicy: ADOPTION,
  parameters: [],
  system: [],
  messages: [],
  tools: [],
  toolChoice: 'none',
  declarations: [
    { produces: 'provider/model', accepts: ['provider/model'], foreignThinking: 'omit' },
  ],
  representation: ADOPTION,
  parameterAdoptions: [],
  source: ADOPTION,
}
const DIGEST = 'a'.repeat(64)

function admitted(call: ModelCallId, operation: ModelOperationId): CallDocument {
  return {
    state: {
      call,
      revision: decoded(decodeRevision('1')),
      consumer: { owner: 'owner', work: 'work', position: 'position', purpose: 'purpose' },
      control: { kind: 'none' },
      custody: { kind: 'producer' },
      phase: 'accepted',
    },
    request: requestHead(REQUEST),
    requestDigest: 'request-digest',
    initiator: { owner: 'authority', subject: 'subject', revision: '1' },
    admission: operation,
    owner: { consumerOwner: 'owner', work: { kind: 'exempt' }, evidence: ADOPTION },
    execution: null,
    dispatches: [],
    retry: null,
    retryPosition: null,
    retrySource: null,
    cursor: decoded(decodeOutputCursor('0')),
    snapshots: new Map(),
    reads: new Map(),
    cleanupFailure: null,
    resultPaging: { resultPageParts: 10, resultPageTargetBytes: 1000 },
  }
}

function dispatchOf(
  seq: number,
  operation: ModelOperationId,
  blocks: readonly VisibleBlock[] = [],
): DispatchDocument {
  return {
    record: {
      dispatch: decoded(decodeDispatchId(`mdisp_${seq}`)),
      supplier: SUPPLIER,
      intent: operation,
      send: 'prepared',
      firstContent: 'none-proven',
      terminal: null,
      account: null,
      materialization: null,
    },
    logicalTerminal: null,
    windows: new Map([['w1', 'open']]),
    events: new Map(),
    assembly: null,
    blocks,
    nextSeq: new Map([['0', '1']]),
    trims: new Map(),
    hadContent: new Set(['0']),
    diagnostics: [],
  }
}

function bindingOf(call: ModelCallId, method: BindingBase['method']): BindingBase {
  return {
    call,
    method,
    fingerprint: `fp-${method}`,
    revision: decoded(decodeRevision('1')),
    receipt: { kind: 'revision', revision: decoded(decodeRevision('1')) },
  }
}

function lookup(registered: readonly string[]): TenantDomainLookup {
  return {
    lookup: ({ tenant }) =>
      Promise.resolve(
        registered.includes(tenant)
          ? {
              kind: 'ready',
              domain: { scope: { kind: 'tenant', tenant }, transactionDomain: domainName(tenant) },
            }
          : { kind: 'unregistered' },
      ),
  }
}

function options(
  storage: SqlStorage,
  overrides: Partial<SqlModelStorageOptions> = {},
): SqlModelStorageOptions {
  return {
    storage,
    domains: lookup([A, B]),
    combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
    limits: {
      tenantResults: 1,
      requestChunkBytes: 65536,
    },
    ...overrides,
  }
}

type Change = (current: CallDocument | undefined) => CallDocument | undefined

function write(
  store: SqlModelStorage,
  call: ModelCallId,
  operation: ModelOperationId,
  change: Change,
  tenant: string = A,
  body: FixedModelRequest = REQUEST,
): Promise<Outcome<string, ModelFailure>> {
  return store.run(
    () => {
      const documents = store.documents(tenant)
      const binding = documents.operations.get(operation)
      if (binding?.status === 'committed') return { ok: 'recovered' }
      if (binding?.status === 'unknown') return { failure: { kind: 'commit-unknown', operation } }
      const original = documents.calls.get(call)
      const next = change(original === undefined ? undefined : structuredClone(original))
      store.commit(tenant, {
        operation,
        expected: original,
        call: next,
        binding: bindingOf(call, original === undefined ? 'admit' : 'control'),
        ...(original === undefined && next !== undefined && { body }),
      })
      return { ok: 'written' }
    },
    { tenant, call, operation },
  )
}

const edit =
  (change: (doc: CallDocument) => void): Change =>
  current => {
    if (current === undefined) throw new Error('no document')
    change(current)
    return current
  }

const atRest = edit(doc => {
  doc.state = {
    ...doc.state,
    custody: {
      kind: 'acknowledged',
      operation: opId('ack'),
      receipt: { owner: 'o', record: 'r', revision: '1', digest: 'd' },
      cleanup: 'released',
      diagnostic: null,
    },
    phase: 'settled',
    settlement: {
      version: 'mrver_1' as never,
      termination: { kind: 'completed', reason: 'stop' },
      cursor: doc.cursor,
      source: { owner: 'o', record: 'r', revision: '1', digest: 'd' },
    },
  }
})

async function stored(store: SqlModelStorage, call: ModelCallId, tenant: string = A) {
  const read = await store.readCall({ tenant, call, operation: null })
  if ('failure' in read) throw new Error(`read failed: ${JSON.stringify(read.failure)}`)
  return read.ok
}

describe('construction', () => {
  it('refuses a tenant share that is not a positive count', () => {
    for (const tenantResults of [0, -1, 1.5, Number.NaN])
      expect(() =>
        createSqlModelStorage(
          options(sqliteStorage().storage, { limits: { tenantResults, requestChunkBytes: 65536 } }),
        ),
      ).toThrow(RangeError)
  })

  it('refuses an empty combination version and a digest that is not SHA-256 hex', () => {
    const { storage } = sqliteStorage()
    const empty = { combinationVersion: '', manifestDigest: DIGEST }
    const upper = { combinationVersion: 'v1', manifestDigest: 'A'.repeat(64) }
    expect(() => createSqlModelStorage(options(storage, { combination: empty }))).toThrow(TypeError)
    expect(() => createSqlModelStorage(options(storage, { combination: upper }))).toThrow(TypeError)
  })
})

describe('commit and read back', () => {
  it('reads back every field of the written document at version 1', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('one')
    const document = admitted(call, opId('admit'))
    document.dispatches = [
      dispatchOf(0, opId('admit'), [
        { kind: 'sealed', index: '0', block: { type: 'text', text: 'done' } as never },
        { kind: 'growing', index: '1', mode: 'append', content: 'text', value: 'hel' },
      ]),
    ]
    document.reads.set(decoded(decodeReadId('mread_1')), {
      id: decoded(decodeReadId('mread_1')),
      lastProgress: '2026-11-02T00:00:00Z',
      furthest: 0,
      state: { kind: 'reading', offset: 0 },
    })
    document.cleanupFailure = 'x'
    expect(await write(store, call, opId('admit'), () => document)).toEqual({ ok: 'written' })
    const read = await stored(store, call)
    expect(read.record?.version).toBe(1)
    expect(read.record?.document).toEqual(document)
    expect(read.held).toBe(1)
    const markers = new Set<number>()
    const written = [
      ...Object.values(TABLES).filter(table => table !== TABLES.request),
      REQUEST_MANIFEST,
      REQUEST_CHUNK,
    ]
    for (const table of written)
      for (const item of table.columns.filter(column => column.kind === 'json'))
        for (const [cell] of sqlite.rows('domain-a', `SELECT ${item.name} FROM ${table.name}`)) {
          if (cell === null) continue
          if (!(cell instanceof Uint8Array))
            throw new Error(`${table.name}.${item.name} is not packed`)
          expect(cell[0]).toBe(Buffer.byteLength(unpackText(cell)) < 128 ? 0 : 1)
          markers.add(cell[0] ?? -1)
        }
    expect([...markers].sort()).toEqual([0, 1])
  })

  it('keeps the latest snapshot, with its blocks taken from the dispatch they equal', async () => {
    const store = createSqlModelStorage(options(sqliteStorage().storage))
    const call = callId('snap')
    const blocks: VisibleBlock[] = [
      { kind: 'growing', index: '0', mode: 'append', content: 'text', value: 'abc' },
    ]
    const document = admitted(call, opId('admit'))
    document.dispatches = [dispatchOf(0, opId('admit'), blocks)]
    const older = decoded(decodeOutputCursor('1'))
    const latest = decoded(decodeOutputCursor('2'))
    document.cursor = latest
    document.snapshots.set(older, { call, cursor: older, blocks: [], state: document.state })
    document.snapshots.set(latest, { call, cursor: latest, blocks, state: document.state })
    await write(store, call, opId('admit'), () => document)
    const read = await stored(store, call)
    expect([...(read.record?.document.snapshots.values() ?? [])]).toEqual([
      { call, cursor: latest, blocks, state: document.state },
    ])
  })

  it('advances the version by one and binds the operation as committed', async () => {
    const store = createSqlModelStorage(options(sqliteStorage().storage))
    const call = callId('two')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await write(
      store,
      call,
      opId('fail'),
      edit(doc => (doc.cleanupFailure = 'x')),
    )
    const result = await store.run(
      () => {
        const documents = store.documents(A)
        return {
          ok: [
            documents.operations.get(opId('fail'))?.status,
            documents.calls.get(call)?.cleanupFailure,
          ],
        }
      },
      { tenant: A, call, operation: opId('fail') },
    )
    expect(result).toEqual({ ok: ['committed', 'x'] })
    expect((await stored(store, call)).record?.version).toBe(2)
  })

  it('persists published read progress without binding an operation', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('publish')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    const read = decoded(decodeReadId('mread_p'))
    const result = await store.run(
      () => {
        const original = store.documents(A).calls.get(call)
        if (original === undefined) return { failure: { kind: 'not-settled' } }
        const next = structuredClone(original)
        next.reads.set(read, {
          id: read,
          lastProgress: 'now',
          furthest: 2,
          state: { kind: 'reading', offset: 2 },
        })
        store.publish(A, next)
        return { failure: { kind: 'denied', action: 'content' } }
      },
      { tenant: A, call },
    )
    expect(result).toEqual({ failure: { kind: 'denied', action: 'content' } })
    const after = await stored(store, call)
    expect(after.record?.version).toBe(2)
    expect(after.record?.document.reads.get(read)?.furthest).toBe(2)
    expect(sqlite.rows('domain-a', 'SELECT count(*) FROM md_operation')).toEqual([[1n]])
  })
})

describe('CAS conflict', () => {
  it('runs the work again on a new read when another write committed in between', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('race')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    sqlite.hooks.beforeCommit = async () => {
      const other = await write(
        store,
        call,
        opId('first'),
        edit(doc => (doc.cleanupFailure = 'first')),
      )
      expect(other).toEqual({ ok: 'written' })
    }
    const seen: (string | null)[] = []
    const result = await write(
      store,
      call,
      opId('second'),
      edit(doc => {
        seen.push(doc.cleanupFailure)
        doc.requestDigest = `${doc.cleanupFailure ?? 'none'}+second`
      }),
    )
    expect(result).toEqual({ ok: 'written' })
    expect(seen).toEqual([null, 'first'])
    const read = await stored(store, call)
    expect(read.record?.version).toBe(3)
    expect(read.record?.document.cleanupFailure).toBe('first')
    expect(read.record?.document.requestDigest).toBe('first+second')
  })

  it('stops a participant write whose expected version is not the stored version', async () => {
    const sqlite = sqliteStorage()
    const recorded: { facts: Readonly<Record<string, JsonValue>> | null } = { facts: null }
    const recorder: SqlStorage = {
      ...sqlite.storage,
      commit(request) {
        recorded.facts = request.commands[0]?.facts ?? null
        return sqlite.storage.commit(request)
      },
    }
    const store = createSqlModelStorage(options(recorder))
    const call = callId('cas')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await write(
      store,
      call,
      opId('next'),
      edit(() => undefined),
    )
    const facts = recorded.facts
    const row = facts?.['row']
    const bound = facts?.['binding']
    if (!isObject(row) || !isObject(bound)) throw new Error('no facts')
    const ahead = {
      ...facts,
      expected: 4,
      row: { ...row, row_version: 5 },
      binding: { ...bound, operation: 'mop_ahead' },
    }
    const result = await sqlite.storage.commit({
      identity: {
        scope: { kind: 'tenant', tenant: A },
        transactionDomain: 'domain-a',
        operation: 'mop_ahead',
        protocolVersion: '2',
        operationKey: 'mop_ahead#1',
      },
      combinationVersion: 'v1',
      manifestDigest: DIGEST,
      commands: [{ participant: 'model', facts: ahead }],
    })
    expect(result.kind === 'rolled_back' && result.responses.at(-1)?.reply).toEqual({
      kind: 'conflict',
      basis: { reason: 'version' },
    })
    expect(sqlite.rows('domain-a', 'SELECT row_version FROM md_call')).toEqual([[2n]])
  })
})

describe('operation identity', () => {
  it('shows a bound operation as committed so the work recognizes it, with no new commit', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('again')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    const before = sqlite.commits()
    expect(await write(store, call, opId('admit'), () => admitted(call, opId('admit')))).toEqual({
      ok: 'recovered',
    })
    expect(sqlite.commits()).toBe(before)
  })

  it('reads again when the participant recognises an earlier commit of the generation, and writes nothing twice', async () => {
    const sqlite = sqliteStorage()
    let first = true
    const racing: SqlStorage = {
      ...sqlite.storage,
      commit: async (request, options) => {
        if (first && request.identity.operationKey.startsWith('mop_admit#')) {
          first = false
          await sqlite.storage.commit(request, options)
          const answer = await sqlite.storage.commit(request, options)
          expect(answer).toMatchObject({ kind: 'rolled_back', recalled: false })
          return answer
        }
        return sqlite.storage.commit(request, options)
      },
    }
    const store = createSqlModelStorage(options(racing))
    const call = callId('recalled')
    expect(await write(store, call, opId('admit'), () => admitted(call, opId('admit')))).toEqual({
      ok: 'recovered',
    })
    expect(sqlite.rows('domain-a', 'SELECT count(*) FROM md_call')).toEqual([[1n]])
  })

  it('commits again under a generation that an earlier run rolled back, since the rollback left no receipt', async () => {
    const sqlite = sqliteStorage()
    const keys: string[] = []
    const answers: string[] = []
    let race: (() => Promise<unknown>) | null = null
    const watching: SqlStorage = {
      ...sqlite.storage,
      commit: async (request, options) => {
        const racing = race
        race = null
        if (racing !== null && request.identity.operationKey === 'mop_edit#1') await racing()
        const answer = await sqlite.storage.commit(request, options)
        if (request.identity.operationKey.startsWith('mop_edit#')) {
          keys.push(request.identity.operationKey)
          answers.push(answer.kind)
        }
        return answer
      },
    }
    const call = callId('conflict')
    const a = createSqlModelStorage(options(watching, { attemptLimit: 1 }))
    await write(a, call, opId('admit'), () => admitted(call, opId('admit')))
    race = () =>
      write(
        a,
        call,
        opId('race'),
        edit(doc => (doc.cleanupFailure = 'race')),
      )
    expect(
      await write(
        a,
        call,
        opId('edit'),
        edit(doc => (doc.requestDigest = 'a')),
      ),
    ).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'model-records' },
    })
    const b = createSqlModelStorage(options(watching))
    expect(
      await write(
        b,
        call,
        opId('edit'),
        edit(doc => (doc.requestDigest = 'b')),
      ),
    ).toEqual({
      ok: 'written',
    })
    expect(keys).toEqual(['mop_edit#1', 'mop_edit#1'])
    expect(answers).toEqual(['rolled_back', 'committed'])
    expect((await stored(b, call)).record?.document.requestDigest).toBe('b')
  })

  it('reads again on a conflict with an earlier committed generation, and does not try the next one', async () => {
    const sqlite = sqliteStorage()
    const keys: string[] = []
    let race: (() => Promise<unknown>) | null = null
    const watching: SqlStorage = {
      ...sqlite.storage,
      commit: async (request, options) => {
        const racing = race
        race = null
        if (racing !== null) await racing()
        if (request.identity.operationKey.startsWith('mop_edit#'))
          keys.push(request.identity.operationKey)
        return sqlite.storage.commit(request, options)
      },
    }
    const call = callId('taken')
    const store = createSqlModelStorage(options(watching))
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    const other = createSqlModelStorage(options(sqlite.storage))
    let raced = false
    const result = await write(store, call, opId('edit'), doc => {
      if (!raced) {
        raced = true
        race = () =>
          write(
            other,
            call,
            opId('edit'),
            edit(d => (d.requestDigest = 'other')),
          )
      }
      return edit(d => (d.requestDigest = 'mine'))(doc)
    })
    expect(result).toEqual({ ok: 'recovered' })
    expect(keys).toEqual(['mop_edit#1'])
    expect((await stored(store, call)).record?.document.requestDigest).toBe('other')
  })

  it('remembers a generation it saw rolled back, so its next commit and query of the operation use the next one', async () => {
    const sqlite = sqliteStorage()
    const queried: string[] = []
    let race: (() => Promise<unknown>) | null = null
    const watching: SqlStorage = {
      ...sqlite.storage,
      query: identity => {
        queried.push(identity.operationKey)
        return sqlite.storage.query(identity)
      },
      commit: async (request, options) => {
        const racing = race
        race = null
        if (racing !== null && request.identity.operationKey === 'mop_edit#1') await racing()
        return sqlite.storage.commit(request, options)
      },
    }
    const call = callId('spent-then-held')
    const a = createSqlModelStorage(options(watching, { attemptLimit: 1 }))
    await write(a, call, opId('admit'), () => admitted(call, opId('admit')))
    race = () =>
      write(
        a,
        call,
        opId('race'),
        edit(doc => (doc.cleanupFailure = 'race')),
      )
    await write(
      a,
      call,
      opId('edit'),
      edit(doc => (doc.requestDigest = 'a')),
    )
    sqlite.hooks.holdNextCommit = true
    expect(
      await write(
        a,
        call,
        opId('edit'),
        edit(doc => (doc.requestDigest = 'b')),
      ),
    ).toEqual({
      failure: { kind: 'commit-unknown', operation: opId('edit') },
    })
    queried.length = 0
    await write(
      a,
      call,
      opId('edit'),
      edit(doc => (doc.requestDigest = 'b')),
    )
    expect(queried).toEqual(['mop_edit#2'])
  })

  it('keeps no receipt for a read-progress commit: a unaccepted copy is refused by the version guard, and the run publishes again from what it reads', async () => {
    const sqlite = sqliteStorage()
    let unaccepted = false
    const sends: string[] = []
    const resending: SqlStorage = {
      ...sqlite.storage,
      commit: async (request, options) => {
        if (!request.identity.operationKey.includes('#read@'))
          return sqlite.storage.commit(request, options)
        const answer = async () => {
          const result = await sqlite.storage.commit(request, options)
          sends.push(
            `${request.identity.recall ?? 'recallable'} ${result.kind}${'recalled' in result && result.recalled ? ' recalled' : ''}`,
          )
          return result
        }
        if (!unaccepted) {
          unaccepted = true
          await answer()
        }
        return answer()
      },
    }
    const store = createSqlModelStorage(options(resending))
    const call = callId('publish-again')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    const read = decoded(decodeReadId('mread_q'))
    const result = await store.run(
      () => {
        const original = store.documents(A).calls.get(call)
        if (original === undefined) return { failure: { kind: 'not-settled' } }
        const next = structuredClone(original)
        next.reads.set(read, {
          id: read,
          lastProgress: 'now',
          furthest: 2,
          state: { kind: 'reading', offset: 2 },
        })
        store.publish(A, next)
        return { failure: { kind: 'denied', action: 'content' } }
      },
      { tenant: A, call },
    )
    expect(result).toEqual({ failure: { kind: 'denied', action: 'content' } })
    expect(unaccepted).toBe(true)
    expect(sends).toEqual(['never committed', 'never rolled_back', 'never committed'])
    const kept = (await stored(store, call)).record
    expect(kept?.version).toBe(3)
    expect(kept?.document.reads.get(read)).toMatchObject({ furthest: 2 })
  })

  it('answers commit-unknown when the reply is lost, then shows the committed original', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('lost')
    sqlite.hooks.loseNextReply = true
    expect(await write(store, call, opId('admit'), () => admitted(call, opId('admit')))).toEqual({
      failure: { kind: 'commit-unknown', operation: opId('admit') },
    })
    const before = sqlite.commits()
    expect(await write(store, call, opId('admit'), () => admitted(call, opId('admit')))).toEqual({
      ok: 'recovered',
    })
    expect(sqlite.commits()).toBe(before)
    expect(sqlite.rows('domain-a', 'SELECT count(*) FROM md_call')).toEqual([[1n]])
  })

  it('does not send a write of an operation still undecided, even when the work stages it', async () => {
    const sqlite = sqliteStorage()
    const sentKeys: string[] = []
    const counting: SqlStorage = {
      ...sqlite.storage,
      commit: (request, options) => {
        sentKeys.push(request.identity.operationKey)
        return sqlite.storage.commit(request, options)
      },
    }
    const store = createSqlModelStorage(options(counting))
    const call = callId('stubborn')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    sqlite.hooks.holdNextCommit = true
    expect(
      await write(
        store,
        call,
        opId('held'),
        edit(doc => (doc.cleanupFailure = 'h')),
      ),
    ).toEqual({ failure: { kind: 'commit-unknown', operation: opId('held') } })
    const sent = sentKeys.length
    const result = await store.run(
      () => {
        const original = store.documents(A).calls.get(call)
        if (original === undefined) return { failure: { kind: 'not-settled' } }
        store.commit(A, {
          operation: opId('held'),
          expected: original,
          call: edit(doc => (doc.cleanupFailure = 'again'))(structuredClone(original)),
          binding: bindingOf(call, 'control'),
        })
        return { ok: 'staged' }
      },
      { tenant: A, call, operation: opId('held') },
    )
    expect(result).toEqual({ failure: { kind: 'commit-unknown', operation: opId('held') } })
    expect(sentKeys.length).toBe(sent)
  })

  it('keeps an operation with an undecided commit as unknown until the storage decides it', async () => {
    const sqlite = sqliteStorage()
    const sentKeys: string[] = []
    const counting: SqlStorage = {
      ...sqlite.storage,
      commit: (request, options) => {
        sentKeys.push(request.identity.operationKey)
        return sqlite.storage.commit(request, options)
      },
    }
    const store = createSqlModelStorage(options(counting))
    const call = callId('held')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    sqlite.hooks.holdNextCommit = true
    expect(
      await write(
        store,
        call,
        opId('held'),
        edit(doc => (doc.cleanupFailure = 'h')),
      ),
    ).toEqual({
      failure: { kind: 'commit-unknown', operation: opId('held') },
    })
    const statusOf = () =>
      store.run(() => ({ ok: store.documents(A).operations.get(opId('held'))?.status ?? 'none' }), {
        tenant: A,
        call,
        operation: opId('probe'),
      })
    expect(await statusOf()).toEqual({ ok: 'unknown' })
    const sent = sentKeys.length
    expect(
      await write(
        store,
        call,
        opId('held'),
        edit(() => undefined),
      ),
    ).toEqual({
      failure: { kind: 'commit-unknown', operation: opId('held') },
    })
    expect(sentKeys.length).toBe(sent)
    sqlite.release()
    expect(await statusOf()).toEqual({ ok: 'none' })
    expect((await stored(store, call)).record?.document.cleanupFailure).toBe('h')
  })
})

describe('tenant share', () => {
  it('answers a share that is full at the commit as unavailable and writes no row', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    expect(
      await write(store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1'))),
    ).toEqual({
      ok: 'written',
    })
    expect(
      await write(store, callId('c2'), opId('a2'), () => admitted(callId('c2'), opId('a2'))),
    ).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-capacity',
        diagnostic: 'the tenant share is full at the commit',
      },
    })
    expect(sqlite.rows('domain-a', 'SELECT call FROM md_call')).toEqual([['mcall_c1']])
    expect(sqlite.rows('domain-a', 'SELECT count(*) FROM md_operation')).toEqual([[1n]])
  })

  it('reads a stored request back as a request the judge has judged', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    await write(store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    const read = await store.readBody(A, callId('c1'))
    expect(read).toEqual({ ok: REQUEST })
    expect('ok' in read && isJudgedModelRequest(read.ok)).toBe(true)
  })

  it('hands the request it just admitted to the first read without asking the store', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const judged = judgeFixedModelRequest(REQUEST)
    if (!('ok' in judged)) throw new Error('fixture: the request is judged')
    const admit = () => admitted(callId('c1'), opId('a1'))
    await write(store, callId('c1'), opId('a1'), admit, A, judged.ok)
    const reads = vi.spyOn(sqlite.storage, 'read')
    const first = await store.readBody(A, callId('c1'))
    expect(reads).not.toHaveBeenCalled()
    expect(first).toEqual({ ok: judged.ok })
    expect('ok' in first && first.ok).toBe(judged.ok)
    expect(await store.readBody(A, callId('c1'))).toEqual({ ok: REQUEST })
    expect(reads).toHaveBeenCalled()
  })

  it('keeps no request that the judge has not judged: the read answers the stored one', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    await write(store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    const read = await store.readBody(A, callId('c1'))
    expect('ok' in read && isJudgedModelRequest(read.ok)).toBe(true)
  })

  it('does not hand a request it admitted once the call has released it', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    await write(store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    await write(
      store,
      callId('c1'),
      opId('rel'),
      edit(doc => (doc.request = null)),
    )
    expect(await store.readBody(A, callId('c1'))).toEqual({ ok: null })
  })

  it('reports the held share and does not count a call whose result is acknowledged, while it still keeps its request', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const bodies = () => sqlite.rows('domain-a', 'SELECT count(*) FROM md_request')
    await write(store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    expect(bodies()).toEqual([[1n]])
    expect(await store.readBody(A, callId('c1'))).toEqual({ ok: REQUEST })
    const held = await store.run(() => ({ ok: store.held() }), {
      tenant: A,
      call: callId('c2'),
    })
    expect(held).toEqual({ ok: 1 })
    // Acknowledged, and its material kept for warmth: the material stays, the place comes back.
    const warm = edit(doc => {
      const settled = atRest(doc)
      if (settled?.state.custody.kind !== 'acknowledged') throw new Error('not acknowledged')
      settled.state = {
        ...settled.state,
        custody: { ...settled.state.custody, cleanup: 'blocked', diagnostic: 'warmth-wanted' },
      }
    })
    await write(store, callId('c1'), opId('ack'), warm)
    expect(bodies()).toEqual([[1n]])
    expect(
      await write(store, callId('c2'), opId('a2'), () => admitted(callId('c2'), opId('a2'))),
    ).toEqual({
      ok: 'written',
    })
  })
})

function rejecting(storage: SqlStorage, reason: CommitRejectReason): SqlStorage {
  return {
    ...storage,
    commit: request =>
      Promise.resolve({
        kind: 'rejected_before_accept',
        identity: request.identity,
        reason,
        diagnostic: null,
      } as CommitResultV2),
  }
}

describe('rejection before acceptance', () => {
  const transient: readonly CommitRejectReason[] = [
    'closing',
    'queue_full',
    'domain_unavailable',
    'cancelled',
  ]
  const definite: readonly CommitRejectReason[] = [
    'field_missing',
    'unsupported_protocol',
    'participant_repeated',
    'facts_not_json',
    'command_limit',
    'combination_unregistered',
    'manifest_mismatch',
    'material_unavailable',
    'participant_not_in_combination',
    'participant_dependency_missing',
  ]
  const admit = (store: SqlModelStorage) =>
    write(store, callId('r'), opId('r'), () => admitted(callId('r'), opId('r')))

  it.each(transient)(
    'answers the transient reason %s as unavailable, with the reason',
    async reason => {
      const store = createSqlModelStorage(options(rejecting(sqliteStorage().storage, reason)))
      expect(await admit(store)).toEqual({
        failure: {
          kind: 'unavailable',
          dependency: 'model-records',
          diagnostic: `storage rejected the commit: ${reason}`,
        },
      })
    },
  )

  it.each(definite)('answers the definite reason %s as invalid storage', async reason => {
    const store = createSqlModelStorage(options(rejecting(sqliteStorage().storage, reason)))
    expect(await admit(store)).toEqual({ failure: { kind: 'invalid', field: 'storage', reason } })
  })

  it('answers writer_not_current on an operation write as commit-unknown', async () => {
    const store = createSqlModelStorage(
      options(rejecting(sqliteStorage().storage, 'writer_not_current')),
    )
    expect(await admit(store)).toEqual({
      failure: { kind: 'commit-unknown', operation: opId('r') },
    })
  })

  it.each(['schema_unavailable', 'read_failed'] as const)(
    'answers a read refused for %s as unavailable, with the reason',
    async reason => {
      const sqlite = sqliteStorage()
      const refusing: SqlStorage = {
        ...sqlite.storage,
        read: request =>
          Promise.resolve({
            kind: 'unavailable',
            requestKey: request.requestKey,
            reason,
            diagnostic: null,
          }),
      }
      const store = createSqlModelStorage(options(refusing))
      expect(await admit(store)).toEqual({
        failure: {
          kind: 'unavailable',
          dependency: 'model-records',
          diagnostic: `read model.call: ${reason}`,
        },
      })
    },
  )
})

describe('attempt generations', () => {
  const full = { failure: { kind: 'unavailable', dependency: 'model-capacity' } }

  function heldShare() {
    const sqlite = sqliteStorage()
    const queried: string[] = []
    const committed: string[] = []
    const counting: SqlStorage = {
      ...sqlite.storage,
      query: identity => {
        queried.push(identity.operationKey)
        return sqlite.storage.query(identity)
      },
      commit: (request, options) => {
        committed.push(request.identity.operationKey)
        return sqlite.storage.commit(request, options)
      },
    }
    const open = () => createSqlModelStorage(options(counting))
    const store = open()
    const second = (on: SqlModelStorage = store) =>
      write(on, callId('c2'), opId('a2'), () => admitted(callId('c2'), opId('a2')))
    // The consumer acknowledged the result of c1 and its cleanup released the material.
    const release = () =>
      write(
        store,
        callId('c1'),
        opId('release'),
        edit(doc => {
          atRest(doc)
          doc.request = null
        }),
      )
    return { sqlite, store, open, queried, committed, second, release }
  }

  it('writes an operation after nine rolled-back generations, committing from the last one seen without a query', async () => {
    const f = heldShare()
    await write(f.store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    for (let refused = 0; refused < 9; refused += 1) expect(await f.second()).toMatchObject(full)
    expect(f.queried).toEqual([])
    await f.release()
    f.committed.length = 0
    expect(await f.second()).toEqual({ ok: 'written' })
    expect(f.queried).toEqual([])
    expect(f.committed.filter(key => key.startsWith('mop_a2#'))).toEqual(['mop_a2#10'])
    expect(f.sqlite.rows('domain-a', 'SELECT call FROM md_call ORDER BY call')).toEqual([
      ['mcall_c1'],
      ['mcall_c2'],
    ])
  })

  it('commits from #1 in a new process without a query, since the rollbacks left no receipts', async () => {
    const f = heldShare()
    await write(f.store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    for (let refused = 0; refused < 9; refused += 1) expect(await f.second()).toMatchObject(full)
    await f.release()
    f.committed.length = 0
    expect(await f.second(f.open())).toEqual({ ok: 'written' })
    expect(f.queried).toEqual([])
    expect(f.committed.filter(key => key.startsWith('mop_a2#'))).toEqual(['mop_a2#1'])
    expect(f.sqlite.rows('domain-a', 'SELECT call FROM md_call ORDER BY call')).toEqual([
      ['mcall_c1'],
      ['mcall_c2'],
    ])
  })

  it('runs a generation again after an earlier send of it rolled back, since no receipt recalls it', async () => {
    const f = heldShare()
    await write(f.store, callId('c1'), opId('a1'), () => admitted(callId('c1'), opId('a1')))
    const answers: string[] = []
    let earlier = true
    const watching: SqlStorage = {
      ...f.sqlite.storage,
      commit: async (request, options) => {
        if (earlier && request.identity.operationKey === 'mop_a2#1') {
          earlier = false
          await f.sqlite.storage.commit(request, options)
        }
        const answer = await f.sqlite.storage.commit(request, options)
        if (request.identity.operationKey.startsWith('mop_a2#'))
          answers.push(
            `${request.identity.operationKey} ${answer.kind}${'recalled' in answer && answer.recalled ? ' recalled' : ''}`,
          )
        return answer
      },
    }
    expect(await f.second(createSqlModelStorage(options(watching)))).toMatchObject(full)
    expect(answers).toEqual(['mop_a2#1 rolled_back'])
  })

  it('bounds the rounds of one run by attemptLimit, and the next run of the operation writes', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage, { attemptLimit: 2 }))
    const call = callId('busy')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    let races = 2
    const race = async (): Promise<void> => {
      races -= 1
      await write(
        store,
        call,
        opId(`race${races}`),
        edit(doc => (doc.cleanupFailure = `race${races}`)),
      )
      if (races > 0) sqlite.hooks.beforeCommit = race
    }
    sqlite.hooks.beforeCommit = race
    const late = () =>
      write(
        store,
        call,
        opId('late'),
        edit(doc => (doc.requestDigest = 'late')),
      )
    expect(await late()).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-records',
        diagnostic: 'every attempt of the run met a newer write',
      },
    })
    expect(races).toBe(0)
    expect(await late()).toEqual({ ok: 'written' })
    expect((await stored(store, call)).record?.document.requestDigest).toBe('late')
  })
})

describe('tenant isolation', () => {
  it('does not read a call row of another tenant planted in the domain', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('planted')
    await write(store, call, opId('b-admit'), () => admitted(call, opId('b-admit')), B)
    const [row] = sqlite.rows('domain-b', 'SELECT * FROM md_call')
    if (row === undefined) throw new Error('no row of B')
    sqlite.seed('domain-a', `INSERT INTO md_call VALUES (${row.map(() => '?').join(', ')})`, [
      ...(row as SqlValue[]),
    ])
    const read = await stored(store, call)
    expect(read.record).toBeUndefined()
    expect(read.held).toBe(0)
  })

  it('does not list a pending call of another tenant planted in the domain', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    await write(store, callId('p'), opId('p'), () => admitted(callId('p'), opId('p')))
    sqlite.seed('domain-a', 'UPDATE md_call SET tenant = ?', [B])
    expect(await store.readPending({ tenant: A, after: null, limit: 10 })).toEqual({
      ok: { calls: [], next: null },
    })
  })

  it('reads another tenant than the run scope as empty (D3d)', async () => {
    const store = createSqlModelStorage(options(sqliteStorage().storage))
    const result = await store.run(() => ({ ok: store.documents(B).calls.size }), {
      tenant: A,
      call: callId('x'),
    })
    expect(result).toEqual({ ok: 0 })
  })

  it('answers unavailable when a run without a scope reads documents', async () => {
    const store = createSqlModelStorage(options(sqliteStorage().storage))
    const result = await store.run(() => ({ ok: store.documents(A).calls.size }))
    expect('failure' in result && result.failure.kind).toBe('unavailable')
  })

  it('reads an unregistered tenant as empty and refuses its writes', async () => {
    const store = createSqlModelStorage(options(sqliteStorage().storage, { domains: lookup([]) }))
    expect((await stored(store, callId('none'))).record).toBeUndefined()
    const written = await write(store, callId('none'), opId('w'), () =>
      admitted(callId('none'), opId('w')),
    )
    expect('failure' in written && written.failure.kind).toBe('unavailable')
  })
})

describe('pending flag', () => {
  it('lists calls that the core rule marks pending, in call order, and drops them later', async () => {
    const store = createSqlModelStorage(
      options(sqliteStorage().storage, { limits: { tenantResults: 3, requestChunkBytes: 65536 } }),
    )
    for (const name of ['m2', 'm1', 'm3'])
      expect(
        await write(store, callId(name), opId(name), () => admitted(callId(name), opId(name))),
      ).toEqual({
        ok: 'written',
      })
    expect(await store.readPending({ tenant: A, after: null, limit: 2 })).toEqual({
      ok: { calls: [callId('m1'), callId('m2')], next: callId('m2') },
    })
    await write(store, callId('m1'), opId('settle'), atRest)
    expect(await store.readPending({ tenant: A, after: null, limit: 10 })).toEqual({
      ok: { calls: [callId('m2'), callId('m3')], next: null },
    })
  })

  it('lets go of the earlier bindings of a call in the commit that leaves it without work, and of no other call', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(
      options(sqlite.storage, { limits: { tenantResults: 3, requestChunkBytes: 65536 } }),
    )
    const bound = () =>
      sqlite.rows('domain-a', 'SELECT call, operation FROM md_operation ORDER BY call, operation')
    for (const name of ['busy', 'rest'])
      await write(store, callId(name), opId(name), () => admitted(callId(name), opId(name)))
    for (const name of ['busy', 'rest'])
      await write(
        store,
        callId(name),
        opId(`${name}-step`),
        edit(doc => (doc.cleanupFailure = 'x')),
      )
    expect(bound()).toEqual([
      ['mcall_busy', 'mop_busy'],
      ['mcall_busy', 'mop_busy-step'],
      ['mcall_rest', 'mop_rest'],
      ['mcall_rest', 'mop_rest-step'],
    ])
    await write(store, callId('rest'), opId('rest-end'), atRest)
    expect(bound()).toEqual([
      ['mcall_busy', 'mop_busy'],
      ['mcall_busy', 'mop_busy-step'],
      ['mcall_rest', 'mop_rest-end'],
    ])
    await write(
      store,
      callId('rest'),
      opId('rest-late'),
      edit(doc => (doc.cleanupFailure = null)),
    )
    expect(bound().filter(([call]) => call === 'mcall_rest')).toEqual([
      ['mcall_rest', 'mop_rest-late'],
    ])
    const recognised = await store.run(
      () => ({ ok: store.documents(A).operations.get(opId('rest-late'))?.status }),
      { tenant: A, call: callId('rest'), operation: opId('rest-late') },
    )
    expect(recognised).toEqual({ ok: 'committed' })
  })
})

describe('a write after the admission', () => {
  type Sent = Readonly<{
    row: Record<string, unknown> | null
    dispatches: Record<string, unknown>[]
    dispatchChanges: Record<string, unknown>[]
    bytes: number
  }>

  function capturing() {
    const provider = sqliteStorage()
    const sent: Sent[] = []
    const storage: SqlStorage = {
      ...provider.storage,
      commit: (request, options) => {
        const facts = request.commands[0]?.facts as Record<string, unknown> | undefined
        if (facts?.['intent'] === 'write')
          sent.push({
            row: (facts['row'] ?? null) as Sent['row'],
            dispatches: (facts['dispatches'] ?? []) as Sent['dispatches'],
            dispatchChanges: (facts['dispatchChanges'] ?? []) as Sent['dispatchChanges'],
            bytes: Buffer.byteLength(JSON.stringify(facts)),
          })
        return provider.storage.commit(request, options)
      },
    }
    return { store: createSqlModelStorage(options(storage)), sent }
  }

  const KEYS = ['call', 'row_version', 'tenant']

  it('sends of the call row only its key, its version and the cells that changed', async () => {
    const { store, sent } = capturing()
    const call = callId('delta')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await write(
      store,
      call,
      opId('fail'),
      edit(doc => (doc.cleanupFailure = 'x')),
    )
    const [first, second] = sent
    expect(Object.keys(first?.row ?? {}).sort()).toEqual([...columnNames(CALL_WRITTEN)].sort())
    expect(Object.keys(second?.row ?? {}).sort()).toEqual([...KEYS, 'cleanup_failure'].sort())
    expect((await stored(store, call)).record?.document).toMatchObject({
      cleanupFailure: 'x',
      request: requestHead(REQUEST),
      admission: opId('admit'),
    })
  })

  it('writes as many bytes whatever the size of the request the call holds', async () => {
    const bytesOf = async (messages: number): Promise<number> => {
      const { store, sent } = capturing()
      const call = callId(`sized-${String(messages).padStart(3, '0')}`)
      const held = {
        ...requestHead(REQUEST),
        messages: Array.from({ length: messages }, (_, at) => `msg_${String(at).padStart(8, '0')}`),
      } as unknown as CallDocument['request']
      await write(store, call, opId('admit'), () => ({
        ...admitted(call, opId('admit')),
        request: held,
      }))
      await write(
        store,
        call,
        opId('fail'),
        edit(doc => (doc.cleanupFailure = 'x')),
      )
      expect((await stored(store, call)).record?.document.request).toEqual(held)
      return sent[1]?.bytes ?? Number.NaN
    }
    expect(await bytesOf(400)).toBe(await bytesOf(4))
  })

  it('sends of a dispatch that changed only its key and the cells that changed, and of a new one the whole row', async () => {
    const { store, sent } = capturing()
    const call = callId('dispatch-delta')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await write(
      store,
      call,
      opId('send'),
      edit(doc => {
        doc.dispatches.push(dispatchOf(0, opId('send')))
      }),
    )
    await write(
      store,
      call,
      opId('started'),
      edit(doc => {
        const dispatch = doc.dispatches[0]
        if (dispatch === undefined) throw new Error('no dispatch')
        dispatch.record = { ...dispatch.record, send: 'started' }
      }),
    )
    const [, opened, changed] = sent
    expect(opened?.dispatches.map(row => Object.keys(row).sort())).toEqual([
      [...columnNames(TABLES.dispatch)].sort(),
    ])
    expect(opened?.dispatchChanges).toEqual([])
    expect(changed?.dispatches).toEqual([])
    expect(changed?.dispatchChanges).toHaveLength(1)
    const cells = Object.keys(changed?.dispatchChanges[0] ?? {})
    expect(cells).toEqual(expect.arrayContaining(['tenant', 'call', 'seq']))
    expect(cells.length).toBeLessThan(columnNames(TABLES.dispatch).length)
    expect((await stored(store, call)).record?.document.dispatches[0]?.record.send).toBe('started')
  })

  async function recorded() {
    const sqlite = sqliteStorage()
    const seen: Readonly<Record<string, JsonValue>>[] = []
    const store = createSqlModelStorage(
      options({
        ...sqlite.storage,
        commit(request) {
          const facts = request.commands[0]?.facts
          if (facts !== undefined) seen.push(facts)
          return sqlite.storage.commit(request)
        },
      }),
    )
    const call = callId('raw')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await write(
      store,
      call,
      opId('send'),
      edit(doc => {
        doc.dispatches.push(dispatchOf(0, opId('send')))
      }),
    )
    await write(
      store,
      call,
      opId('started'),
      edit(doc => {
        const dispatch = doc.dispatches[0]
        if (dispatch === undefined) throw new Error('no dispatch')
        dispatch.record = { ...dispatch.record, send: 'started' }
      }),
    )
    const last = seen.at(-1)
    const row = last?.['row']
    const bound = last?.['binding']
    const changes = last?.['dispatchChanges']
    if (last === undefined || !isObject(row) || !isObject(bound) || !Array.isArray(changes))
      throw new Error('no facts')
    const [change] = changes
    if (!isObject(change)) throw new Error('no dispatch change')
    let serial = 0
    const replay = async (over: Readonly<Record<string, JsonValue>>) => {
      serial += 1
      const operation = `mop_replay_${String(serial)}`
      const result = await sqlite.storage.commit({
        identity: {
          scope: { kind: 'tenant', tenant: A },
          transactionDomain: 'domain-a',
          operation,
          protocolVersion: '2',
          operationKey: `${operation}#1`,
        },
        combinationVersion: 'v1',
        manifestDigest: DIGEST,
        commands: [
          {
            participant: 'model',
            facts: {
              ...last,
              expected: 3,
              row: { ...row, row_version: 4 },
              binding: { ...bound, operation },
              dispatchFacts: [],
              ...over,
            },
          },
        ],
      })
      return result.kind === 'rolled_back' ? result.responses.at(-1)?.reply : result.kind
    }
    return { sqlite, row, change, replay }
  }

  it('refuses a row of changes that names a column the table has not, leaves out its key, or carries another version', async () => {
    const { row, replay } = await recorded()
    const { tenant: _tenant, ...keyless } = row
    for (const changed of [
      { ...row, row_version: 4, nonesuch: 'x' },
      { ...keyless, row_version: 4 },
    ])
      expect(await replay({ row: changed })).toMatchObject({ kind: 'unsupported' })
    expect(await replay({ row: { ...row, row_version: 9 } })).toMatchObject({ kind: 'unsupported' })
  })

  it('refuses a change of a dispatch that names a column the table has not, or leaves out its key', async () => {
    const { change, replay } = await recorded()
    const { seq: _seq, ...keyless } = change
    for (const changed of [{ ...change, nonesuch: 'x' }, keyless])
      expect(await replay({ dispatchChanges: [changed] })).toMatchObject({ kind: 'unsupported' })
  })

  it('stops a change of a dispatch row that is not stored, and writes nothing of that commit', async () => {
    const { sqlite, change, replay } = await recorded()
    expect(await replay({ dispatchChanges: [{ ...change, seq: 7 }] })).toEqual({
      kind: 'conflict',
      basis: { reason: 'dispatch-missing' },
    })
    expect(sqlite.rows('domain-a', 'SELECT row_version FROM md_call')).toEqual([[3n]])
  })

  it('applies a row of changes that carries nothing but its key and version', async () => {
    const { sqlite, row, replay } = await recorded()
    const bare = { tenant: row['tenant'] ?? null, call: row['call'] ?? null, row_version: 4 }
    expect(await replay({ row: bare, dispatchChanges: [] })).toBe('committed')
    expect(sqlite.rows('domain-a', 'SELECT row_version FROM md_call')).toEqual([[4n]])
  })

  it('refuses a row of changes that names another call, changes that are no list, a change that carries no cell, and an expected version below one', async () => {
    const { sqlite, row, change, replay } = await recorded()
    const keyOnly = {
      tenant: change['tenant'] ?? null,
      call: change['call'] ?? null,
      seq: change['seq'] ?? null,
    }
    for (const over of [
      { row: { ...row, call: 'mcall_another', row_version: 4 } },
      { dispatchChanges: 'none' },
      { dispatchChanges: [keyOnly] },
      { expected: 0, row: { ...row, row_version: 1 } },
    ])
      expect(await replay(over), JSON.stringify(over)).toMatchObject({ kind: 'unsupported' })
    expect(sqlite.rows('domain-a', 'SELECT row_version FROM md_call')).toEqual([[3n]])
  })
})

describe('a read of a call beside a write of it', () => {
  function gated() {
    const provider = sqliteStorage()
    const gate = {
      hold: false,
      held: Promise.withResolvers<void>(),
      go: Promise.withResolvers<void>(),
    }
    const fail = { next: false }
    let reads = 0
    const storage: SqlStorage = {
      ...provider.storage,
      read(request, options) {
        if (request.handler === 'model.call') reads += 1
        return provider.storage.read(request, options)
      },
      async commit(request, options) {
        if (fail.next) {
          fail.next = false
          throw new Error('the connection broke')
        }
        if (gate.hold) {
          gate.hold = false
          gate.held.resolve()
          await gate.go.promise
        }
        return provider.storage.commit(request, options)
      },
    }
    const store = createSqlModelStorage(options(storage))
    const seen = async (call: ModelCallId): Promise<number> => {
      const before = reads
      await store.run(() => ({ ok: store.documents(A).calls.has(call) }), { tenant: A, call })
      return reads - before
    }
    const send = (call: ModelCallId) =>
      write(
        store,
        call,
        opId('send'),
        edit(doc => {
          doc.dispatches.push(dispatchOf(0, opId('send')))
        }),
      )
    return { store, gate, fail, seen, send }
  }

  it('asks the store while the write is on its way, and answers from what it holds before and after', async () => {
    const { store, gate, seen, send } = gated()
    const call = callId('beside')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await seen(call)
    expect(await seen(call)).toBe(0)
    gate.hold = true
    const writing = send(call)
    await gate.held.promise
    expect(await seen(call)).toBeGreaterThanOrEqual(1)
    gate.go.resolve()
    expect(await writing).toEqual({ ok: 'written' })
    await seen(call)
    expect(await seen(call)).toBe(0)
  })

  it('answers a read the store could not serve as that failure, holds nothing of it, and answers the next one', async () => {
    const provider = sqliteStorage()
    const failing = { next: false }
    const store = createSqlModelStorage(
      options({
        ...provider.storage,
        read(request, options) {
          if (request.handler !== 'model.call' || !failing.next)
            return provider.storage.read(request, options)
          failing.next = false
          return Promise.resolve({
            kind: 'unavailable',
            requestKey: request.requestKey,
            reason: 'read_failed',
            diagnostic: 'the store could not read',
          })
        },
      }),
    )
    const call = callId('unserved')
    const writer = createSqlModelStorage(options({ ...provider.storage, database: {} }))
    await write(writer, call, opId('admit'), () => admitted(call, opId('admit')))
    const seen = () =>
      store.run(() => ({ ok: store.documents(A).calls.has(call) }), { tenant: A, call })
    failing.next = true
    expect(await seen()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(await seen()).toEqual({ ok: true })
  })

  it('reads a call of a tenant that has no domain as it reads the store: empty', async () => {
    const store = createSqlModelStorage(options(sqliteStorage().storage, { domains: lookup([]) }))
    const call = callId('nowhere')
    expect(
      await store.run(() => ({ ok: store.documents(A).calls.has(call) }), { tenant: A, call }),
    ).toEqual({ ok: false })
  })

  it('asks the store every time once a commit of the call threw', async () => {
    const { store, fail, seen, send } = gated()
    const call = callId('threw')
    await write(store, call, opId('admit'), () => admitted(call, opId('admit')))
    await seen(call)
    expect(await seen(call)).toBe(0)
    fail.next = true
    await send(call).catch(() => undefined)
    expect(await seen(call)).toBeGreaterThanOrEqual(1)
    expect(await seen(call)).toBeGreaterThanOrEqual(1)
  })
})

describe('parts', () => {
  const growingBlock = (value: string): VisibleBlock => ({
    kind: 'growing',
    index: '0',
    mode: 'append',
    content: 'text',
    value,
  })
  const withBlocks = (blocks: readonly VisibleBlock[]): Change =>
    edit(doc => {
      const dispatch = doc.dispatches[0]
      if (dispatch === undefined) throw new Error('no dispatch')
      dispatch.blocks = blocks
    })
  async function started(store: SqlModelStorage, call: ModelCallId) {
    await write(store, call, opId('admit'), () => {
      const doc = admitted(call, opId('admit'))
      doc.dispatches = [dispatchOf(0, opId('admit'))]
      return doc
    })
  }
  const partRows = (sqlite: ReturnType<typeof sqliteStorage>) =>
    sqlite.rows('domain-a', 'SELECT kind FROM md_part ORDER BY seq, block, part').map(row => row[0])

  it(`folds the append parts of a block into one row at ${PART_MERGE_THRESHOLD} parts (N2)`, async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('grow')
    await started(store, call)
    let value = ''
    for (let batch = 0; batch < PART_MERGE_THRESHOLD; batch += 1) {
      value += `d${batch};`
      expect(
        await write(store, call, opId(`b${batch}`), withBlocks([growingBlock(value)])),
      ).toEqual({
        ok: 'written',
      })
    }
    expect(partRows(sqlite)).toEqual(['open', 'append'])
    expect((await stored(store, call)).record?.document.dispatches[0]?.blocks).toEqual([
      growingBlock(value),
    ])
  })

  it('keeps only the latest replace part and drops the growth parts when a block seals', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('replace')
    await started(store, call)
    const replaced = (text: string): VisibleBlock => ({
      kind: 'growing',
      index: '0',
      mode: 'replace',
      content: 'text',
      value: text,
    })
    await write(store, call, opId('r1'), withBlocks([replaced('a')]))
    await write(store, call, opId('r2'), withBlocks([replaced('ab')]))
    expect(partRows(sqlite)).toEqual(['open', 'replace'])
    const sealed: VisibleBlock = {
      kind: 'sealed',
      index: '0',
      block: { type: 'text', text: 'ab' } as never,
    }
    await write(store, call, opId('seal'), withBlocks([sealed]))
    expect(partRows(sqlite)).toEqual(['append', 'seal'])
    expect((await stored(store, call)).record?.document.dispatches[0]?.blocks).toEqual([sealed])
  })

  it('removes every part of a dispatch whose blocks are cleared', async () => {
    const sqlite = sqliteStorage()
    const store = createSqlModelStorage(options(sqlite.storage))
    const call = callId('clear')
    await started(store, call)
    await write(store, call, opId('g'), withBlocks([growingBlock('x')]))
    await write(store, call, opId('c'), withBlocks([]))
    expect(partRows(sqlite)).toEqual([])
  })

  const BUDGET = 1024
  const sealedText = (text: string): VisibleBlock => ({
    kind: 'sealed',
    index: '0',
    block: { type: 'text', text } as never,
  })
  type Seen = Readonly<{ intent: string; content: number; kinds: readonly string[] }>
  function watched(
    sqlite: ReturnType<typeof sqliteStorage>,
    onWrite: (request: CommitRequestV2, nth: number) => CommitResultV2 | null = () => null,
  ) {
    const seen: Seen[] = []
    let writes = 0
    const storage: SqlStorage = {
      ...sqlite.storage,
      commit(request) {
        const facts = request.commands[0]?.facts
        if (!isObject(facts)) throw new Error('no facts')
        const rows = [facts['rows'], facts['parts']].flatMap(list =>
          Array.isArray(list) ? list.filter(isObject) : [],
        )
        const content = rows
          .filter(row => row['kind'] === undefined || row['kind'] === 'append')
          .reduce((sum, row) => sum + Buffer.byteLength(JSON.stringify(row['payload'])), 0)
        seen.push({
          intent: String(facts['intent']),
          content,
          kinds: rows.map(row => String(row['kind'] ?? 'staged')),
        })
        if (facts['intent'] === 'write') {
          writes += 1
          const answer = onWrite(request, writes)
          if (answer !== null) return Promise.resolve(answer)
        }
        return sqlite.storage.commit(request)
      },
    }
    return { storage, seen, since: (from: number) => seen.slice(from) }
  }
  const stagedRows = (sqlite: ReturnType<typeof sqliteStorage>) =>
    sqlite.rows('domain-a', 'SELECT count(*) FROM md_part_staged')[0]?.[0]
  const small = (storage: SqlStorage) =>
    createSqlModelStorage(
      options(storage, { limits: { tenantResults: 1, requestChunkBytes: BUDGET } }),
    )

  it('stages content above the chunk budget in commits each within it, and the write that adopts it carries none', async () => {
    const sqlite = sqliteStorage()
    const watch = watched(sqlite)
    const store = small(watch.storage)
    const call = callId('staged')
    await started(store, call)
    const from = watch.seen.length
    const text = 'reply '.repeat(1700)
    expect(await write(store, call, opId('seal'), withBlocks([sealedText(text)]))).toEqual({
      ok: 'written',
    })
    const commits = watch.since(from)
    const stages = commits.filter(commit => commit.intent === 'part-stage')
    expect(stages.length).toBeGreaterThanOrEqual(Math.ceil((text.length + 2) / BUDGET))
    for (const stage of stages) expect(stage.content).toBeLessThanOrEqual(BUDGET)
    expect(stages.reduce((sum, stage) => sum + stage.content, 0)).toBeGreaterThan(text.length)
    expect(commits.map(commit => commit.intent)).toEqual([
      ...stages.map(() => 'part-stage'),
      'write',
    ])
    expect(commits.at(-1)).toMatchObject({ content: 0, kinds: ['seal'] })
    expect(stagedRows(sqlite)).toBe(0n)
    expect(new Set(partRows(sqlite).slice(0, -1))).toEqual(new Set(['append']))
    expect(partRows(sqlite).at(-1)).toBe('seal')
    expect((await stored(store, call)).record?.document.dispatches[0]?.blocks).toEqual([
      sealedText(text),
    ])
  })

  it('seals a block whose staged growth already is its content with one row and no staging', async () => {
    const sqlite = sqliteStorage()
    const watch = watched(sqlite)
    const store = small(watch.storage)
    const call = callId('grown')
    await started(store, call)
    const text = 'grow '.repeat(900)
    await write(store, call, opId('g'), withBlocks([growingBlock(text)]))
    expect(stagedRows(sqlite)).toBe(0n)
    const grown = partRows(sqlite)
    const from = watch.seen.length
    await write(store, call, opId('seal'), withBlocks([sealedText(text)]))
    expect(watch.since(from)).toEqual([{ intent: 'write', content: 0, kinds: ['seal'] }])
    expect(partRows(sqlite)).toEqual([...grown, 'seal'])
    expect((await stored(store, call)).record?.document.dispatches[0]?.blocks).toEqual([
      sealedText(text),
    ])
  })

  it('discards what it staged when the write that would adopt it is refused', async () => {
    const sqlite = sqliteStorage()
    const watch = watched(sqlite, request => ({
      kind: 'rejected_before_accept',
      identity: request.identity,
      reason: 'manifest_mismatch',
      diagnostic: null,
    }))
    const admit = small(sqlite.storage)
    const call = callId('refused')
    await started(admit, call)
    const store = small(watch.storage)
    const result = await write(
      store,
      call,
      opId('seal'),
      withBlocks([sealedText('x'.repeat(5000))]),
    )
    expect('failure' in result).toBe(true)
    expect(watch.seen.at(-1)?.intent).toBe('part-discard')
    expect(stagedRows(sqlite)).toBe(0n)
    expect(partRows(sqlite)).toEqual([])
  })

  it('stages again and writes when the staged content is gone at the write that adopts it', async () => {
    const sqlite = sqliteStorage()
    const watch = watched(sqlite, (_request, nth) => {
      if (nth === 1) sqlite.seed('domain-a', 'DELETE FROM md_part_staged WHERE part > 0', [])
      return null
    })
    const admit = small(sqlite.storage)
    const call = callId('gone')
    await started(admit, call)
    const store = small(watch.storage)
    const text = 'y'.repeat(5000)
    expect(await write(store, call, opId('seal'), withBlocks([sealedText(text)]))).toEqual({
      ok: 'written',
    })
    expect(watch.seen.filter(commit => commit.intent === 'write')).toHaveLength(2)
    expect(stagedRows(sqlite)).toBe(0n)
    expect((await stored(store, call)).record?.document.dispatches[0]?.blocks).toEqual([
      sealedText(text),
    ])
  })

  function paged(sqlite: ReturnType<typeof sqliteStorage>, between: () => Promise<void>) {
    const reads: number[] = []
    const storage: SqlStorage = {
      ...sqlite.storage,
      async read(request) {
        const answer = await sqlite.storage.read(request)
        if (request.handler !== CALL_HANDLER) return answer
        reads.push(
          answer.kind === 'read' ? Buffer.byteLength(JSON.stringify(answer.output), 'utf8') : -1,
        )
        await between()
        return answer
      },
    }
    return { storage, reads }
  }
  const seedOpenParts = (sqlite: ReturnType<typeof sqliteStorage>, call: string, count: number) =>
    sqlite.seed(
      'domain-a',
      `INSERT INTO md_part (tenant, call, seq, block, part, kind, payload)
       WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       SELECT ?, ?, 0, i, 0, 'open', ? FROM n`,
      [BigInt(count - 1), A, call, OPEN_PART],
    )

  it('reads the parts of a call in pages of a bounded count of rows and puts them together', async () => {
    const sqlite = sqliteStorage()
    const call = callId('rows')
    await started(createSqlModelStorage(options(sqlite.storage)), call)
    const count = 2 * CALL_PAGE_ROWS + 5
    seedOpenParts(sqlite, call, count)
    const pages = paged(sqlite, () => Promise.resolve())
    const read = await createSqlModelStorage(options(pages.storage)).readCall({
      tenant: A,
      call,
      operation: null,
    })
    expect('ok' in read && read.ok.record?.parts).toHaveLength(count)
    expect(pages.reads).toHaveLength(3)
  })

  it('reads a reply above the page budget in reads each bounded by a page and one part, and reads it back whole', async () => {
    const sqlite = sqliteStorage()
    const call = callId('pages')
    const writer = createSqlModelStorage(options(sqlite.storage))
    await started(writer, call)
    const text = 'page '.repeat(600_000)
    expect(await write(writer, call, opId('seal'), withBlocks([sealedText(text)]))).toEqual({
      ok: 'written',
    })
    const pages = paged(sqlite, () => Promise.resolve())
    const reader = createSqlModelStorage(options(pages.storage))
    expect((await stored(reader, call)).record?.document.dispatches[0]?.blocks).toEqual([
      sealedText(text),
    ])
    expect(pages.reads.length).toBeGreaterThanOrEqual(3)
    for (const bytes of pages.reads) expect(bytes).toBeLessThanOrEqual(CALL_PAGE_BYTES + 2 * 65536)
    expect((await stored(writer, call)).record?.document.dispatches[0]?.blocks).toEqual([
      sealedText(text),
    ])
  })

  it('reads the pages again from the first when the call changed between two of them', async () => {
    const sqlite = sqliteStorage()
    const call = callId('moved')
    const writer = createSqlModelStorage(options(sqlite.storage))
    await started(writer, call)
    const before = 'a'.repeat(3_000_000)
    const after = 'b'.repeat(3_000_000)
    await write(writer, call, opId('one'), withBlocks([sealedText(before)]))
    let moved = false
    const pages = paged(sqlite, async () => {
      if (moved) return
      moved = true
      await write(writer, call, opId('two'), withBlocks([sealedText(after)]))
    })
    const reader = createSqlModelStorage(options(pages.storage))
    expect((await stored(reader, call)).record?.document.dispatches[0]?.blocks).toEqual([
      sealedText(after),
    ])
    expect(pages.reads.length).toBeGreaterThanOrEqual(2 + 3)
  })

  it('answers unavailable when the call changes under every read of its pages', async () => {
    const sqlite = sqliteStorage()
    const call = callId('restless')
    const writer = createSqlModelStorage(options(sqlite.storage))
    await started(writer, call)
    let round = 0
    const pages = paged(sqlite, async () => {
      round += 1
      await write(
        writer,
        call,
        opId(`w${round}`),
        withBlocks([sealedText(String(round % 10).repeat(3_000_000))]),
      )
    })
    await write(writer, call, opId('w0'), withBlocks([sealedText('0'.repeat(3_000_000))]))
    const read = await createSqlModelStorage(options(pages.storage)).readCall({
      tenant: A,
      call,
      operation: null,
    })
    expect(read).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(pages.reads).toHaveLength(2 * CALL_READ_ATTEMPTS)
  })
})
