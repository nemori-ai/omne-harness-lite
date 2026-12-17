import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeDispatchId,
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  type Adoption,
  type DurableEvidence,
  type LlmModelRequest,
  type MaterializationReceipt,
  type ModelCallId,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import {
  judgeFixedModelRequest,
  type ExecutionRef,
  type ModelCommands,
  type ModelConsumerOwnerDeclaration,
  type SendDemand,
} from '@omne-harness/model-contract/provider'
import type { SendCoordinator, SendStart } from '@omne-harness/model'
import {
  createModelCommandsCore,
  type ModelCommandsCoreOptions,
  type ModelSendSource,
} from '@omne-harness/model/commands'
import { createTestModelDependencies } from '@omne-harness/model/testing'
import type { Outcome } from '@omne-harness/operation-result'
import {
  inputDigestV2,
  type CommitRequestV2,
  type CommitResultV2,
  type ReceiptV2,
  type SqlIdentity,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import participant from '../src/commit.ts'
import {
  callHandler,
  createSqlModelCommands,
  createSqlModelStorage,
  dispatchFactEffortMigration,
  dispatchFactsMigration,
  modelMigration,
  callKeptWarmMigration,
  quotaMigration,
  requestChunkMigration,
  pendingHandler,
  requestHandler,
} from '../src/index.ts'
import { createSendMirror } from '../src/coordinator.ts'
import type { CallViewBounds } from '../src/call-view.ts'
import { providerName } from './provider-name.ts'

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
const HANDLERS = new Map(
  [callHandler, pendingHandler, requestHandler].map(item => [item.handler, item]),
)

function sqliteStorage() {
  const domains = new Map<string, Domain>()
  const hooks: { loseNextReply: boolean; holdNextRead: Promise<void> | null } = {
    loseNextReply: false,
    holdNextRead: null,
  }
  const domainOf = (name: string): Domain => {
    const found = domains.get(name)
    if (found !== undefined) return found
    const db = new DatabaseSync(':memory:')
    modelMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    dispatchFactsMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    dispatchFactEffortMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    requestChunkMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    quotaMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
    callKeptWarmMigration.up({ execute: (sql, params) => rowsOf(db, sql, params) })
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
      const domain = domainOf(request.identity.transactionDomain)
      const key = keyOf(request.identity)
      const existing = domain.receipts.get(key)
      if (existing !== undefined)
        return existing.inputDigest === inputDigestV2(request)
          ? { ...existing, recalled: true }
          : { kind: 'identity_conflict', identity: request.identity, existing }
      const receipt = execute(domain, request)
      domain.receipts.set(key, receipt)
      if (hooks.loseNextReply) {
        hooks.loseNextReply = false
        return { kind: 'unknown', identity: request.identity, diagnostic: null }
      }
      return { ...receipt, recalled: false }
    },
    query(identity) {
      const found = domainOf(identity.transactionDomain).receipts.get(keyOf(identity))
      return Promise.resolve(
        found ?? {
          kind: 'not_committed',
          identity,
          proofs: {
            writerGenerationExcluded: true,
            oldTransactionTerminated: true,
            databaseRecoveryFinished: true,
            authoritativeReadSucceeded: true,
            operationNotQueued: true,
          },
        },
      )
    },
    async read(request) {
      const handler = HANDLERS.get(request.handler)
      const db = domainOf(request.domain.transactionDomain).db
      const outcome = handler?.read(request.input, {
        execute: (sql, params) => rowsOf(db, sql, params),
      })
      const gate = hooks.holdNextRead
      hooks.holdNextRead = null
      if (gate !== null) await gate
      return outcome?.kind === 'read'
        ? { kind: 'read', requestKey: request.requestKey, output: outcome.output }
        : {
            kind: 'unavailable',
            requestKey: request.requestKey,
            reason: 'read_failed',
            diagnostic: outcome?.kind === 'failed' ? outcome.diagnostic : 'no handler',
          }
    },
  }
  return { storage, hooks }
}

const unbox = <T>(outcome: Outcome<T, unknown>): T => {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`fixture failure: ${JSON.stringify(outcome.failure)}`)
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
const TENANT = tenantOf('a')
const OTHER_TENANT = tenantOf('b')
const callId = (name: string): ModelCallId => unbox(decodeModelCallId(`mcall_${name}`))
const op = (name: string): ModelOperationId => unbox(decodeModelOperationId(`mop_${name}`))
const instanceId = unbox(decodeModelInstanceId('minst_one'))
const dispatchId = unbox(decodeDispatchId('mdisp_one'))
const adoption: Adoption = {
  owner: 'test-owner',
  name: 'test',
  revision: '1',
  digest: '0'.repeat(64),
}
const owner: ModelConsumerOwnerDeclaration = {
  consumerOwner: 'consumer',
  work: { kind: 'exempt' },
  evidence: adoption,
}
const request: LlmModelRequest = {
  kind: 'llm',
  profile: adoption,
  suppliers: [
    {
      adoption,
      provider: providerName('test.invalid'),
      model: 'test',
      credential: { layer: 'official' },
    },
  ],
  fallback: false,
  retryPolicy: adoption,
  parameters: [],
  system: [],
  messages: [],
  tools: [],
  toolChoice: 'none',
  declarations: [
    { produces: 'test.invalid/test', accepts: ['test.invalid/test'], foreignThinking: 'omit' },
  ],
  representation: adoption,
  parameterAdoptions: [],
  source: adoption,
}
const receipt: MaterializationReceipt = {
  supplier: adoption,
  representation: adoption,
  payloadDigest: 'a'.repeat(64),
}
const proof = (record: string, by = 'host'): DurableEvidence => ({
  owner: by,
  record,
  revision: '1',
  digest: '1'.repeat(64),
})
const principal: Readonly<{ subject: string }> = Object.freeze({ subject: 'trusted' })
type Principal = typeof principal
const otherPrincipal: Principal = Object.freeze({ subject: 'other-tenant' })
const stranger: Principal = Object.freeze({ subject: 'stranger' })
const GRANTS = new Map<Principal, TenantId>([
  [principal, TENANT],
  [otherPrincipal, OTHER_TENANT],
])

const coreOptions: ModelCommandsCoreOptions<Principal> = {
  owners: [owner],
  authority: {
    authorize: ({ access, action }) => {
      const granted = GRANTS.get(access.principal)
      return granted !== undefined && tenantEquals(granted, access.tenant)
        ? { ok: { owner: 'identity', subject: access.principal.subject, revision: '1' } }
        : { failure: { kind: 'denied', action } }
    },
    execution: () => ({ ok: { owner: 'host', subject: 'channel', revision: '1' } }),
  },
  evidence: [
    {
      adoption,
      continuity: i =>
        i.source.owner === 'host' && i.source.record === i.call
          ? { ok: structuredClone(i.source) }
          : { failure: { kind: 'invalid', field: 'continuity', reason: 'untrusted' } },
      materialization: i => ({ ok: proof(`${i.call}/${i.dispatch}`, 'materializer') }),
      lateFact: () => ({ failure: { kind: 'invalid', field: 'source', reason: 'untrusted' } }),
      retry: () => ({ failure: { kind: 'invalid', field: 'source', reason: 'untrusted' } }),
      handoff: () => ({ failure: { kind: 'handoff-invalid', reason: 'fixture-proof' } }),
      receive: () => ({
        failure: { kind: 'unavailable', dependency: 'receive-record', diagnostic: 'none' },
      }),
    },
  ],
  clock: { now: () => '2026-11-01T00:00:00.000Z' },
  limits: {
    scanPageCalls: 2,
    resultPageParts: 1,
    resultPageTargetBytes: 1024,
    readIdleMs: 1000,
    unacknowledgedResults: 10,
  },
}
const source: ModelSendSource<Principal> = {
  profile: adoption,
  supplier: adoption,
  provider: providerName('test.invalid'),
  model: 'test',
  official: true,
  current: () => ({ ok: { authorized: true } }),
}
const lookup: TenantDomainLookup = {
  lookup: ({ tenant }) =>
    Promise.resolve({
      kind: 'ready',
      domain: { scope: { kind: 'tenant', tenant }, transactionDomain: `domain-${tenant}` },
    }),
}

type Subject = Readonly<{
  commands: ModelCommands<Principal>
  coordinator: SendCoordinator<Principal>
}>
type Provider = ReturnType<typeof sqliteStorage>

const storageOf = (provider: Provider) =>
  createSqlModelStorage({
    storage: provider.storage,
    domains: lookup,
    combination: { combinationVersion: 'v1', manifestDigest: 'a'.repeat(64) },
    limits: {
      tenantResults: 10,
      requestChunkBytes: 65536,
    },
  })

function sqlAssembly(
  settings: Readonly<{
    provider?: Provider
    mirrorBytes?: number
    maxClaims?: number
    callView?: CallViewBounds
  }> = {},
): Subject & Readonly<{ provider: Provider }> {
  const provider = settings.provider ?? sqliteStorage()
  const { commands, coordinator } = createSqlModelCommands<Principal>({
    ...coreOptions,
    storage: provider.storage,
    domains: lookup,
    requestChunkBytes: 65536,
    combination: { combinationVersion: 'v1', manifestDigest: 'a'.repeat(64) },
    ...(settings.callView === undefined ? {} : { callView: settings.callView }),
    send: {
      mirrorBytes: settings.mirrorBytes ?? 1 << 20,
      ...(settings.maxClaims === undefined ? {} : { maxClaims: settings.maxClaims }),
      sources: [source],
    },
  })
  if (coordinator === null) throw new Error('send options give a coordinator')
  return { commands, coordinator, provider }
}

function memoryAssembly(): Subject {
  const memory = createTestModelDependencies<Principal>({
    ...coreOptions,
    start: '2026-11-01T00:00:00.000Z',
    maxWaiters: 1,
    maxQueued: 1,
    sends: [],
    sending: {
      credentials: {
        layerOf: () => ({ failure: { kind: 'unavailable' } }),
        resolve: () => ({ failure: { kind: 'unavailable' } }),
      },
      sources: [source],
      maxRetainedAttempts: 1,
    },
  })
  return { commands: memory.dependencies.commands, coordinator: memory.controls.send.coordinator }
}

const WINDOW = 'receive_one'
type Actor = Readonly<{ principal: Principal; tenant: TenantId }>
const OWNER: Actor = { principal, tenant: TENANT }
const access = (call: ModelCallId, actor: Actor = OWNER) => ({ ...actor, call })

type Stage = 'admitted' | 'prepared' | 'window'
type Driven = Readonly<{
  demand: SendDemand<Principal>
  materialization: Parameters<ModelCommands<Principal>['recordMaterialization']>[0] | null
}>

async function drive(
  subject: Subject,
  call: ModelCallId,
  stage: Stage,
  actor: Actor = OWNER,
): Promise<Driven> {
  const { commands } = subject
  unbox(
    await commands.admit({
      ...access(call, actor),
      operation: op(`admit-${call}`),
      request,
      consumer: { owner: 'consumer', work: 'work', position: 'position', purpose: 'test' },
    }),
  )
  let execution: ExecutionRef = {
    tenant: actor.tenant,
    call,
    instance: instanceId,
    generation: '0',
  }
  let materialization: Driven['materialization'] = null
  if (stage !== 'admitted') {
    execution = unbox(
      await commands.claim({
        ...access(call, actor),
        instance: instanceId,
        operation: op(`claim-${call}`),
        continuity: proof(call),
      }),
    )
    const expected = unbox(await commands.loadRecovery(access(call, actor))).state.revision
    const revision = unbox(
      await commands.prepareDispatch({
        ...execution,
        operation: op(`prepare-${call}`),
        expected,
        dispatch: dispatchId,
        supplier: request.suppliers[0],
        policyDecision: null,
      }),
    )
    if (stage !== 'prepared') {
      materialization = {
        ...execution,
        operation: op(`material-${call}`),
        expected: revision,
        dispatch: dispatchId,
        receipt,
        window: WINDOW,
      }
      unbox(await commands.recordMaterialization(materialization))
    }
  }
  const recovery = unbox(await commands.loadRecovery(access(call, actor)))
  const demand: SendDemand<Principal> = {
    ...access(call, actor),
    execution,
    dispatch: dispatchId,
    request,
    supplier: request.suppliers[0],
    consumer: recovery.state.consumer,
    initiator: recovery.initiator,
  }
  return { demand, materialization }
}

const started = (): SendStart => ({ kind: 'started', facts: (async function* () {})() })
const COLD = {
  failure: {
    kind: 'unavailable',
    dependency: 'model-send',
    diagnostic: 'qualification-unavailable',
  },
}
function fenceOf(subject: Subject, demand: SendDemand<Principal>) {
  let starts = 0
  return {
    starts: () => starts,
    enter: (start: () => SendStart = started, at = receipt, window = WINDOW) =>
      subject.coordinator.withinCurrent(demand, at, window, () => {
        starts += 1
        return start()
      }),
  }
}
const turn = () => new Promise<void>(resolve => setImmediate(resolve))

describe('the synchronous fence', () => {
  it('runs start inside withinCurrent and returns its result in the same turn', async () => {
    const subject = sqlAssembly()
    const { demand } = await drive(subject, callId('fence'), 'window')
    const order: string[] = []
    const result = subject.coordinator.withinCurrent(demand, receipt, WINDOW, selection => {
      order.push(`start:${selection.provider}:${selection.layer.layer}`)
      return started()
    })
    order.push('returned')
    expect(order).toEqual(['start:test.invalid:official', 'returned'])
    expect(result.kind).toBe('started')
  })

  it('refuses a fence entered from inside start', async () => {
    const subject = sqlAssembly()
    const { demand } = await drive(subject, callId('reentry'), 'window')
    let inner: unknown
    subject.coordinator.withinCurrent(demand, receipt, WINDOW, () => {
      try {
        subject.coordinator.check(demand, 'prepare')
        inner = 'entered'
      } catch (error) {
        inner = error
      }
      return started()
    })
    expect(inner).toBeInstanceOf(TypeError)
  })

  it('starts a dispatch once, also when start throws', async () => {
    const subject = sqlAssembly()
    const { demand } = await drive(subject, callId('once'), 'window')
    const fence = fenceOf(subject, demand)
    expect(
      fence.enter(() => {
        throw new Error('transport start')
      }),
    ).toEqual({ kind: 'unknown', diagnostic: 'transport-start-unknown' })
    expect(fence.enter()).toEqual({ kind: 'unknown', diagnostic: 'dispatch-already-claimed' })
    expect(fence.starts()).toBe(1)
  })

  it('checks a send whose request the judge has judged without reading the request again', async () => {
    const subject = sqlAssembly()
    const { demand } = await drive(subject, callId('judged'), 'prepared')
    const judged = judgeFixedModelRequest(demand.request)
    if (!('ok' in judged)) throw new Error('the fixture request is refused')
    const held = { ...demand, request: judged.ok }
    expect(subject.coordinator.check(held, 'prepare')).toEqual({ ok: undefined })
    const reads = [vi.spyOn(Reflect, 'ownKeys'), vi.spyOn(Object, 'keys')]
    const readOf = (target: unknown) =>
      reads.reduce((sum, read) => sum + read.mock.calls.filter(([of]) => of === target).length, 0)
    try {
      expect(subject.coordinator.check(held, 'prepare')).toEqual({ ok: undefined })
      expect(readOf(held.request)).toBe(0)
      const copied = { ...held, request: structuredClone(judged.ok) }
      expect(subject.coordinator.check(copied, 'prepare')).toEqual({ ok: undefined })
      expect(readOf(copied.request)).toBeGreaterThan(0)
    } finally {
      for (const read of reads) read.mockRestore()
    }
  })

  it('accepts only a core that runs on the storage of its mirror', () => {
    const storage = storageOf(sqliteStorage())
    const mirror = createSendMirror(storage, { mirrorBytes: 1 })
    const bare = createModelCommandsCore(coreOptions, storage)
    expect(() => mirror.coordinator(bare, [source])).toThrow(TypeError)
  })
})

describe('the pin of a materialized dispatch', () => {
  it('keeps the mirror of a call from recordMaterialization to withinCurrent, then lets it go', async () => {
    const subject = sqlAssembly({ mirrorBytes: 1 })
    const { demand } = await drive(subject, callId('pinned'), 'window')
    await drive(subject, callId('other'), 'prepared')
    const fence = fenceOf(subject, demand)
    expect(fence.enter().kind).toBe('started')
    expect(fence.starts()).toBe(1)
    await drive(subject, callId('third'), 'admitted')
    expect(subject.coordinator.check(demand, 'access')).toEqual(COLD)
  })
})

describe('a cold mirror', () => {
  it('refuses the fence; recordMaterialization with the same operation reads the call back', async () => {
    const provider = sqliteStorage()
    const { demand, materialization } = await drive(
      sqlAssembly({ provider }),
      callId('cold'),
      'window',
    )
    if (materialization === null) throw new Error('fixture materialization')
    const fresh = sqlAssembly({ provider })
    const fence = fenceOf(fresh, demand)
    expect(fresh.coordinator.check(demand, 'access')).toEqual(COLD)
    expect(fence.enter()).toEqual({ kind: 'refused', ...COLD })
    expect(fence.starts()).toBe(0)
    unbox(await fresh.commands.recordMaterialization(materialization))
    expect(fence.enter().kind).toBe('started')
    expect(fence.starts()).toBe(1)
  })

  it('forgets a call whose write has an unknown outcome', async () => {
    const subject = sqlAssembly()
    const { demand } = await drive(subject, callId('lost'), 'prepared')
    expect(subject.coordinator.check(demand, 'prepare')).toEqual({ ok: undefined })
    const recovery = unbox(await subject.commands.loadRecovery(access(callId('lost'))))
    subject.provider.hooks.loseNextReply = true
    expect(
      await subject.commands.recordMaterialization({
        ...demand.execution,
        operation: op('material-lost'),
        expected: recovery.state.revision,
        dispatch: dispatchId,
        receipt,
        window: WINDOW,
      }),
    ).toEqual({ failure: { kind: 'commit-unknown', operation: op('material-lost') } })
    expect(subject.coordinator.check(demand, 'prepare')).toEqual(COLD)
  })

  it('does not go back to a read that a later commit overtook', async () => {
    // The storage holds no call in its view here, so that the recovery read goes to the store and can be overtaken.
    const subject = sqlAssembly({ callView: { calls: 0 } })
    const { demand } = await drive(subject, callId('stale'), 'prepared')
    let release = () => {}
    subject.provider.hooks.holdNextRead = new Promise<void>(resolve => {
      release = resolve
    })
    const reading = subject.commands.loadRecovery(access(callId('stale')))
    await turn()
    unbox(
      await subject.commands.control({
        ...access(callId('stale')),
        operation: op('cancel'),
        intent: 'cancel',
      }),
    )
    release()
    unbox(await reading)
    expect(subject.coordinator.check(demand, 'prepare')).toEqual({
      failure: { kind: 'invalid', field: 'call', reason: 'send-no-longer-valid' },
    })
  })
})

const demandAs = (
  demand: SendDemand<Principal>,
  actor: Partial<Actor>,
  call: ModelCallId = demand.call,
): SendDemand<Principal> => {
  const tenant = actor.tenant ?? demand.tenant
  return {
    ...demand,
    principal: actor.principal ?? demand.principal,
    tenant,
    call,
    execution: { ...demand.execution, tenant, call },
  }
}

describe('qualification before the mirror', () => {
  it('denies an unauthorized principal alike for a hot, a cold and a missing call', async () => {
    const provider = sqliteStorage()
    const cold = await drive(sqlAssembly({ provider }), callId('cold'), 'window')
    const subject = sqlAssembly({ provider })
    const hot = await drive(subject, callId('hot'), 'window')
    const demands = {
      hot: hot.demand,
      cold: cold.demand,
      missing: demandAs(hot.demand, {}, callId('missing')),
    }
    const denied = { failure: { kind: 'denied', action: 'send' } }
    for (const [name, demand] of Object.entries(demands)) {
      const fence = fenceOf(subject, demandAs(demand, { principal: stranger }))
      expect([
        name,
        subject.coordinator.check(demandAs(demand, { principal: stranger }), 'access'),
      ]).toEqual([name, denied])
      expect([name, fence.enter()]).toEqual([name, { kind: 'refused', ...denied }])
      expect([name, fence.starts()]).toEqual([name, 0])
    }
    expect(subject.coordinator.check(demands.hot, 'access')).toEqual({ ok: undefined })
    expect(subject.coordinator.check(demands.cold, 'access')).toEqual(COLD)
    expect(subject.coordinator.check(demands.missing, 'access')).toEqual(COLD)
  })
})

describe('tenants', () => {
  it('keeps the mirror and the claims of a tenant from a namesake call of another tenant', async () => {
    const subject = sqlAssembly()
    const shared = callId('shared')
    const mine = await drive(subject, shared, 'window')
    const theirs = demandAs(mine.demand, { principal: otherPrincipal, tenant: OTHER_TENANT })
    const intruder = fenceOf(subject, theirs)
    expect(subject.coordinator.check(theirs, 'access')).toEqual(COLD)
    expect(intruder.enter()).toEqual({ kind: 'refused', ...COLD })
    expect(intruder.starts()).toBe(0)
    expect(fenceOf(subject, mine.demand).enter().kind).toBe('started')
    const own = await drive(subject, shared, 'window', {
      principal: otherPrincipal,
      tenant: OTHER_TENANT,
    })
    expect(subject.coordinator.check(own.demand, 'access')).toEqual({ ok: undefined })
    const fence = fenceOf(subject, own.demand)
    expect(fence.enter().kind).toBe('started')
    expect(fence.starts()).toBe(1)
  })
})

describe('the start scan through the mirror', () => {
  it('lists the calls of a tenant that have work, with the storage that reads them', async () => {
    const subject = sqlAssembly()
    await drive(subject, callId('waiting'), 'admitted')
    const access = { principal, tenant: TENANT }
    expect(await subject.commands.scanPending({ ...access, after: null, limit: 2 })).toEqual({
      ok: { calls: [callId('waiting')], next: null },
    })
  })
})

describe('claims', () => {
  it('drops a claim once the send record is mirrored, so the bound frees', async () => {
    const subject = sqlAssembly({ maxClaims: 1 })
    const first = await drive(subject, callId('first'), 'window')
    const second = await drive(subject, callId('second'), 'window')
    expect(fenceOf(subject, first.demand).enter().kind).toBe('started')
    expect(fenceOf(subject, second.demand).enter()).toEqual({
      kind: 'refused',
      failure: { kind: 'unavailable', dependency: 'model-send', diagnostic: 'send-claim-capacity' },
    })
    const { revision } = unbox(await subject.commands.loadRecovery(access(callId('first')))).state
    unbox(
      await subject.commands.recordSend({
        ...first.demand.execution,
        operation: op('send-first'),
        expected: revision,
        dispatch: dispatchId,
        state: 'started',
      }),
    )
    expect(fenceOf(subject, second.demand).enter().kind).toBe('started')
  })
})

describe('parity with the memory coordinator', () => {
  async function script(subject: Subject): Promise<unknown[]> {
    const answers: unknown[] = []
    const answer = (result: SendStart | Outcome<void, unknown>) =>
      answers.push('kind' in result && result.kind === 'started' ? 'started' : result)
    const admitted = await drive(subject, callId('admitted'), 'admitted')
    answer(subject.coordinator.check(admitted.demand, 'access'))
    const prepared = await drive(subject, callId('prepared'), 'prepared')
    answer(subject.coordinator.check(prepared.demand, 'access'))
    answer(subject.coordinator.check(prepared.demand, 'prepare'))
    answer(fenceOf(subject, prepared.demand).enter())
    const open = await drive(subject, callId('open'), 'window')
    const fence = fenceOf(subject, open.demand)
    answer(fence.enter(started, { ...receipt, payloadDigest: 'b'.repeat(64) }))
    answer(fence.enter(started, receipt, 'receive_other'))
    answer(subject.coordinator.check({ ...open.demand, principal: stranger }, 'access'))
    answer(fence.enter())
    answer(fence.enter())
    unbox(
      await subject.commands.control({
        ...access(callId('prepared')),
        operation: op('stop'),
        intent: 'cancel',
      }),
    )
    answer(subject.coordinator.check(prepared.demand, 'prepare'))
    return answers
  }

  it('answers each fence call as the memory coordinator does', async () => {
    const memory = await script(memoryAssembly())
    const sql = await script(sqlAssembly())
    expect(sql).toEqual(memory)
    expect(sql).toContain('started')
  })

  it('differs on a call the process does not hold: cold, not not-found', async () => {
    const { demand } = await drive(sqlAssembly(), callId('missing'), 'admitted')
    expect(memoryAssembly().coordinator.check(demand, 'access')).toEqual({
      failure: { kind: 'invalid', field: 'call', reason: 'not-found' },
    })
    expect(sqlAssembly().coordinator.check(demand, 'access')).toEqual(COLD)
  })
})
