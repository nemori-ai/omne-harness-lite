import { DatabaseSync } from 'node:sqlite'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  type Adoption,
  type DurableEvidence,
  type LlmModelRequest,
  type ModelCallId,
  type ModelInstanceId,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  type ModelConsumerOwnerDeclaration,
} from '@omne-harness/model-contract/provider'
import type {
  ModelCommandsAuthority,
  ModelCommandsCoreOptions,
  ModelCommandsEvidence,
} from '@omne-harness/model/commands'
import {
  createSqlModelCommands,
  modelStorageMaterials,
  type SqlModelCommandsOptions,
} from '@omne-harness/model-storage-sql'
import type { Outcome } from '@omne-harness/operation-result'
import {
  inputDigestV2,
  type CommitRequestV2,
  type CommitResultV2,
  type QueryResultV2,
  type ReceiptV2,
  type SqlIdentity,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import type {
  MigrationModule,
  ParticipantModule,
  QueryRows,
  ReadHandlerModule,
  SqlValue,
} from '@omne-harness/sql-contract/worker'
import { providerName } from './provider-name.ts'

export function unbox<T>(outcome: Outcome<T, unknown>): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`fixture failure: ${JSON.stringify(outcome.failure)}`)
}

export function tenantOf(letter: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: `org_${letter.repeat(26)}`,
      account: `acc_${letter.repeat(26)}`,
    }),
  )
  if (!parsed.ok) throw new Error('fixture tenant does not parse')
  return parsed.value
}

export function textOf(tenant: TenantId): string {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new Error('fixture tenant does not encode')
  return text.value
}

export const callId = (name: string): ModelCallId => unbox(decodeModelCallId(`mcall_${name}`))
export const opId = (name: string): ModelOperationId => unbox(decodeModelOperationId(`mop_${name}`))
export const instanceId = (name = 'one'): ModelInstanceId =>
  unbox(decodeModelInstanceId(`minst_${name}`))

export const ADOPTION: Adoption = {
  owner: 'test-owner',
  name: 'test',
  revision: '1',
  digest: '0'.repeat(64),
}
export const OWNER: ModelConsumerOwnerDeclaration = {
  consumerOwner: 'consumer',
  work: { kind: 'exempt' },
  evidence: ADOPTION,
}
export const DIGEST = 'a'.repeat(64)

export const REQUEST: LlmModelRequest = (() => {
  const user = (id: string) => ({
    id: `msg_${id.padEnd(22, '0')}`,
    role: 'user',
    blocks: [
      { kind: 'text', id: `b-${id}`, visibility: { toHuman: true, toModel: true }, text: 'hello' },
    ],
  })
  const judged = judgeModelRequest('llm', {
    kind: 'llm',
    profile: ADOPTION,
    suppliers: [
      {
        adoption: ADOPTION,
        provider: providerName('test.invalid'),
        model: 'test',
        credential: { layer: 'official' },
      },
    ],
    fallback: false,
    retryPolicy: ADOPTION,
    parameters: [],
    system: [],
    messages: [user('u1'), user('u2')],
    tools: [],
    toolChoice: 'none',
    declarations: [
      { produces: 'test.invalid/test', accepts: ['test.invalid/test'], foreignThinking: 'omit' },
    ],
    representation: ADOPTION,
    parameterAdoptions: [],
    source: ADOPTION,
  })
  if (!('ok' in judged)) throw new Error(`fixture request: ${JSON.stringify(judged.failure)}`)
  return judged.ok
})()

export function proof(record: string, owner = 'host'): DurableEvidence {
  return { owner, record, revision: '1', digest: '1'.repeat(64) }
}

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

async function defaultOf<T>(url: string): Promise<T> {
  return ((await import(/* @vite-ignore */ url)) as { default: T }).default
}

const MODULES = await (async () => {
  const materials = modelStorageMaterials()
  const [participant] = materials.participants
  if (participant === undefined || materials.migrations.length === 0)
    throw new Error('fixture: no materials')
  const handlers = await Promise.all(
    materials.readHandlers.map(item => defaultOf<ReadHandlerModule>(item.moduleUrl)),
  )
  return {
    participant: await defaultOf<ParticipantModule>(participant.moduleUrl),
    migrations: await Promise.all(
      materials.migrations.map(item => defaultOf<MigrationModule>(item.moduleUrl)),
    ),
    handlers: new Map(handlers.map(item => [item.handler, item])),
  }
})()
const { participant } = MODULES

type Domain = { readonly db: DatabaseSync; readonly receipts: Map<string, ReceiptV2> }
const keyOf = (identity: SqlIdentity) =>
  JSON.stringify([identity.scope, identity.operation, identity.operationKey])

function executeCommit(domain: Domain, request: CommitRequestV2): ReceiptV2 {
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

const NOT_COMMITTED_PROOFS = {
  writerGenerationExcluded: true,
  oldTransactionTerminated: true,
  databaseRecoveryFinished: true,
  authoritativeReadSucceeded: true,
  operationNotQueued: true,
} as const

export type SqliteStorage = ReturnType<typeof sqliteStorage>

export function sqliteStorage() {
  const domains = new Map<string, Domain>()
  const hooks: {
    loseNextReply: boolean
    beforeCommit: (() => void) | null
    rejectNext: 'queue_full' | null
    dropNext: boolean
    holdNext: boolean
    landLate: boolean
  } = {
    loseNextReply: false,
    beforeCommit: null,
    rejectNext: null,
    dropNext: false,
    holdNext: false,
    landLate: false,
  }
  const held = new Set<string>()
  const asked: string[] = []
  let late: Readonly<{ key: string; land: () => void }> | null = null
  let commits = 0
  const domainOf = (name: string): Domain => {
    const found = domains.get(name)
    if (found !== undefined) return found
    const db = new DatabaseSync(':memory:')
    for (const migration of MODULES.migrations)
      migration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    const domain = { db, receipts: new Map<string, ReceiptV2>() }
    domains.set(name, domain)
    return domain
  }
  const storage: SqlStorage = {
    database: {},
    registerCombination: input => Promise.resolve({ kind: 'registered', registration: input }),
    commit(request): Promise<CommitResultV2> {
      commits += 1
      const rejected = hooks.rejectNext
      hooks.rejectNext = null
      if (rejected !== null)
        return Promise.resolve({
          kind: 'rejected_before_accept',
          identity: request.identity,
          reason: rejected,
          diagnostic: null,
        })
      if (hooks.dropNext) {
        hooks.dropNext = false
        return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: null })
      }
      const before = hooks.beforeCommit
      hooks.beforeCommit = null
      before?.()
      const domain = domainOf(request.identity.transactionDomain)
      const key = keyOf(request.identity)
      if (hooks.holdNext) {
        hooks.holdNext = false
        held.add(key)
        return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: null })
      }
      const keeps = request.identity.recall !== 'never'
      if (hooks.landLate) {
        hooks.landLate = false
        late = {
          key,
          land: () => {
            const receipt = executeCommit(domain, request)
            if (keeps) domain.receipts.set(key, receipt)
          },
        }
        return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: null })
      }
      const existing = keeps ? domain.receipts.get(key) : undefined
      if (existing !== undefined)
        return Promise.resolve(
          existing.inputDigest === inputDigestV2(request)
            ? { ...existing, recalled: true }
            : { kind: 'identity_conflict', identity: request.identity, existing },
        )
      const receipt = executeCommit(domain, request)
      if (keeps) domain.receipts.set(key, receipt)
      if (hooks.loseNextReply) {
        hooks.loseNextReply = false
        return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: null })
      }
      return Promise.resolve({ ...receipt, recalled: false })
    },
    query(identity) {
      const answer = ((): QueryResultV2 => {
        if (late !== null && late.key === keyOf(identity)) {
          const { land } = late
          late = null
          land()
        }
        if (held.has(keyOf(identity))) return { kind: 'unknown', identity, diagnostic: null }
        if (identity.recall === 'never')
          return { kind: 'settled', identity, proofs: NOT_COMMITTED_PROOFS }
        return (
          domainOf(identity.transactionDomain).receipts.get(keyOf(identity)) ?? {
            kind: 'not_committed',
            identity,
            proofs: NOT_COMMITTED_PROOFS,
          }
        )
      })()
      asked.push(`${identity.recall ?? 'recallable'} ${answer.kind}`)
      return Promise.resolve(answer)
    },
    read(request) {
      const handler = MODULES.handlers.get(request.handler)
      const db = domainOf(request.domain.transactionDomain).db
      const outcome = handler?.read(request.input, {
        execute: (sql, params) => {
          if (!/\blimit\b/iu.test(sql)) throw new Error('read port: a statement has no LIMIT')
          return rowsOf(db, sql, params)
        },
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
    asked,
    commits: () => commits,
    rows: (domain: string, sql: string, params: readonly SqlValue[] = []) =>
      rowsOf(domainOf(domain).db, sql, params).rows,
    seed: (domain: string, sql: string, params: readonly SqlValue[]) =>
      rowsOf(domainOf(domain).db, sql, params),
  }
}

export function lookup(registered: readonly string[], domain: string): TenantDomainLookup {
  return {
    lookup: ({ tenant }) =>
      Promise.resolve(
        registered.includes(tenant)
          ? {
              kind: 'ready',
              domain: { scope: { kind: 'tenant', tenant }, transactionDomain: domain },
            }
          : { kind: 'unregistered' },
      ),
  }
}

export type Principal = Readonly<{ subject: string }>

export function coreOptions(tenants: readonly TenantId[]) {
  const principals = new Map<Principal, TenantId>()
  const principalOf = new Map<string, Principal>()
  tenants.forEach((scope, at) => {
    const principal: Principal = Object.freeze({ subject: `trusted-${at}` })
    principals.set(principal, scope)
    principalOf.set(textOf(scope), principal)
  })
  const completeWindows = new Set<string>()
  const authority: ModelCommandsAuthority<Principal> = {
    authorize: ({ access, action }) => {
      const scope = principals.get(access.principal)
      return scope !== undefined && tenantEquals(scope, access.tenant)
        ? { ok: { owner: 'identity', subject: access.principal.subject, revision: '1' } }
        : { failure: { kind: 'denied', action } }
    },
    execution: () => ({ ok: { owner: 'host', subject: 'channel', revision: '1' } }),
  }
  const untrusted = (field: string) =>
    ({ failure: { kind: 'invalid', field, reason: 'untrusted' } }) as const
  const evidence: ModelCommandsEvidence = {
    adoption: ADOPTION,
    continuity: i =>
      i.source.owner === 'host' && i.source.record === i.call
        ? { ok: structuredClone(i.source) }
        : untrusted('continuity'),
    materialization: i => ({ ok: proof(`${i.call}/${i.dispatch}`, 'materializer') }),
    lateFact: i =>
      i.source.owner === 'supplier' && i.source.record === `${i.call}/${i.dispatch}`
        ? { ok: i.source }
        : untrusted('source'),
    retry: i =>
      i.source.owner === 'retry' && i.source.record === i.position.operation
        ? { ok: i.source }
        : untrusted('source'),
    handoff: i => {
      const source = i.evidence.kind === 'processed' ? i.evidence.completion : i.evidence.custody
      return source.owner === i.consumer.owner && source.record === `${i.call}/${i.result}`
        ? { ok: source }
        : { failure: { kind: 'handoff-invalid', reason: 'fixture-proof' } }
    },
    receive: i =>
      completeWindows.has(`${i.call}/${i.window}/${i.batchDigest}`)
        ? { ok: { window: i.window, batchDigest: i.batchDigest, paused: true, noPrefetch: true } }
        : {
            failure: {
              kind: 'unavailable',
              dependency: 'receive-record',
              diagnostic: 'complete-window-not-registered',
            },
          },
  }
  const options: ModelCommandsCoreOptions<Principal> = {
    owners: [OWNER],
    authority,
    evidence: [evidence],
    clock: { now: () => '2026-10-19T00:00:00.000Z' },
    limits: {
      scanPageCalls: 2,
      resultPageParts: 1,
      resultPageTargetBytes: 1024,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
  }
  const admitOf = (scope: TenantId, call: ModelCallId, operation: ModelOperationId) => {
    const principal = principalOf.get(textOf(scope))
    if (principal === undefined) throw new Error('fixture tenant without a principal')
    return {
      principal,
      tenant: scope,
      call,
      operation,
      request: REQUEST,
      consumer: { owner: 'consumer', work: 'work', position: 'position', purpose: 'test' },
    }
  }
  return { options, completeWindows, admitOf }
}

export function sqlCommands(
  tenants: readonly TenantId[],
  overrides: Partial<SqlModelCommandsOptions<Principal>> = {},
  domain = 'shared',
) {
  const sqlite = sqliteStorage()
  const core = coreOptions(tenants)
  const { commands } = createSqlModelCommands<Principal>({
    ...core.options,
    storage: sqlite.storage,
    domains: lookup(tenants.map(textOf), domain),
    requestChunkBytes: 65536,
    combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
    ...overrides,
  })
  return { commands, sqlite, core, domain }
}
