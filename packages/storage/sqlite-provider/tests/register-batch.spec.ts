import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ReaderPool } from '../src/reader-pool.ts'
import { WriterClient } from '../src/writer-client.ts'
import { precheckRegisterBatch, settleRegisterBatch } from '../src/worker/register-batch.ts'
import type { RegistrationSpec, WorkerRequest } from '../src/worker/protocol.ts'
import {
  DOMAIN,
  buildMaterials,
  command,
  commitRequest,
  createProvider,
  identity,
  kindOf,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let pauseCalls = 0
let batchRequests = 0
const providers: Provider[] = []
const originalPause = ReaderPool.prototype.pauseForMigration
const originalRequest = WriterClient.prototype.request

beforeEach(async () => {
  workspace = await makeWorkspace()
  pauseCalls = 0
  batchRequests = 0
  ReaderPool.prototype.pauseForMigration = async function (domain: string) {
    pauseCalls += 1
    return originalPause.call(this, domain)
  }
  WriterClient.prototype.request = function <T>(request: WorkerRequest): Promise<T> {
    if (request.kind === 'register_batch') batchRequests += 1
    return originalRequest.call(this, request) as Promise<T>
  }
})

afterEach(async () => {
  ReaderPool.prototype.pauseForMigration = originalPause
  WriterClient.prototype.request = originalRequest
  for (const provider of providers.splice(0))
    await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

async function journalBuilt(journal: 'ok' | 'throw'): Promise<Built> {
  const built = await buildMaterials(workspace, { journal })
  return {
    ...built,
    catalog: { ...built.catalog, declaredCombinations: { tenant: null, system: null } },
  }
}

async function provide(built: Built): Promise<Provider> {
  const provider = await createProvider(workspace, built, {
    controlQueuePerDomain: 32,
    controlQueueGlobal: 64,
    admissionPerShare: 32,
    admissionQueueLimit: 64,
  })
  providers.push(provider)
  return provider
}

const baseRegistration = (built: Built) =>
  registration(built, {
    combinationVersion: 'base',
    participants: ['ledger'],
    manifestDigest: built.digest(['ledger']),
  })

const fullRegistration = (built: Built, version: string) =>
  registration(built, {
    combinationVersion: version,
    participants: ['auditor', 'journal', 'ledger'],
    manifestDigest: built.digest(['auditor', 'journal', 'ledger']),
  })

function registrationRows(): { combination_version: string }[] {
  const file = join(
    workspace.storageRoot,
    'domains',
    `${Buffer.from(DOMAIN).toString('hex')}.sqlite`,
  )
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  try {
    return db.prepare('select combination_version from _sql_registration order by 1').all() as {
      combination_version: string
    }[]
  } finally {
    db.close()
  }
}

describe('same-domain concurrent registration coalescing', () => {
  it('pauses readers once for 21 concurrent registrations and writes them together', async () => {
    const built = await journalBuilt('ok')
    const { storage } = await provide(built)
    expect((await storage.registerCombination(baseRegistration(built))).kind).toBe('registered')
    pauseCalls = 0
    batchRequests = 0
    const results = await Promise.all(
      Array.from({ length: 21 }, (_, index) =>
        storage.registerCombination(fullRegistration(built, `v${String(index + 1)}`)),
      ),
    )
    expect(results.map(result => result.kind)).toEqual(Array(21).fill('registered'))
    expect(pauseCalls).toBe(1)
    expect(batchRequests).toBe(2)
    expect(registrationRows().map(row => row.combination_version)).toEqual(
      ['base', ...Array.from({ length: 21 }, (_, index) => `v${String(index + 1)}`)].sort(),
    )
    pauseCalls = 0
    batchRequests = 0
    expect((await storage.registerCombination(fullRegistration(built, 'v22'))).kind).toBe(
      'registered',
    )
    expect(pauseCalls).toBe(0)
    expect(batchRequests).toBe(1)
    expect(registrationRows()).toHaveLength(23)
  })

  it('isolates conflicting items in a batch and keeps the legal ones', async () => {
    const built = await journalBuilt('ok')
    const { storage } = await provide(built)
    expect((await storage.registerCombination(baseRegistration(built))).kind).toBe('registered')
    pauseCalls = 0
    const conflictingBase = registration(built, {
      combinationVersion: 'base',
      participants: ['auditor', 'ledger'],
      manifestDigest: built.digest(['auditor', 'ledger']),
    })
    const duplicateA = fullRegistration(built, 'v1')
    const duplicateB = registration(built, {
      combinationVersion: 'v1',
      participants: ['ledger'],
      manifestDigest: built.digest(['ledger']),
    })
    const legal = Array.from({ length: 18 }, (_, index) =>
      fullRegistration(built, `v${String(index + 2)}`),
    )
    const results = await Promise.all(
      [conflictingBase, duplicateA, duplicateA, duplicateB, ...legal].map(input =>
        storage.registerCombination(input),
      ),
    )
    expect(kindOf(results[0]!)).toBe('rejected_before_accept/registration_conflict')
    expect(kindOf(results[1]!)).toBe('registered')
    expect(kindOf(results[2]!)).toBe('registered')
    expect(kindOf(results[3]!)).toBe('rejected_before_accept/registration_conflict')
    expect(results.slice(4).map(result => result.kind)).toEqual(Array(18).fill('registered'))
    expect(pauseCalls).toBe(1)
    expect(registrationRows()).toHaveLength(20)
  })

  it('maps a batch interruption to unknown without touching stored registrations', async () => {
    const built = await journalBuilt('ok')
    const { storage } = await provide(built)
    expect((await storage.registerCombination(baseRegistration(built))).kind).toBe('registered')
    ReaderPool.prototype.pauseForMigration = async function () {
      pauseCalls += 1
      throw new Error('pause failed')
    }
    const results = await Promise.all([
      storage.registerCombination(fullRegistration(built, 'v1')),
      storage.registerCombination(fullRegistration(built, 'v2')),
    ])
    expect(results.map(result => result.kind)).toEqual(['unknown', 'unknown'])
    expect(registrationRows().map(row => row.combination_version)).toEqual(['base'])
  })

  it('rolls the whole batch back on a bad migration without touching existing registrations', async () => {
    const built = await journalBuilt('throw')
    const { storage } = await provide(built)
    expect((await storage.registerCombination(baseRegistration(built))).kind).toBe('registered')
    pauseCalls = 0
    const auditorOnly = registration(built, {
      combinationVersion: 'auditor-ledger',
      participants: ['auditor', 'ledger'],
      manifestDigest: built.digest(['auditor', 'ledger']),
    })
    const results = await Promise.all([
      storage.registerCombination(auditorOnly),
      ...Array.from({ length: 2 }, (_, index) =>
        storage.registerCombination(fullRegistration(built, `bad-${String(index + 1)}`)),
      ),
    ])
    expect(results.map(kindOf)).toEqual(Array(3).fill('rejected_before_accept/domain_unavailable'))
    expect(pauseCalls).toBe(1)
    expect(registrationRows().map(row => row.combination_version)).toEqual(['base'])
    const committed = await storage.commit(
      commitRequest(built, {
        combinationVersion: 'base',
        manifestDigest: built.digest(['ledger']),
        identity: identity({ operationKey: 'after-rollback' }),
        commands: [command('ledger', { note: 'after-rollback' })],
      }),
    )
    expect(kindOf(committed)).toBe('committed')
    expect((await storage.registerCombination(auditorOnly)).kind).toBe('registered')
    expect(pauseCalls).toBe(2)
    expect(registrationRows().map(row => row.combination_version)).toEqual([
      'auditor-ledger',
      'base',
    ])
  })
})

describe('register batch precheck decisions', () => {
  const spec = (version: string, digest: string): RegistrationSpec => ({
    scope: { kind: 'system' },
    combinationVersion: version,
    manifestDigest: digest.repeat(64),
    participants: ['ledger'],
  })
  const a = spec('v1', 'a')
  const aOther = spec('v1', 'b')
  const b = spec('v2', 'c')
  const storedSame = { manifestDigest: a.manifestDigest, participants: JSON.stringify(['ledger']) }
  const storedOther = {
    manifestDigest: b.manifestDigest,
    participants: JSON.stringify(['auditor']),
  }

  it('classifies stored, fresh and duplicate items and settles every slot', () => {
    const precheck = precheckRegisterBatch([
      { spec: a, stored: storedSame },
      { spec: aOther, stored: storedSame },
      { spec: a, stored: undefined },
      { spec: a, stored: undefined },
      { spec: aOther, stored: undefined },
      { spec: b, stored: storedOther },
    ])
    expect(precheck.slots.map(slot => slot.kind)).toEqual([
      'reply',
      'reply',
      'fresh',
      'duplicate',
      'reply',
      'reply',
    ])
    expect(precheck.fresh).toEqual([a])
    expect(settleRegisterBatch(precheck, { kind: 'migration_pending' })).toEqual({
      kind: 'batch',
      replies: [
        { kind: 'registered' },
        { kind: 'conflict' },
        { kind: 'migration_pending' },
        { kind: 'migration_pending' },
        { kind: 'conflict' },
        { kind: 'conflict' },
      ],
    })
    expect(settleRegisterBatch(precheck, { kind: 'registered' }).replies[2]).toEqual({
      kind: 'registered',
    })
    expect(
      settleRegisterBatch(precheck, { kind: 'unavailable', diagnostic: 'bad' }).replies[3],
    ).toEqual({ kind: 'unavailable', diagnostic: 'bad' })
  })
})
