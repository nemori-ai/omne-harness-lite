import { requestRepresentation } from '@omne-harness/model-contract/provider'
import { vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import {
  accountCodec,
  organizationCodec,
  tenant,
  tenantCodec,
  tenantEquals,
  type TenantId,
} from '@omne-harness/legal-identity'
import {
  createModelRuntime,
  type ModelConfiguration,
  type ModelRuntimeProvider,
  type SendCoordinator,
} from '@omne-harness/model'
import type {
  CommandAction,
  ModelCommandsAuthority,
  ModelCommandsEvidence,
  ModelSendSource,
} from '@omne-harness/model/commands'
import { createTestModelDependencies } from '@omne-harness/model/testing'
import type {
  ConformanceAction,
  ConformanceHooks,
  ConformanceSubject,
} from '@omne-harness/model-contract/conformance'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  growingContentOf,
  type Adoption,
  type DurableEvidence,
  type GrowingContent,
  type LlmModelRequest,
  type ModelCallId,
  type ModelFailure,
  type ModelHandle,
  type ModelInstanceId,
  type ModelLiveHandshake,
  type ModelOperationId,
  type ModelRuntime,
  type ResultPart,
} from '@omne-harness/model-contract'
import {
  type CredentialPort,
  type ModelCommands,
  type ModelConsumerOwnerDeclaration,
  type ModelDriveInput,
  type ModelDriver,
  type ModelInstanceHost,
  type ModelRetryPolicy,
  type ModelSendBoundary,
  type ModelTransport,
  type Publication,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import {
  createHandshakeDouble,
  createScriptedTransport,
} from '@omne-harness/model-contract/testing'
import {
  ModelClockService,
  ModelCommandsService,
  ModelCredentialService,
  ModelHostAuthorityService,
  ModelLiveHandshakeService,
} from '@omne-harness/model-cordis-contract/cordis'
import {
  callHandler,
  createSqlModelCommands,
  dispatchFactEffortMigration,
  dispatchFactsMigration,
  modelMigration,
  quotaMigration,
  stagedPartMigration,
  pendingHandler,
  requestChunkMigration,
  requestHandler,
  type SqlModelCommandsOptions,
} from '@omne-harness/model-storage-sql'
import participant from '../../../model-storage-sql/src/commit.ts'
import { createSqlModelRecordsPlugin } from '@omne-harness/model-storage-sql/cordis'
import { assembleOver, type AssemblyFactories } from '../../src/assembly.ts'
import {
  createMemoryResultPushLedger,
  createModelRuntimeLocalPlugin,
  createConfiguredModelRuntimeLocalPlugin,
  type ResultPushLimits,
} from '../../src/cordis.ts'
import { sendStagePluginOver } from '../../src/plugins/send-stage.ts'
import type { PiSendResources } from '../../src/send-resources.ts'
import { FAMILIES, TRANSPORT_LIMITS } from './local-host.ts'
import { factorySupplier } from './profiles.ts'
import { providerName } from './credentials.ts'
import { liveRequestOf, liveResource, liveSubjectPart, liveUpstreams } from './live-upstream.ts'

type RuntimeFactory = typeof createModelRuntime<unknown>
type RuntimeArguments = Parameters<RuntimeFactory>
type RuntimeCapture = (
  actual: RuntimeFactory,
  ...args: RuntimeArguments
) => ReturnType<RuntimeFactory>

const captures = vi.hoisted(() => new Map<ModelSendBoundary<unknown>, RuntimeCapture>())
vi.mock('@omne-harness/model', async importOriginal => {
  const actual = await importOriginal<typeof import('@omne-harness/model')>()
  return {
    ...actual,
    createModelRuntime(dependencies: RuntimeArguments[0], configuration: RuntimeArguments[1]) {
      const capture = captures.get(dependencies.send)
      return capture === undefined
        ? actual.createModelRuntime(dependencies, configuration)
        : capture(actual.createModelRuntime, dependencies, configuration)
    },
  }
})

type Principal = Readonly<{ subject: string }>

export function unbox<T>(outcome: { ok: T } | { failure: unknown }): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`durable assembly: ${JSON.stringify(outcome.failure)}`)
}

function identity(suffix: string): TenantId {
  const account = accountCodec.parse(`acc_abcdefghjkmnpqrstvwxyz234${suffix}`)
  const organization = organizationCodec.parse(`org_abcdefghjkmnpqrstvwxyz234${suffix}`)
  if (!account.ok || !organization.ok) throw new Error('durable assembly: tenant')
  return tenant(organization.value, account.value)
}

function textOf(scope: TenantId): string {
  const text = tenantCodec.encode(scope)
  if (!text.ok) throw new Error('durable assembly: tenant text')
  return text.value
}

const suffixOf = (call: ModelCallId): string => call.slice('mcall_'.length)
const op = (name: string): ModelOperationId => unbox(decodeModelOperationId(`mop_${name}`))
const instanceOf = (call: ModelCallId): ModelInstanceId =>
  unbox(decodeModelInstanceId(`minst_${suffixOf(call)}`))
export const callOf = (name: string): ModelCallId => unbox(decodeModelCallId(`mcall_${name}`))

const TENANT = identity('5')
const OTHER_TENANT = identity('6')
const PRINCIPAL: Principal = Object.freeze({ subject: 'trusted' })
const ADOPTION: Adoption = {
  owner: 'test-owner',
  name: 'test',
  revision: '1',
  digest: '0'.repeat(64),
}
const OWNER: ModelConsumerOwnerDeclaration = {
  consumerOwner: 'consumer',
  work: { kind: 'exempt' },
  evidence: ADOPTION,
}
const CONSUMER = { owner: 'consumer', work: 'work', position: 'position', purpose: 'test' }
const REQUEST: LlmModelRequest = {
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
  messages: [],
  tools: [],
  toolChoice: 'none',
  declarations: [
    { produces: 'test.invalid/test', accepts: ['test.invalid/test'], foreignThinking: 'omit' },
  ],
  representation: ADOPTION,
  parameterAdoptions: [],
  source: ADOPTION,
}
const SUPPLIER = REQUEST.suppliers[0]
if (SUPPLIER === undefined) throw new Error('durable assembly: request without a supplier')

const RETRY_SETTINGS = {
  adoption: ADOPTION,
  policy: { maxAttempts: 2, maxElapsedMs: 1000, delaysMs: [0], jitter: 0 },
  replayResend: { max: 1 },
}
const HOST_SETTINGS = {
  concurrencyLimit: 8,
  wakeCapacity: 64,
  scanBatchSize: 10,
  scanIntervalMs: 25,
}
const STAGE_SETTINGS = { maxRetainedAttempts: 64 }
const PUSH_LIMITS: ResultPushLimits = {
  maxConcurrentCalls: 4,
  maxRedeliveries: 2,
  maxCleanupSteps: 8,
  maxPendingAccountsPerTenant: 4,
  maxPendingAccounts: 8,
  maxCostMisses: 3,
  delaysMs: [1000, 5000, 30000],
}
const CONFIGURATION: ModelConfiguration = {
  outputBatchBytes: 1024,
  outputBatchDelayMs: 0,
  observerBufferBytes: 1024,
  observerCheckIntervalMs: 25,
  resultPageTargetBytes: 128,
  readIdleMs: 1000,
}
const LIVE_SETTINGS = {
  capacity: 64,
  deadlines: { openMs: 4000, closeMs: 4000, drainMs: 200, redeliverMs: 50 },
}
const CORE_LIMITS = {
  scanPageCalls: 2,
  resultPageParts: 2,
  resultPageTargetBytes: 1024,
  readIdleMs: 1000,
  unacknowledgedResults: 10,
}
const DOMAIN = 'shared'
const DIGEST = 'a'.repeat(64)
const WAIT_MS = 4000

const proof = (record: string, owner = 'host'): DurableEvidence => ({
  owner,
  record,
  revision: '1',
  digest: '1'.repeat(64),
})

const sha256 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')

const unavailable = (dependency: string, diagnostic: string): { failure: ModelFailure } => ({
  failure: { kind: 'unavailable', dependency, diagnostic },
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function until(check: () => boolean, label: string, waitMs = WAIT_MS): Promise<void> {
  const end = Date.now() + waitMs
  while (Date.now() < end) {
    if (check()) return
    await sleep(2)
  }
  throw new Error(`durable assembly: timed out waiting for ${label}`)
}

async function quiet(): Promise<void> {
  for (let n = 0; n < 5; n += 1) await sleep(5)
}

type SqlStorage = SqlModelCommandsOptions<unknown>['storage']
type TenantDomainLookup = SqlModelCommandsOptions<unknown>['domains']
type CommitRequest = Parameters<SqlStorage['commit']>[0]
type CommitResult = Awaited<ReturnType<SqlStorage['commit']>>
type Receipt = Extract<
  Awaited<ReturnType<SqlStorage['query']>>,
  { kind: 'committed' | 'rolled_back' }
>
type SqlIdentity = CommitRequest['identity']
type MigrationPort = Parameters<typeof modelMigration.up>[0]
type QueryRows = ReturnType<MigrationPort['execute']>
type SqlValue = Parameters<MigrationPort['execute']>[1][number]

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

type Domain = { readonly db: DatabaseSync; readonly receipts: Map<string, Receipt> }
const HANDLERS = new Map(
  [callHandler, pendingHandler, requestHandler].map(item => [item.handler, item]),
)
const keyOf = (identity: SqlIdentity) =>
  JSON.stringify([identity.scope, identity.operation, identity.operationKey])

function executeCommit(domain: Domain, request: CommitRequest): Receipt {
  const command = request.commands[0]
  if (command === undefined) throw new Error('no command')
  const head = {
    identity: request.identity,
    inputDigest: sha256({ identity: request.identity, commands: request.commands }),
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

function sqliteStorage(): SqlStorage {
  const domains = new Map<string, Domain>()
  const domainOf = (name: string): Domain => {
    const found = domains.get(name)
    if (found !== undefined) return found
    const db = new DatabaseSync(':memory:')
    modelMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    dispatchFactsMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    dispatchFactEffortMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    requestChunkMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    quotaMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    stagedPartMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    const domain = { db, receipts: new Map<string, Receipt>() }
    domains.set(name, domain)
    return domain
  }
  return {
    database: {},
    registerCombination: input => Promise.resolve({ kind: 'registered', registration: input }),
    commit(request): Promise<CommitResult> {
      const domain = domainOf(request.identity.transactionDomain)
      const key = keyOf(request.identity)
      const keeps = request.identity.recall !== 'never'
      const existing = keeps ? domain.receipts.get(key) : undefined
      if (existing !== undefined)
        return Promise.resolve(
          existing.inputDigest ===
            sha256({ identity: request.identity, commands: request.commands })
            ? { ...existing, recalled: true }
            : { kind: 'identity_conflict', identity: request.identity, existing },
        )
      const receipt = executeCommit(domain, request)
      if (keeps) domain.receipts.set(key, receipt)
      return Promise.resolve({ ...receipt, recalled: false })
    },
    query(identity) {
      if (identity.recall === 'never')
        return Promise.resolve({ kind: 'settled', identity, proofs: NOT_COMMITTED_PROOFS })
      const found = domainOf(identity.transactionDomain).receipts.get(keyOf(identity))
      return Promise.resolve(
        found ?? { kind: 'not_committed', identity, proofs: NOT_COMMITTED_PROOFS },
      )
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
}

function lookup(registered: readonly string[], domain: string): TenantDomainLookup {
  return {
    lookup: ({ tenant: text }) =>
      Promise.resolve(
        registered.includes(text)
          ? {
              kind: 'ready',
              domain: { scope: { kind: 'tenant', tenant: text }, transactionDomain: domain },
            }
          : { kind: 'unregistered' },
      ),
  }
}

type StorageFault = Readonly<{
  matches(request: CommitRequest): boolean
  effect: 'applied' | 'dropped' | 'refused'
}>

function factsOf(request: CommitRequest): Record<string, unknown> {
  const facts: unknown = request.commands[0]?.facts
  return typeof facts === 'object' && facts !== null ? { ...facts } : {}
}

function bindingMethodOf(request: CommitRequest): string | undefined {
  const binding: unknown = factsOf(request)['binding']
  if (typeof binding !== 'object' || binding === null) return undefined
  const method: unknown = Reflect.get(binding, 'method')
  return typeof method === 'string' ? method : undefined
}

function faultyStorage(inner: SqlStorage) {
  let fault: StorageFault | undefined
  const injected: { request: string; effect: StorageFault['effect'] }[] = []
  const storage: SqlStorage = {
    database: inner.database,
    registerCombination: input => inner.registerCombination(input),
    async commit(request) {
      const selected = fault
      if (selected === undefined || !selected.matches(request)) return inner.commit(request)
      fault = undefined
      injected.push({ request: request.identity.operation, effect: selected.effect })
      const { identity } = request
      if (selected.effect === 'refused')
        return { kind: 'rejected_before_accept', identity, reason: 'queue_full', diagnostic: null }
      if (selected.effect === 'applied') await inner.commit(request)
      return { kind: 'unknown', identity, diagnostic: null }
    },
    query: identity => inner.query(identity),
    read: request => inner.read(request),
  }
  return {
    storage,
    injected,
    arm(next: StorageFault) {
      fault = next
    },
  }
}

const ACTIONS: Record<ConformanceAction, CommandAction> = {
  inspect: 'inspect',
  dispatches: 'read-account',
  cancel: 'control',
  connect: 'observe',
  observe: 'observe',
  read: 'content',
  acknowledge: 'handoff',
}

function completionRecords() {
  type Completed = Readonly<{
    tenant: string
    call: ModelCallId
    result: string
    consumer: unknown
    proof: DurableEvidence
  }>
  const records = new Map<string, Completed>()
  return {
    finish(input: Omit<Completed, 'proof'> & Readonly<{ label: string }>): DurableEvidence {
      const record = sha256({
        tenant: input.tenant,
        call: input.call,
        result: input.result,
        consumer: input.consumer,
        label: input.label,
      })
      const proof: DurableEvidence = {
        owner: CONSUMER.owner,
        record,
        revision: '1',
        digest: record,
      }
      records.set(record, { ...input, proof })
      return { ...proof }
    },
    verify: ((input: Parameters<ModelCommandsEvidence['handoff']>[0]) => {
      if (input.evidence.kind !== 'processed')
        return { failure: { kind: 'handoff-invalid', reason: 'processed-only' } }
      const source = input.evidence.completion
      const record = records.get(source.record)
      return record !== undefined &&
        record.tenant === textOf(input.tenant) &&
        record.call === input.call &&
        record.result === input.result &&
        sha256(record.consumer) === sha256(input.consumer) &&
        sha256(record.proof) === sha256(source)
        ? { ok: { ...record.proof } }
        : { failure: { kind: 'handoff-invalid', reason: 'completion-record' } }
    }) satisfies ModelCommandsEvidence['handoff'],
  }
}

function coreOptions(
  denied: Set<CommandAction>,
  completions: ReturnType<typeof completionRecords>,
) {
  const authority: ModelCommandsAuthority<unknown> = {
    authorize: ({ access, action }) =>
      access.principal === PRINCIPAL && tenantEquals(TENANT, access.tenant) && !denied.has(action)
        ? { ok: { owner: 'identity', subject: PRINCIPAL.subject, revision: '1' } }
        : { failure: { kind: 'denied', action } },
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
    handoff: completions.verify,
    receive: i => ({
      ok: { window: i.window, batchDigest: i.batchDigest, paused: true, noPrefetch: true },
    }),
  }
  const source: ModelSendSource<unknown> = {
    profile: REQUEST.profile,
    supplier: SUPPLIER.adoption,
    provider: SUPPLIER.provider,
    model: SUPPLIER.model,
    official: true,
    current: () => ({ ok: { authorized: true } }),
  }
  return {
    core: {
      owners: [OWNER],
      authority,
      evidence: [evidence],
      clock: { now: () => new Date().toISOString() },
      limits: CORE_LIMITS,
    },
    source,
  }
}

type Backend = Readonly<{
  kind: 'durable-sql' | 'memory'
  description: string
  sqlProvider: string
  commands: ModelCommands<unknown>
  coordinator: SendCoordinator<unknown>
  faults: ReturnType<typeof faultyStorage> | null
  records?: ReturnType<typeof durableOptions>['options']
}>

function durableOptions(
  denied: Set<CommandAction>,
  completions: ReturnType<typeof completionRecords>,
) {
  const { core, source } = coreOptions(denied, completions)
  const faults = faultyStorage(sqliteStorage())
  const options = {
    ...core,
    storage: faults.storage,
    domains: lookup([textOf(TENANT), textOf(OTHER_TENANT)], DOMAIN),
    requestChunkBytes: 65536,
    combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
    send: { mirrorBytes: 1 << 24, sources: [source] },
  } satisfies SqlModelCommandsOptions<unknown>
  return { faults, options }
}

function durableBackend(
  denied: Set<CommandAction>,
  completions: ReturnType<typeof completionRecords>,
): Backend {
  const { faults, options } = durableOptions(denied, completions)
  const { commands, coordinator } = createSqlModelCommands<unknown>(options)
  if (coordinator === null)
    throw new Error('durable assembly: the SQL commands gave no coordinator')
  return {
    kind: 'durable-sql',
    description: '@omne-harness/model-storage-sql createSqlModelCommands (durable, SQL storage)',
    sqlProvider:
      'node:sqlite test provider (tests/support/durable-assembly.ts), in-memory database',
    commands,
    coordinator,
    faults,
    records: options,
  }
}

function memoryBackend(
  denied: Set<CommandAction>,
  completions: ReturnType<typeof completionRecords>,
): Backend {
  const { core, source } = coreOptions(denied, completions)
  const memory = createTestModelDependencies<unknown>({
    owners: core.owners,
    authority: core.authority,
    evidence: core.evidence,
    limits: core.limits,
    start: '2026-11-02T00:00:00.000Z',
    maxWaiters: 64,
    maxQueued: 64,
    sends: [],
    sending: {
      maxRetainedAttempts: STAGE_SETTINGS.maxRetainedAttempts,
      credentials: {
        layerOf: () => ({ failure: { kind: 'unavailable' } }),
        resolve: () => ({ failure: { kind: 'unavailable' } }),
      },
      sources: [source],
    },
  })
  return {
    kind: 'memory',
    description:
      '@omne-harness/model/testing createTestModelDependencies (in-memory, no durability)',
    sqlProvider: 'none',
    commands: memory.dependencies.commands,
    coordinator: memory.controls.send.coordinator,
    faults: null,
  }
}

const BACKEND: Backend['kind'] = 'durable-sql'

function backendOf(
  kind: Backend['kind'],
  denied: Set<CommandAction>,
  completions: ReturnType<typeof completionRecords>,
): Backend {
  return kind === 'durable-sql'
    ? durableBackend(denied, completions)
    : memoryBackend(denied, completions)
}

class Authority extends ModelHostAuthorityService<unknown> {
  readonly resolve = async (target: { tenant: TenantId; call: ModelCallId }) => ({
    ok: {
      principal: PRINCIPAL,
      tenant: target.tenant,
      call: target.call,
      instance: instanceOf(target.call),
      operation: op(`claim-${suffixOf(target.call)}`),
      continuity: proof(target.call),
    } satisfies ModelDriveInput<unknown>,
  })
}

class Clock extends ModelClockService {
  readonly now = () => new Date().toISOString()
  readonly waitUntil = (instant: string, signal: AbortSignal) =>
    new Promise<'elapsed' | 'cancelled'>(resolve => {
      const timer = setTimeout(
        () => resolve('elapsed'),
        Math.max(0, Date.parse(instant) - Date.now()),
      )
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        resolve('cancelled')
      })
    })
}

class Credential extends ModelCredentialService {
  readonly layerOf: CredentialPort['layerOf'] = () => ({ ok: { layer: 'official' } })
  readonly resolve: CredentialPort['resolve'] = () => ({
    ok: new Map([['apiKey', 'synthetic-credential']]),
  })
}

/** The side holding the devices of direct calls, as a service: the subject's handshake double. */
function handshakeServiceOver(port: ModelLiveHandshake) {
  return class Handshake extends ModelLiveHandshakeService {
    readonly offer = port.offer
    readonly answer = port.answer
    readonly notOpened = port.notOpened
    readonly ended = port.ended
  }
}

function commandsServiceOver(commands: ModelCommands<unknown>) {
  return class Commands extends ModelCommandsService<unknown> {
    declare readonly admit: ModelCommands<unknown>['admit']
    declare readonly recall: ModelCommands<unknown>['recall']
    declare readonly scanPending: ModelCommands<unknown>['scanPending']
    declare readonly loadRecovery: ModelCommands<unknown>['loadRecovery']
    declare readonly loadControl: ModelCommands<unknown>['loadControl']
    declare readonly loadOrigin: ModelCommands<unknown>['loadOrigin']
    declare readonly loadRequest: ModelCommands<unknown>['loadRequest']
    declare readonly claim: ModelCommands<unknown>['claim']
    declare readonly prepareDispatch: ModelCommands<unknown>['prepareDispatch']
    declare readonly recordMaterialization: ModelCommands<unknown>['recordMaterialization']
    declare readonly recordSend: ModelCommands<unknown>['recordSend']
    declare readonly openReceiveWindow: ModelCommands<unknown>['openReceiveWindow']
    declare readonly preserve: ModelCommands<unknown>['preserve']
    declare readonly recordLateFact: ModelCommands<unknown>['recordLateFact']
    declare readonly prepareRetry: ModelCommands<unknown>['prepareRetry']
    declare readonly decideRetry: ModelCommands<unknown>['decideRetry']
    declare readonly settle: ModelCommands<unknown>['settle']
    declare readonly control: ModelCommands<unknown>['control']
    declare readonly recordPropagation: ModelCommands<unknown>['recordPropagation']
    declare readonly acquireRead: ModelCommands<unknown>['acquireRead']
    declare readonly nextRead: ModelCommands<unknown>['nextRead']
    declare readonly endRead: ModelCommands<unknown>['endRead']
    declare readonly handoff: ModelCommands<unknown>['handoff']
    declare readonly abandon: ModelCommands<unknown>['abandon']
    declare readonly confirmAccount: ModelCommands<unknown>['confirmAccount']
    declare readonly advanceCleanup: ModelCommands<unknown>['advanceCleanup']
    declare readonly keepWarm: ModelCommands<unknown>['keepWarm']
    declare readonly releaseWarmth: ModelCommands<unknown>['releaseWarmth']
    declare readonly endKeepAlive: ModelCommands<unknown>['endKeepAlive']
    declare readonly query: ModelCommands<unknown>['query']
    declare readonly dispatches: ModelCommands<unknown>['dispatches']
    constructor(ctx: Context) {
      super(ctx)
      Object.assign(this, commands)
    }
  }
}

type Channel = {
  ready: ReturnType<typeof deferred<void>>
  acquired: ReturnType<typeof deferred<void>>
  starts: number
  push(facts: readonly TransportFact[]): void
  iterable: AsyncIterable<TransportFact>
}

function channels() {
  const made = new Map<ModelCallId, Channel>()
  let disposing = false
  function channel(call: ModelCallId): Channel {
    let value = made.get(call)
    if (value !== undefined) return value
    let waiter = deferred<void>()
    let done = false
    const queue: TransportFact[] = []
    const created: Channel = {
      ready: deferred<void>(),
      acquired: deferred<void>(),
      starts: 0,
      push(facts) {
        queue.push(...structuredClone(facts))
        waiter.resolve()
      },
      iterable: {
        [Symbol.asyncIterator]() {
          return {
            async next() {
              while (!done && queue.length === 0) await waiter.promise
              const fact = queue.shift()
              if (queue.length === 0) waiter = deferred<void>()
              if (fact?.kind === 'ended') done = true
              return fact
                ? { done: false as const, value: fact }
                : { done: true as const, value: undefined }
            },
            async return() {
              done = true
              waiter.resolve()
              return { done: true as const, value: undefined }
            },
          }
        },
      },
    }
    if (disposing) {
      created.ready.resolve()
      created.push([{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }])
    }
    value = created
    made.set(call, value)
    return value
  }
  return {
    channel,
    dispose() {
      disposing = true
      for (const stream of made.values()) {
        stream.ready.resolve()
        stream.push([{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }])
      }
    },
  }
}

function channelSendResources(
  channel: (call: ModelCallId) => Channel,
  lives: ReturnType<typeof liveUpstreams>,
): PiSendResources<unknown> {
  return {
    materialization: { prove: () => unavailable('model-materialization', 'scripted-transport') },
    receive: { prove: () => unavailable('model-receive-evidence', 'scripted-transport') },
    async acquire(demand) {
      const receipt = {
        supplier: demand.supplier.adoption,
        representation: requestRepresentation(demand.request),
        payloadDigest: DIGEST,
      }
      if (demand.request.kind === 'live')
        return { ok: liveResource(lives.of(demand.call), receipt) }
      const stream = channel(demand.call)
      stream.acquired.resolve()
      await stream.ready.promise
      const script = createScriptedTransport({
        receipt,
        facts: [],
        ending: { kind: 'terminated', termination: { kind: 'completed', reason: 'stop' } },
        rejection: null,
      })
      return {
        ok: {
          transport: script.transport,
          openWithCredential() {
            throw new Error('a chat channel has no live binding')
          },
          startWithCredential() {
            stream.starts += 1
            return stream.iterable
          },
          release: async () => {},
        },
      }
    },
    close: async () => {},
  }
}

function resultFacts(parts: readonly ResultPart[]): TransportFact[] {
  return parts.flatMap((part, position): TransportFact[] => {
    const index = String(position)
    if (part.kind === 'partial')
      return [
        { kind: 'block-open', index, mode: 'replace', ...growingContentOf(part) },
        { kind: 'block-replace', index, value: part.value },
        ...part.trims.map(trim => ({ kind: 'trim' as const, index, ...trim })),
      ]
    const block = part.block
    if (block.kind === 'image' || block.kind === 'file')
      return [{ kind: 'block-seal', index, block }]
    const content: GrowingContent =
      block.kind === 'tool_call'
        ? { content: 'tool-arguments', tool: block.name }
        : {
            content:
              block.kind === 'text' ? 'text' : block.kind === 'thinking' ? 'thinking' : 'voice',
          }
    const value =
      block.kind === 'tool_call'
        ? JSON.stringify(block.arguments)
        : 'text' in block
          ? block.text
          : 'inline' in block
            ? block.inline
            : ''
    return [
      { kind: 'block-open', index, mode: 'replace', ...content },
      { kind: 'block-replace', index, value },
      ...part.trims.map(trim => ({ kind: 'trim' as const, index, ...trim })),
      { kind: 'block-seal', index, block },
    ]
  })
}

function instrumentedHost(
  host: ModelInstanceHost<unknown>,
  drives: Drives,
  blockedAt: (call: ModelCallId) => Promise<void>,
) {
  const publications = new Map<ModelCallId, Publication>()
  const placed = new Map<ModelCallId, ReturnType<typeof deferred<void>>>()
  const cut = new Set<ModelCallId>()
  let directoryDown = false
  const placing = (call: ModelCallId) => {
    let value = placed.get(call)
    if (value === undefined) {
      value = deferred<void>()
      placed.set(call, value)
    }
    return value
  }
  const instances: ModelInstanceHost<unknown> = {
    async schedule(input) {
      const first = !placed.has(input.call)
      const settled = placing(input.call)
      const result = await host.schedule(input)
      if ('failure' in result || !first) return result
      await Promise.race([
        Promise.all([settled.promise, blockedAt(input.call)]),
        drives.ended(input.call),
        sleep(WAIT_MS),
      ])
      return result
    },
    async publish(execution, handle: ModelHandle<unknown>) {
      const result = await host.publish(execution, handle)
      if ('ok' in result) {
        publications.set(execution.call, result.ok)
        placing(execution.call).resolve()
      }
      return result
    },
    withdraw: publication => host.withdraw(publication),
    directory: {
      async connect(access) {
        if (directoryDown) return unavailable('model-instance-directory', 'offline')
        if (cut.has(access.call)) return unavailable('model-instance-directory', 'route-cut')
        return host.directory.connect(access)
      },
    },
  }
  return {
    instances,
    publications,
    cut,
    failDirectory() {
      directoryDown = true
    },
  }
}

type Drives = ReturnType<typeof driveLog>

function driveLog() {
  const results = new Map<ModelCallId, Awaited<ReturnType<ModelDriver<unknown>['drive']>>>()
  const ends = new Map<ModelCallId, ReturnType<typeof deferred<void>>>()
  const running: Promise<unknown>[] = []
  const endOf = (call: ModelCallId) => {
    let value = ends.get(call)
    if (value === undefined) {
      value = deferred<void>()
      ends.set(call, value)
    }
    return value
  }
  return {
    results,
    ended: (call: ModelCallId) => endOf(call).promise,
    wrap(driver: ModelDriver<unknown>): ModelDriver<unknown> {
      return {
        drive: (input, signal) => {
          const outcome = driver.drive(input, signal).then(value => {
            results.set(input.call, value)
            endOf(input.call).resolve()
            return value
          })
          running.push(outcome.catch(() => undefined))
          return outcome
        },
      }
    },
    settle: () => Promise.all(running),
  }
}

const RETRY: ModelRetryPolicy<unknown> = {
  inspect: async () => unavailable('model-retry-policy', 'no-plan'),
  decide: async () => unavailable('model-retry-policy', 'no-plan'),
}

export type AssemblyFacts = Readonly<{
  modelCommands: string
  commandsKind: Backend['kind']
  sqlProvider: string
  cordis: string
  plugins: readonly string[]
  transport: string
  network: string
  runtimeFactory: 'legacy' | 'configured'
  runtimeConstructions: number
  instrumentation: string
  materializationReader: string
}>

function cordisVersion(): string {
  const text = readFileSync(
    new URL('../../node_modules/@deepseek-ai/cordis/package.json', import.meta.url),
    'utf8',
  )
  const parsed: unknown = JSON.parse(text)
  const version =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'version') : null
  return typeof version === 'string' ? version : 'unknown'
}

const PLUGIN_NAMES = [
  'ModelRuntimeLocalPlugin (createModelRuntimeLocalPlugin: host, runtime facade, result push)',
  'ModelSendStagePlugin (sendStagePluginOver assembleOver: modelSendBoundary)',
  'ModelCommandsService test class over the backend commands',
  'ModelHostAuthorityService test class',
  'ModelClockService test class',
  'ModelCredentialService test class (synthetic factory value)',
]

function assemblyFacts(
  backend: Backend,
  configured: boolean,
  constructions: number,
): AssemblyFacts {
  return {
    modelCommands: backend.description,
    commandsKind: backend.kind,
    sqlProvider: backend.sqlProvider,
    cordis: cordisVersion(),
    plugins: configured
      ? [
          'ConfiguredModelRuntimeLocalPlugin (createConfiguredModelRuntimeLocalPlugin)',
          'SqlModelRecordsPlugin (createSqlModelRecordsPlugin)',
          ...PLUGIN_NAMES.filter(
            name =>
              !name.startsWith('ModelRuntimeLocalPlugin') &&
              !name.startsWith('ModelCommandsService'),
          ),
        ]
      : PLUGIN_NAMES,
    runtimeFactory: configured ? 'configured' : 'legacy',
    runtimeConstructions: constructions,
    instrumentation: configured
      ? 'Vitest module wrapper calls actual createModelRuntime; decorates instances, driver and preserve; captures the real send child Fiber'
      : 'provider callback decorates instances and driver; preserves are counted at the commands port',
    materializationReader:
      'unavailable stand-in; the scripted transport does not materialize pi request bytes',
    transport:
      '@omne-harness/model-contract/testing createScriptedTransport behind a per-call channel',
    network: 'closable stand-in that opens nothing',
  }
}

export type DurableSubject = ConformanceSubject<unknown> &
  Readonly<{ facts: AssemblyFacts; injected: readonly { request: string; effect: string }[] }>

export async function durableSubject(
  record: (event: unknown) => void = () => {},
  options: Readonly<{ configured?: boolean; beforeRuntime?(): Promise<void> }> = {},
): Promise<DurableSubject> {
  const denied = new Set<CommandAction>()
  const completions = completionRecords()
  let backend = backendOf(BACKEND, denied, completions)
  const configured = options.configured === true
  let constructions = 0
  const upstream = channels()
  const lives = liveUpstreams()
  const handshake = createHandshakeDouble()
  const drives = driveLog()
  const preserved = new Map<ModelCallId, number>()

  let commands: ModelCommands<unknown> = {
    ...backend.commands,
    preserve: async input => {
      const result = await backend.commands.preserve(input)
      if ('ok' in result)
        preserved.set(input.call, (preserved.get(input.call) ?? 0) + input.facts.length)
      return result
    },
  }

  const root = new Context()
  root.logger.exporter({ colors: 0, levels: { default: 2 }, export: () => {} })
  const network = { close: async () => {} }
  const factories: AssemblyFactories<unknown, typeof network> = {
    createNetwork: () => network,
    createSendResources: () => channelSendResources(upstream.channel, lives),
  }
  const stageOver = (coordinator: SendCoordinator<unknown>) =>
    sendStagePluginOver({
      options: {
        clock: { now: () => new Date().toISOString() },
        coordinator,
        materialization: {
          maxRecords: STAGE_SETTINGS.maxRetainedAttempts,
          execution: () => ({ ok: { owner: 'host', subject: 'channel', revision: '1' } }),
        },
        families: FAMILIES,
        network: { maxConnections: 2, idleConnectionTimeoutMs: 1_000 },
        routes: {
          'test.invalid': {
            endpoints: {
              'chat-completions': {
                url: 'https://test.invalid/v1/chat/completions',
                endMarker: '[DONE]',
              },
            },
            accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
            auth: { kind: 'bearer', item: 'apiKey' },
          },
        },
        transportLimits: TRANSPORT_LIMITS,
        preparation: { maxCitedCalls: 8, supplierOf: factorySupplier<unknown>() },
      },
      assemble: config => assembleOver({ config, factories }),
    })
  const send: ModelSendBoundary<unknown> = {
    send: (demand, signal) => root.modelSendBoundary.send(demand, signal),
  }
  let hostControl: ReturnType<typeof instrumentedHost> | undefined
  let provider: ModelRuntimeProvider<unknown> | undefined
  let dependencies: Parameters<typeof createModelRuntime<unknown>>[0] | undefined
  const LegacyPlugin = createModelRuntimeLocalPlugin({
    provider: given => {
      hostControl = instrumentedHost(
        given.host,
        drives,
        call => upstream.channel(call).acquired.promise,
      )
      dependencies = {
        commands: given.commands,
        send,
        retry: RETRY,
        instances: hostControl.instances,
        clock: given.clock,
        live: { events: given.liveEvents, ...LIVE_SETTINGS, handshake: () => handshake },
      }
      constructions += 1
      provider = createModelRuntime(dependencies, CONFIGURATION)
      return {
        driver: drives.wrap(provider.driver),
        runtime: provider.runtime,
        quiesce: () => provider!.quiesce(),
      }
    },
    qualifyObservation: async access => coreAuthorize(denied, access),
    results: { ledger: createMemoryResultPushLedger(), limits: PUSH_LIMITS },
  })

  const fibers: Fiber[] = []
  fibers.push(
    root.plugin(Authority),
    root.plugin(Clock),
    root.plugin(Credential),
    root.plugin(handshakeServiceOver(handshake)),
  )
  for (const fiber of fibers) await fiber
  let stage: Fiber | undefined
  const stageReady = deferred<Fiber>()
  if (configured) {
    const records = backend.records
    if (records === undefined) throw new Error('configured assembly requires SQL records')
    const Records = createSqlModelRecordsPlugin({
      inject: [],
      resolve: () => ({
        storage: records.storage,
        domains: records.domains,
        authority: records.authority,
        evidence: records.evidence,
        clock: records.clock,
        manifestDigest: DIGEST,
        sources: records.send.sources,
      }),
      sendStage(coordinator) {
        return {
          plugin: {
            name: 'fixture-capture-send-child',
            apply(child: Context) {
              stage = child.plugin(stageOver(coordinator), STAGE_SETTINGS)
              stageReady.resolve(stage)
            },
          },
          config: {},
        }
      },
    })
    const recordsFiber = root.plugin(Records, {
      owners: records.owners,
      limits: records.limits,
      requestChunkBytes: records.requestChunkBytes,
      combinationVersion: records.combination.combinationVersion,
      send: { mirrorBytes: records.send.mirrorBytes, maxClaims: 64 },
    })
    fibers.push(recordsFiber)
    await recordsFiber
    stage = await stageReady.promise
    await stage
    commands = root.modelCommands
    backend = {
      ...backend,
      commands,
      description:
        '@omne-harness/model-storage-sql createSqlModelRecordsPlugin (real records factory)',
    }
    captures.set(send, (actual, given, configuration) => {
      constructions += 1
      hostControl = instrumentedHost(
        given.instances,
        drives,
        call => upstream.channel(call).acquired.promise,
      )
      dependencies = {
        ...given,
        instances: hostControl.instances,
        commands: {
          ...given.commands,
          preserve: async input => {
            const result = await given.commands.preserve(input)
            if ('ok' in result)
              preserved.set(input.call, (preserved.get(input.call) ?? 0) + input.facts.length)
            return result
          },
        },
      }
      provider = actual(dependencies, configuration)
      return { ...provider, driver: drives.wrap(provider.driver) }
    })
  } else {
    const commandsFiber = root.plugin(commandsServiceOver(commands))
    fibers.push(commandsFiber)
    await commandsFiber
    stage = root.plugin(stageOver(backend.coordinator), STAGE_SETTINGS)
  }
  if (stage === undefined) throw new Error('durable assembly: no send child')
  const sendChild = stage
  await sendChild
  await options.beforeRuntime?.()
  const host = configured
    ? root.plugin(
        createConfiguredModelRuntimeLocalPlugin({
          send,
          qualifyObservation: async access => coreAuthorize(denied, access),
          ledger: createMemoryResultPushLedger(),
          releaseExecution: async () => {
            await sendChild.dispose()
          },
        }),
        {
          host: HOST_SETTINGS,
          runtime: CONFIGURATION,
          results: PUSH_LIMITS,
          retry: RETRY_SETTINGS,
          live: LIVE_SETTINGS,
        },
      )
    : root.plugin(LegacyPlugin, HOST_SETTINGS)
  try {
    await host
  } finally {
    captures.delete(send)
  }
  if (hostControl === undefined || provider === undefined || dependencies === undefined) {
    await host.dispose()
    await sendChild.dispose()
    for (const fiber of fibers.reverse()) await fiber.dispose()
    throw new Error('durable assembly: the plugin did not build the provider')
  }
  const control = hostControl
  const built = provider
  const deps = dependencies
  const runtime: ModelRuntime<unknown> = root.modelRuntime

  const access = (call: ModelCallId) => ({ principal: PRINCIPAL, tenant: TENANT, call })
  const recovery = async (call: ModelCallId) => unbox(await commands.loadRecovery(access(call)))
  const startedCount = async (call: ModelCallId) =>
    unbox(await commands.dispatches(access(call))).filter(item => item.send === 'started').length

  const advanceCleanup: NonNullable<ConformanceHooks<unknown>['advanceCleanup']> = async input => {
    const current = await recovery(input.call)
    if (!current.execution) throw new Error('durable assembly: missing cleanup execution')
    const result = unbox(
      await commands.advanceCleanup({
        ...current.execution,
        operation: op(`cleanup-${randomUUID()}`),
      }),
    )
    record({ hook: 'advanceCleanup', input, result })
  }

  const scripted = createScriptedTransport({
    receipt: {
      supplier: SUPPLIER.adoption,
      representation: REQUEST.representation,
      payloadDigest: DIGEST,
    },
    facts: [],
    ending: { kind: 'terminated', termination: { kind: 'completed', reason: 'stop' } },
    rejection: null,
  })
  let sends = 0
  const countedTransport: ModelTransport = {
    async prepare(request, supplier, dispatch) {
      const prepared = await scripted.transport.prepare(request, supplier, dispatch)
      if ('failure' in prepared) return prepared
      return {
        ok: {
          close: () => prepared.ok.close(),
          async materialize(signal) {
            const materialized = await prepared.ok.materialize(signal)
            if ('failure' in materialized || !('start' in materialized.ok)) return materialized
            const chat = materialized.ok
            return {
              ok: {
                ...chat,
                start(signal) {
                  const stream = chat.start(signal)
                  sends += 1
                  return stream
                },
              },
            }
          },
        },
      }
    },
  }

  const tenantText = textOf(TENANT)
  const hooks: ConformanceHooks<unknown> = {
    failNextWrite: async input => {
      const faults = backend.faults
      if (faults === null) return
      const target = textOf(input.tenant)
      faults.arm({
        effect: input.effect,
        matches: request =>
          request.identity.scope.kind === 'tenant' &&
          request.identity.scope.tenant === target &&
          request.identity.operation === input.operation,
      })
      record({ hook: 'failNextWrite', input })
    },
    startRun: async input => {
      const stream = upstream.channel(input.call)
      stream.ready.resolve()
      await until(
        () => stream.starts >= 1 || drives.results.has(input.call),
        `the start of ${input.call}`,
      )
      if (drives.results.has(input.call) && stream.starts === 0)
        throw new Error(
          `durable assembly: the drive of ${input.call} ended before the send started: ${JSON.stringify(drives.results.get(input.call))}`,
        )
      let started = 0
      const end = Date.now() + WAIT_MS
      while (Date.now() < end) {
        started = await startedCount(input.call)
        if (started > 0) break
        await sleep(2)
      }
      if (started === 0) throw new Error(`durable assembly: ${input.call} shows no started send`)
      record({ hook: 'startRun', input })
    },
    showFacts: async input => {
      const before = preserved.get(input.call) ?? 0
      upstream.channel(input.call).push(input.facts)
      await until(
        () =>
          (preserved.get(input.call) ?? 0) >= before + input.facts.length ||
          drives.results.has(input.call),
        `the preservation of ${input.facts.length} facts of ${input.call}`,
      )
      await quiet()
      record({ hook: 'showFacts', input: { call: input.call, facts: input.facts.length } })
    },
    settleCall: async input => {
      const current = await recovery(input.call)
      if (current.state.phase === 'settled') return
      const termination =
        input.termination.kind === 'interrupted'
          ? ({ kind: 'interrupted', stop: 'confirmed' } as const)
          : input.termination
      upstream
        .channel(input.call)
        .push([...resultFacts(input.parts), { kind: 'ended', termination }])
      await until(() => drives.results.has(input.call), `the end of the drive of ${input.call}`)
      const outcome = drives.results.get(input.call)
      if (outcome !== undefined && 'failure' in outcome)
        throw new Error(
          `durable assembly: the driver refused the settlement: ${JSON.stringify(outcome.failure)}`,
        )
      record({ hook: 'settleCall', input: { call: input.call, termination: input.termination } })
    },
    provideEvidence: async input => {
      const current = await recovery(input.call)
      if (current.state.phase !== 'settled')
        throw new Error('durable assembly: completion before settlement')
      const evidence = completions.finish({
        tenant: tenantText,
        call: input.call,
        result: current.state.settlement.version,
        consumer: current.state.consumer,
        label: input.label,
      })
      record({ hook: 'provideEvidence', input, evidence })
      return evidence
    },
    advanceCleanup,
    blockCleanup: async input => {
      const faults = backend.faults
      if (faults === null) throw new Error('durable assembly: no storage faults for this backend')
      faults.arm({
        effect: 'refused',
        matches: request =>
          request.identity.scope.kind === 'tenant' &&
          request.identity.scope.tenant === tenantText &&
          factsOf(request)['call'] === input.call &&
          bindingMethodOf(request) === 'advanceCleanup',
      })
      const current = await recovery(input.call)
      if (!current.execution) throw new Error('durable assembly: missing cleanup execution')
      const result = await commands.advanceCleanup({
        ...current.execution,
        operation: op(`blocked-cleanup-${randomUUID()}`),
      })
      if ('ok' in result)
        throw new Error('durable assembly: the cleanup was not blocked by the storage')
      record({ hook: 'blockCleanup', input, result })
    },
    withdrawInstance: async input => {
      const publication = control.publications.get(input.call)
      if (publication === undefined) throw new Error('durable assembly: missing publication')
      unbox(await deps.instances.withdraw(publication))
    },
    replaceInstance: async input => {
      const successor = createModelRuntime(deps, CONFIGURATION)
      const result = await successor.driver.drive(
        {
          principal: PRINCIPAL,
          tenant: TENANT,
          call: input.call,
          operation: op(`replacement-${suffixOf(input.call)}`),
          instance: input.instance,
          continuity: proof(input.call),
        },
        new AbortController().signal,
      )
      record({ hook: 'replaceInstance', input, result })
    },
    disconnectObservers: async input => {
      control.cut.add(input.call)
    },
    revokeAccess: async input => {
      if (input.action === 'all') for (const action of Object.values(ACTIONS)) denied.add(action)
      else denied.add(ACTIONS[input.action])
      record({
        hook: 'revokeAccess',
        input: { call: input.call, action: input.action },
        denied: [...denied],
      })
    },
    failDirectory: async () => {
      control.failDirectory()
    },
  }

  return {
    provider: {
      runtime,
      quiesce: () => built.quiesce(),
    },
    principal: PRINCIPAL,
    tenant: TENANT,
    otherTenant: OTHER_TENANT,
    request: REQUEST,
    consumer: CONSUMER,
    transport: {
      transport: countedTransport,
      sends: () => sends,
      request: REQUEST,
      supplier: SUPPLIER,
    },
    hooks,
    live: liveSubjectPart({
      runtime,
      principal: PRINCIPAL,
      tenant: TENANT,
      consumer: CONSUMER,
      request: liveRequestOf(REQUEST),
      upstreams: lives,
      process: built,
      successor: () => createModelRuntime(deps, CONFIGURATION),
      settled: async call => (await recovery(call)).state.phase === 'settled',
      handshake,
      callOf,
      operationOf: op,
      async until(check, label) {
        const end = Date.now() + WAIT_MS
        while (!(await check())) {
          if (Date.now() > end) throw new Error(`durable assembly: waited too long for ${label}`)
          await sleep(2)
        }
      },
    }),
    facts: assemblyFacts(backend, configured, constructions),
    injected: backend.faults?.injected ?? [],
    async dispose() {
      upstream.dispose()
      lives.dispose()
      await Promise.race([drives.settle(), sleep(WAIT_MS)])
      await host.dispose()
      await sendChild.dispose()
      for (const fiber of fibers.reverse()) await fiber.dispose()
    },
  }
}

function coreAuthorize(
  denied: Set<CommandAction>,
  access: Readonly<{ principal: unknown; tenant: TenantId; call: ModelCallId }>,
): { ok: undefined } | { failure: ModelFailure } {
  const allowed =
    access.principal === PRINCIPAL && tenantEquals(TENANT, access.tenant) && !denied.has('observe')
  return allowed ? { ok: undefined } : { failure: { kind: 'denied', action: 'observe' } }
}
