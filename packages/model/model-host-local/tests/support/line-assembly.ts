import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
  createModelProfiles,
  createModelRuntime,
  type ModelConfiguration,
} from '@omne-harness/model'
import { testLiveHosting } from '@omne-harness/model/testing'
import type { ModelCommandsCoreOptions, ModelSendSource } from '@omne-harness/model/commands'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  type Adoption,
  type ModalityRequirement,
  chatNeedOf,
  type ModelCallId,
  type ModelDelivery,
  type ModelFailure,
  type ModelProfile,
  type ModelResultReceiver,
  type ModelSavedReceipt,
  type ResultPart,
} from '@omne-harness/model-contract'
import {
  type ModelCommands,
  type ModelDriveInput,
  type ModelProfiles,
  type ModelRetryPolicy,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import {
  ModelClockService,
  ModelCommandsService,
  ModelHostAuthorityService,
  ModelProfilesService,
  modelCredentialKey,
  modelPreferencesKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import {
  callCustodyMigration,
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
import {
  createMemoryResultPushLedger,
  createModelRequestPreparationPlugin,
  createModelRuntimeLocalPlugin,
  createModelSendStagePlugin,
  type ResultPushLimits,
} from '../../src/cordis.ts'
import { createOfficialProfileSource } from '../../src/profile-source.ts'
import { vaultCredentialPlugin } from './credentials.ts'
import { LAB_OPENAI, labProfiles } from './lab.ts'
import { FAMILIES, PLACEHOLDER, TRANSPORT_LIMITS, decoded, gatewayEndpoints } from './local-host.ts'
import { factorySupplier } from './profiles.ts'
import type { RequestDisclosure } from '@omne-harness/model-host-local'

type Principal = Readonly<{ subject: string }>
type Storage = SqlModelCommandsOptions<Principal>['storage']
type CommitRequest = Parameters<Storage['commit']>[0]
type CommitResult = Awaited<ReturnType<Storage['commit']>>
type Receipt = Extract<Awaited<ReturnType<Storage['query']>>, { kind: 'committed' | 'rolled_back' }>
type SqlIdentity = CommitRequest['identity']
type ReadPort = Parameters<typeof modelMigration.up>[0]
type QueryRows = ReturnType<ReadPort['execute']>
type SqlValue = Parameters<ReadPort['execute']>[1][number]

export const CONSUMER = 'line-e2e-consumer'
export const HOST_OWNER = 'line-e2e-host'
export const ADOPTION: Adoption = {
  owner: 'model-host-local-tests',
  name: 'line-e2e',
  revision: '1',
  digest: '0'.repeat(64),
}
export const ROUTE = LAB_OPENAI.route.model
export const REQUIRED: ModalityRequirement = {
  modalities: ['text'],
  source: { owner: HOST_OWNER, record: 'required', revision: '1', digest: '1'.repeat(64) },
}
// Every fact is saved before the next one is read, so the content before a cancel is confirmed.
const CONFIGURATION: ModelConfiguration = {
  outputBatchBytes: 1,
  outputBatchDelayMs: 0,
  observerBufferBytes: 4096,
  observerCheckIntervalMs: 25,
  resultPageTargetBytes: 4096,
  readIdleMs: 1000,
}
const HOST_SETTINGS = {
  concurrencyLimit: 4,
  scanBatchSize: 10,
  delaysMs: [25],
}
const PUSH_LIMITS: ResultPushLimits = {
  maxConcurrentCalls: 4,
  maxRedeliveries: 2,
  maxCleanupSteps: 8,
  maxPendingAccountsPerTenant: 4,
  costLookupAfterMs: [0, 0, 0],
  delaysMs: [1000, 5000, 30000],
}
const DOMAIN = 'line'

// The factory profiles of the lab records, served from the same source the official profiles plugin
// serves the product ones from: the line resolves a route no product record holds.
class LabProfilesPlugin extends ModelProfilesService<unknown> {
  readonly list: ModelProfiles<unknown>['list']
  readonly resolve: ModelProfiles<unknown>['resolve']

  constructor(ctx: Context) {
    super(ctx)
    const profiles = createModelProfiles(
      createOfficialProfileSource(
        {
          definitions: labProfiles({ retryPolicy: ADOPTION, compactionTriggerPercent: '80' }),
          updatedAt: '2026-11-02T00:00:00Z',
        },
        () => ctx.get(modelCredentialKey, false),
        () => ctx.get(modelPreferencesKey, false),
      ),
    )
    this.list = input => profiles.list(input)
    this.resolve = input => profiles.resolve(input)
  }
}

export const PRINCIPAL: Principal = Object.freeze({ subject: 'line-e2e' })
export const TENANT: TenantId = (() => {
  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
  if (!account.ok || !organization.ok) throw new Error('fixture tenant')
  return tenant(organization.value, account.value)
})()
export const ACCESS = { principal: PRINCIPAL, tenant: TENANT }
export const callOf = (name: string): ModelCallId => decoded(decodeModelCallId(`mcall_${name}`))
export const op = (name: string) => decoded(decodeModelOperationId(`mop_${name}`))
const instanceOf = (name: string) => decoded(decodeModelInstanceId(`minst_${name}`))
const nameOf = (call: ModelCallId) => call.slice('mcall_'.length)

export function tenantText(scope: TenantId): string {
  const text = tenantCodec.encode(scope)
  if (!text.ok) throw new Error('fixture tenant does not encode')
  return text.value
}

type Participant = Readonly<{
  execute(facts: unknown, port: unknown): unknown
}>

function isParticipant(value: unknown): value is Participant {
  return (
    typeof value === 'object' &&
    value !== null &&
    'execute' in value &&
    typeof value.execute === 'function'
  )
}

async function loadParticipant(): Promise<Participant> {
  const url = new URL(
    '../../node_modules/@omne-harness/model-storage-sql/dist/commit.js',
    import.meta.url,
  )
  const loaded: unknown = await import(url.href)
  const module: unknown = Reflect.get(Object(loaded), 'default')
  if (!isParticipant(module)) throw new Error('model-storage-sql: commit.js has no participant')
  return module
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

const HANDLERS = new Map(
  [callHandler, pendingHandler, requestHandler].map(item => [item.handler, item]),
)
const keyOf = (identity: SqlIdentity) =>
  JSON.stringify([identity.scope, identity.operation, identity.operationKey])
const digestOf = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')
export const MAX_COMMAND_BYTES = 1 << 20
const NOT_COMMITTED_PROOFS = {
  writerGenerationExcluded: true,
  oldTransactionTerminated: true,
  databaseRecoveryFinished: true,
  authoritativeReadSucceeded: true,
  operationNotQueued: true,
} as const

function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  const port: ReadPort = { execute: (sql, params) => rowsOf(db, sql, params) }
  if (modelMigration.verify(port).kind !== 'verified') modelMigration.up(port)
  if (dispatchFactsMigration.verify(port).kind !== 'verified') dispatchFactsMigration.up(port)
  if (dispatchFactEffortMigration.verify(port).kind !== 'verified')
    dispatchFactEffortMigration.up(port)
  if (requestChunkMigration.verify(port).kind !== 'verified') requestChunkMigration.up(port)
  if (quotaMigration.verify(port).kind !== 'verified') quotaMigration.up(port)
  if (callCustodyMigration.verify(port).kind !== 'verified') callCustodyMigration.up(port)
  if (stagedPartMigration.verify(port).kind !== 'verified') stagedPartMigration.up(port)
  db.exec('CREATE TABLE IF NOT EXISTS e2e_receipt (key TEXT PRIMARY KEY, receipt TEXT NOT NULL)')
  return db
}

export type FileStorage = Readonly<{
  storage: Storage
  file: string
  reopen(): void
  close(): void
}>

export async function openFileStorage(file: string): Promise<FileStorage> {
  const participant = await loadParticipant()
  let db = openDatabase(file)
  const receiptOf = (key: string): Receipt | undefined => {
    const [row] = rowsOf(db, 'SELECT receipt FROM e2e_receipt WHERE key = ?', [key]).rows
    const text = row?.[0]
    return typeof text === 'string' ? (JSON.parse(text) as Receipt) : undefined
  }
  const saveReceipt = (key: string, receipt: Receipt) =>
    rowsOf(db, 'INSERT INTO e2e_receipt (key, receipt) VALUES (?, ?)', [
      key,
      JSON.stringify(receipt),
    ])
  function executeCommit(request: CommitRequest): Receipt {
    const command = request.commands[0]
    if (command === undefined) throw new Error('no command')
    const head = {
      identity: request.identity,
      inputDigest: digestOf(request.commands),
      combinationVersion: request.combinationVersion,
      manifestDigest: request.manifestDigest,
    }
    const key = keyOf(request.identity)
    const keeps = request.identity.recall !== 'never'
    db.exec('BEGIN IMMEDIATE')
    const port = {
      execute: (sql: string, params: readonly SqlValue[]) => rowsOf(db, sql, params),
      requireFact: () => null,
      provideFact: () => undefined,
    }
    let reply: unknown
    try {
      reply = participant.execute(structuredClone(command.facts), port)
    } catch (error) {
      reply = { kind: 'failed', diagnostic: String(error) }
    }
    const kind: unknown = Reflect.get(Object(reply), 'kind')
    const entry = { participant: command.participant, protocol: '1' }
    if (kind === 'participated') {
      const receipt = { kind: 'committed', ...head, responses: [{ ...entry, reply }] } as Receipt
      if (keeps) saveReceipt(key, receipt)
      db.exec('COMMIT')
      return receipt
    }
    db.exec('ROLLBACK')
    const stopping =
      kind === 'failed'
        ? {
            kind: 'failed',
            category: 'participant_reported',
            diagnostic: Reflect.get(Object(reply), 'diagnostic'),
          }
        : reply
    const receipt = {
      kind: 'rolled_back',
      ...head,
      responses: [{ ...entry, reply: stopping }],
    } as Receipt
    if (keeps) saveReceipt(key, receipt)
    return receipt
  }
  const storage: Storage = {
    database: {},
    registerCombination: input => Promise.resolve({ kind: 'registered', registration: input }),
    commit(request) {
      const key = keyOf(request.identity)
      const existing = request.identity.recall === 'never' ? undefined : receiptOf(key)
      if (existing !== undefined)
        return Promise.resolve(
          existing.inputDigest === digestOf(request.commands)
            ? { ...existing, recalled: true }
            : { kind: 'identity_conflict', identity: request.identity, existing },
        )
      if (
        request.commands.some(
          command => Buffer.byteLength(JSON.stringify(command), 'utf8') > MAX_COMMAND_BYTES,
        )
      )
        return Promise.resolve({
          kind: 'rejected_before_accept',
          identity: request.identity,
          reason: 'command_limit',
          diagnostic: null,
        } as CommitResult)
      return Promise.resolve({ ...executeCommit(request), recalled: false })
    },
    query(identity) {
      if (identity.recall === 'never')
        return Promise.resolve({ kind: 'settled', identity, proofs: NOT_COMMITTED_PROOFS })
      const found = receiptOf(keyOf(identity))
      return Promise.resolve(
        found ?? { kind: 'not_committed', identity, proofs: NOT_COMMITTED_PROOFS },
      )
    },
    read(request) {
      const handler = HANDLERS.get(request.handler)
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
    file,
    reopen() {
      db.close()
      db = openDatabase(file)
    },
    close() {
      db.close()
    },
  }
}

function unavailable(): { failure: ModelFailure } {
  return { failure: { kind: 'unavailable', dependency: HOST_OWNER, diagnostic: 'not-supplied' } }
}

function coreOptions(): ModelCommandsCoreOptions<Principal> {
  return {
    owners: [{ consumerOwner: CONSUMER, work: { kind: 'exempt' }, evidence: ADOPTION }],
    authority: {
      authorize: ({ access, action }) =>
        access.principal === PRINCIPAL && tenantEquals(access.tenant, TENANT)
          ? { ok: { owner: 'line-e2e-identity', subject: PRINCIPAL.subject, revision: '1' } }
          : { failure: { kind: 'denied', action } },
      execution: given =>
        tenantEquals(given.tenant, TENANT)
          ? { ok: { owner: HOST_OWNER, subject: 'local-channel', revision: '1' } }
          : { failure: { kind: 'denied', action: 'execution-channel' } },
    },
    evidence: [
      {
        adoption: ADOPTION,
        continuity: given =>
          given.source.owner === HOST_OWNER && given.source.record === given.call
            ? { ok: structuredClone(given.source) }
            : unavailable(),
        materialization: given => ({
          ok: {
            owner: HOST_OWNER,
            record: `${given.call}/${given.dispatch}`,
            revision: '1',
            digest: '1'.repeat(64),
          },
        }),
        receive: given => ({
          ok: {
            window: given.window,
            batchDigest: given.batchDigest,
            paused: true,
            noPrefetch: true,
          },
        }),
        lateFact: unavailable,
        retry: unavailable,
        handoff: given =>
          given.evidence.kind === 'retained' &&
          given.evidence.custody.owner === CONSUMER &&
          given.evidence.custody.record.startsWith('saved/') &&
          given.evidence.custody.record.includes(given.call)
            ? { ok: given.evidence.custody }
            : { failure: { kind: 'handoff-invalid', reason: 'evidence' } },
      },
    ],
    clock: { now: () => new Date().toISOString() },
    limits: {
      scanPageCalls: 8,
      resultPageParts: 16,
      resultPageTargetBytes: 4096,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
  }
}

const domains: SqlModelCommandsOptions<Principal>['domains'] = {
  lookup: ({ tenant: text }) =>
    Promise.resolve(
      text === tenantText(TENANT)
        ? {
            kind: 'ready',
            domain: { scope: { kind: 'tenant', tenant: text }, transactionDomain: DOMAIN },
          }
        : { kind: 'unregistered' },
    ),
}

function sourcesOf(profile: ModelProfile<'llm'>): readonly ModelSendSource<Principal>[] {
  return profile.definition.suppliers.map(supplier => ({
    profile: profile.adoption,
    supplier: supplier.adoption,
    provider: supplier.provider,
    model: supplier.model,
    official: true,
    current: () => ({ ok: { authorized: true } }),
  }))
}

export function durableCommands(storage: Storage, profile?: ModelProfile<'llm'>) {
  return createSqlModelCommands<Principal>({
    ...coreOptions(),
    storage,
    domains,
    requestChunkBytes: 65536,
    combination: { combinationVersion: 'v1', manifestDigest: 'a'.repeat(64) },
    ...(profile === undefined
      ? {}
      : { send: { mirrorBytes: 1 << 20, sources: sourcesOf(profile) } }),
  })
}

export async function readResult(commands: ModelCommands<Principal>, call: ModelCallId) {
  const lookup = decoded(
    await commands.recall({ ...ACCESS, call, admission: op(`admit-${nameOf(call)}`) }),
  )
  if (lookup.kind !== 'found') throw new Error('the call is not found')
  const { state } = lookup
  if (state.phase !== 'settled') throw new Error('the call is not settled')
  const begun = decoded(
    await commands.acquireRead({
      ...ACCESS,
      call,
      operation: op(`reopen-read-${nameOf(call)}`),
      result: state.settlement.version,
    }),
  )
  if (begun.kind !== 'started') throw new Error('the result is not readable')
  const parts: ResultPart[] = []
  let value = begun.value
  while (value.kind === 'reading') {
    parts.push(...value.page.parts)
    if (value.page.next === null) break
    value = decoded(
      await commands.nextRead({ ...ACCESS, call, read: begun.read, after: value.page.next }),
    )
  }
  decoded(await commands.endRead({ ...ACCESS, call, read: begun.read }))
  return { state, parts }
}

export function textOf(parts: readonly ResultPart[]): string {
  return parts
    .map(part =>
      part.kind === 'partial' ? part.value : part.block.kind === 'text' ? part.block.text : '',
    )
    .join('')
}

export function scriptedReceiver(log: string[]) {
  const pushes: ModelDelivery[] = []
  const saved = new Map<string, ModelSavedReceipt>()
  const receiver: ModelResultReceiver<unknown> = {
    async push({ delivery }) {
      pushes.push(delivery)
      const key = JSON.stringify(delivery.key)
      const known = saved.get(key)
      if (known !== undefined) return { ok: known }
      const receipt: ModelSavedReceipt = {
        key: delivery.key,
        evidence: {
          owner: delivery.consumer.owner,
          record: `saved/${key}`,
          revision: '1',
          digest: '1'.repeat(64),
        },
      }
      saved.set(key, receipt)
      log.push(`saved:${delivery.key.reference}`)
      return { ok: receipt }
    },
  }
  return { receiver, pushes }
}

const NO_RETRY: ModelRetryPolicy<Principal> = {
  decide: async () => ({
    failure: { kind: 'unavailable', dependency: 'model-retry-policy', diagnostic: 'no-plan' },
  }),
  inspect: async () => ({
    failure: { kind: 'unavailable', dependency: 'model-retry-policy', diagnostic: 'no-plan' },
  }),
}

function commandsServiceOver(commands: ModelCommands<Principal>) {
  return class LineCommands extends ModelCommandsService<unknown> {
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

class LineAuthority extends ModelHostAuthorityService<unknown> {
  readonly resolve = async (target: { tenant: TenantId; call: ModelCallId }) => ({
    ok: {
      principal: PRINCIPAL,
      tenant: target.tenant,
      call: target.call,
      instance: instanceOf(nameOf(target.call)),
      operation: op(`claim-${nameOf(target.call)}`),
      continuity: { owner: HOST_OWNER, record: target.call, revision: '1', digest: '1'.repeat(64) },
    } satisfies ModelDriveInput<unknown>,
  })
}

class LineClock extends ModelClockService {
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

export type LineInput = Readonly<{
  requestDisclosure?: RequestDisclosure
  directory: string
  storage: FileStorage
  gateway: Readonly<{ url: URL; ca: Buffer }>
}>

export type LineTree = Awaited<ReturnType<typeof assembleLine>>

export async function assembleLine(input: LineInput) {
  const log: string[] = []
  const messages: string[] = []
  const ctx = new Context()
  ctx.logger.exporter({
    colors: 0,
    levels: { default: 3 },
    export: message => {
      messages.push(message.args.map(String).join(' '))
    },
  })
  const fibers: Fiber[] = []
  const load = async (...args: Parameters<Context['plugin']>) => {
    const fiber = ctx.plugin(...args)
    fibers.push(fiber)
    await fiber
    return fiber
  }
  await load(vaultCredentialPlugin(join(input.directory, 'line.vault.json'), PLACEHOLDER))
  await load(LabProfilesPlugin)
  const resolution = decoded(
    await ctx.modelProfiles.resolve({ ...ACCESS, route: ROUTE, required: chatNeedOf(REQUIRED) }),
  )
  if (resolution.kind !== 'resolved') throw new Error(`the profile ${ROUTE} did not resolve`)
  const { profile } = resolution

  const durable = durableCommands(input.storage.storage, profile)
  if (durable.coordinator === null) throw new Error('the SQL commands gave no coordinator')
  const commands: ModelCommands<Principal> = {
    ...durable.commands,
    settle: async given => {
      log.push(`settle:${given.call}`)
      return durable.commands.settle(given)
    },
    handoff: async given => {
      log.push(`handoff:${given.call}`)
      return durable.commands.handoff(given)
    },
  }
  await load(commandsServiceOver(commands))
  await load(LineClock)
  await load(LineAuthority)

  const preparation = createModelRequestPreparationPlugin({
    bindings: FAMILIES,
    supplierOf: factorySupplier<unknown>(),
  })
  await load(preparation.plugin, { maxCitedCalls: 8 })

  const Stage = createModelSendStagePlugin({
    clock: { now: () => new Date().toISOString() },
    ...(input.requestDisclosure === undefined
      ? {}
      : { requestDisclosure: input.requestDisclosure }),
    families: FAMILIES,
    coordinator: durable.coordinator,
    materialization: {
      execution: reference =>
        tenantEquals(reference.tenant, TENANT)
          ? { ok: { owner: HOST_OWNER, subject: 'local-channel', revision: '1' } }
          : { failure: { kind: 'denied', action: 'execution-channel' } },
    },
    network: {
      maxConnections: 4,
      idleConnectionTimeoutMs: 60_000,
      tls: { ca: input.gateway.ca },
      diagnostics: {
        maxPending: 64,
        observer: event => {
          if (event.kind === 'exchange-stopped') log.push('exchange-stopped')
        },
      },
    },
    routes: {
      openrouter: {
        endpoints: gatewayEndpoints(input.gateway.url),
        accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    transportLimits: TRANSPORT_LIMITS,
    prepareAttempts: 3,
    preparation: { maxCitedCalls: 8, supplierOf: factorySupplier<unknown>() },
  })
  await load(Stage)

  const ledger = createMemoryResultPushLedger()
  const facts: TransportFact[] = []
  const Runtime = createModelRuntimeLocalPlugin({
    provider: given =>
      createModelRuntime(
        {
          commands: given.commands,
          send: {
            async send(demand, signal) {
              const result = await ctx.modelSendBoundary.send(demand, signal)
              if (result.kind !== 'started') return result
              const source = result.facts
              return {
                ...result,
                facts: {
                  async *[Symbol.asyncIterator]() {
                    for await (const fact of source) {
                      facts.push(structuredClone(fact))
                      yield fact
                    }
                  },
                },
              }
            },
          },
          retry: NO_RETRY,
          instances: given.host,
          clock: given.clock,
          live: testLiveHosting({ events: given.liveEvents }),
        },
        CONFIGURATION,
      ),
    qualifyObservation: async () => ({ ok: undefined }),
    results: { ledger, limits: PUSH_LIMITS },
  })
  await load(Runtime, { ...HOST_SETTINGS })

  return {
    ctx,
    log,
    messages,
    facts,
    profile,
    ledger,
    commands,
    runtime: ctx.modelRuntime,
    preparation: ctx.modelRequestPreparation,
    register(receiver: ModelResultReceiver<unknown>) {
      return load({
        name: 'receiver-stand-in',
        inject: [modelRuntimeKey],
        apply: (inner: Context) => {
          inner.modelRuntime.registerResultReceiver(CONSUMER, receiver)
        },
      })
    },
    async stateOf(call: ModelCallId) {
      const lookup = decoded(
        await commands.recall({ ...ACCESS, call, admission: op(`admit-${nameOf(call)}`) }),
      )
      if (lookup.kind !== 'found') throw new Error('the call is not found')
      return lookup.state
    },
    dispatchesOf: async (call: ModelCallId) =>
      decoded(await commands.dispatches({ ...ACCESS, call })),
    async close() {
      for (const fiber of fibers.toReversed()) await fiber.dispose()
    },
  }
}

export function cordisVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL('../../node_modules/@deepseek-ai/cordis/package.json', import.meta.url),
      'utf8',
    ),
  )
  const version: unknown = Reflect.get(Object(manifest), 'version')
  if (typeof version !== 'string') throw new Error('cordis: no version in package.json')
  return version
}
