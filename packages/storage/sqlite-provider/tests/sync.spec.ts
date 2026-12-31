import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SqlIdentity, StorageScope } from '@omne-harness/sql-contract'
import { createSqliteStorage, type SqliteStorageConfig } from '../src/index.ts'
import { syncLog } from '../src/durability.ts'
import { atLimit, openGates, stillPending } from './gate.ts'
import {
  DOMAIN,
  TENANT_B,
  buildMaterials,
  command,
  commitRequest,
  defaultConfig,
  heldCommit,
  identity,
  kindOf,
  leases,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

const SYSTEM: StorageScope = { kind: 'system' }
const SYSTEM_DOMAIN = 'domain-system'
const DOMAIN_B = 'domain-b'

let workspace: Workspace
let built: Built
let synced: string[]
let failing: boolean
let held: { release(): void; entered: Promise<void> } | null
const providers: Provider[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
  synced = []
  failing = false
  held = null
})

afterEach(async () => {
  openGates()
  held?.release()
  for (const provider of providers.splice(0))
    await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

function holdSync(): { release(): void; entered: Promise<void> } {
  let release = (): void => undefined
  let enter = (): void => undefined
  const entered = new Promise<void>(resolve => (enter = resolve))
  const open = new Promise<void>(resolve => (release = resolve))
  held = { release, entered }
  holding = { enter, open }
  return held
}

let holding: { enter(): void; open: Promise<void> } | null = null

async function start(config: Partial<SqliteStorageConfig> = {}): Promise<Provider> {
  const created = await createSqliteStorage({
    config: { ...defaultConfig(workspace.storageRoot), ...config },
    materials: built.catalog,
    closeLeases: leases,
    syncLog: async file => {
      synced.push(file)
      const wait = holding
      holding = null
      if (wait !== null) {
        wait.enter()
        await wait.open
      }
      if (failing) throw new Error('EIO')
      await syncLog(file)
    },
  })
  if (created.kind !== 'created') throw new Error(`rejected: ${created.problems.join('; ')}`)
  providers.push(created)
  return created
}

async function register(
  provider: Provider,
  scope?: StorageScope,
  transactionDomain?: string,
): Promise<string> {
  const result = await provider.storage.registerCombination(
    registration(built, {
      ...(scope === undefined ? {} : { scope }),
      ...(transactionDomain === undefined ? {} : { transactionDomain }),
    }),
  )
  return kindOf(result)
}

/** Registered and with the syncs of the registrations forgotten: a case counts from here. */
async function ready(provider: Provider, ...more: [StorageScope, string][]): Promise<void> {
  await register(provider)
  for (const [scope, domain] of more) await register(provider, scope, domain)
  synced.length = 0
}

const keyOf = (key: string, over: Partial<SqlIdentity> = {}): SqlIdentity =>
  identity({ operationKey: key, ...over })

const write = (provider: Provider, key: string, over: Partial<SqlIdentity> = {}) =>
  provider.storage.commit(
    commitRequest(built, {
      identity: keyOf(key, over),
      commands: [command('ledger', { note: key })],
    }),
  )

const fileOf = (domain: string): string =>
  join(workspace.storageRoot, 'domains', `${Buffer.from(domain).toString('hex')}.sqlite`)

describe('a tenant domain', () => {
  it('is on disk when its registration is answered', async () => {
    const provider = await start()
    const gate = holdSync()
    const registered = register(provider)
    await gate.entered
    await stillPending(registered)
    gate.release()
    expect(await registered).toBe('registered')
    expect(synced).toEqual([fileOf(DOMAIN)])
  })

  it('answers unknown for a registration that could not be synced', async () => {
    const provider = await start()
    failing = true
    expect(await provider.storage.registerCombination(registration(built))).toMatchObject({
      kind: 'unknown',
      diagnostic: 'sync_failed',
    })
  })

  it('takes a commit without a sync of its log, and sync syncs the log once', async () => {
    const provider = await start()
    expect(await register(provider)).toBe('registered')
    synced.length = 0
    expect((await write(provider, 'a')).kind).toBe('committed')
    expect((await write(provider, 'b')).kind).toBe('committed')
    expect(synced).toEqual([])
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
    expect(synced).toEqual([fileOf(DOMAIN)])
    expect(provider.control.readings().syncs).toEqual([{ domain: DOMAIN, synced: 2, failed: 0 }])
  })

  it('does no I/O on a sync when nothing took effect since the last one', async () => {
    const provider = await start()
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
    expect(synced).toEqual([])
    await ready(provider)
    await write(provider, 'a')
    await provider.control.sync()
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
    expect(await provider.control.sync({ tenant: 'tenant-a' })).toEqual({ kind: 'synced' })
    expect(synced).toHaveLength(1)
    expect(provider.control.readings().syncs).toEqual([{ domain: DOMAIN, synced: 2, failed: 0 }])
  })

  it('answers callers that ask together with one sync', async () => {
    const provider = await start()
    await ready(provider)
    await write(provider, 'a')
    const answers = await Promise.all([
      provider.control.sync(),
      provider.control.sync({ tenant: 'tenant-a' }),
      provider.control.sync(),
    ])
    expect(answers.map(answer => answer.kind)).toEqual(['synced', 'synced', 'synced'])
    expect(synced).toHaveLength(1)
  })

  it('syncs again for a commit that took effect after a sync began', async () => {
    const provider = await start()
    await ready(provider)
    await write(provider, 'a')
    const gate = holdSync()
    const first = provider.control.sync()
    await gate.entered
    await write(provider, 'b')
    const second = provider.control.sync()
    const third = provider.control.sync()
    await stillPending(second)
    gate.release()
    expect(await first).toEqual({ kind: 'synced' })
    expect(await second).toEqual({ kind: 'synced' })
    expect(await third).toEqual({ kind: 'synced' })
    expect(synced).toHaveLength(2)
  })

  it('waits for a commit that was sent before the sync was asked', async () => {
    const provider = await start()
    await ready(provider)
    const commit = await heldCommit(provider.storage, workspace, built, 'held')
    const asked = provider.control.sync()
    await stillPending(asked)
    expect(synced).toEqual([])
    commit.gate.open()
    expect((await commit.result).kind).toBe('committed')
    expect(await asked).toEqual({ kind: 'synced' })
    expect(synced).toHaveLength(1)
  })

  it('answers unknown when a commit sent before the sync does not answer in time', async () => {
    const provider = await start({ lockWaitMs: 100 })
    await ready(provider)
    const commit = await heldCommit(provider.storage, workspace, built, 'held')
    const asked = provider.control.sync()
    expect(await atLimit(asked, 200)).toEqual({ kind: 'unknown', diagnostic: 'sync_wait_expired' })
    expect(synced).toEqual([])
    commit.gate.open()
    await commit.result
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
  })

  it('is left alone by a sync of another tenant', async () => {
    const provider = await start()
    await ready(provider, [TENANT_B, DOMAIN_B])
    await write(provider, 'a')
    await write(provider, 'b', { scope: TENANT_B, transactionDomain: DOMAIN_B })
    expect(await provider.control.sync({ tenant: 'tenant-b' })).toEqual({ kind: 'synced' })
    expect(synced).toEqual([fileOf(DOMAIN_B)])
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
    expect(synced).toEqual([fileOf(DOMAIN_B), fileOf(DOMAIN)])
  })
})

describe('a system domain', () => {
  it('is created without waiting for the tenant domains to sync', async () => {
    const provider = await start()
    await ready(provider)
    await write(provider, 'a')
    const gate = holdSync()
    const sync = provider.control.sync()
    await gate.entered
    expect(await register(provider, SYSTEM, SYSTEM_DOMAIN)).toBe('registered')
    gate.release()
    expect(await sync).toEqual({ kind: 'synced' })
    expect(synced).toEqual([fileOf(DOMAIN)])
  })

  it('takes a commit without waiting for the tenant domains to sync, and its own log syncs only when asked', async () => {
    const provider = await start()
    await ready(provider, [SYSTEM, SYSTEM_DOMAIN])
    await write(provider, 'a')
    const gate = holdSync()
    const sync = provider.control.sync()
    await gate.entered
    expect(
      (await write(provider, 's', { scope: SYSTEM, transactionDomain: SYSTEM_DOMAIN })).kind,
    ).toBe('committed')
    gate.release()
    expect(await sync).toEqual({ kind: 'synced' })
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
    expect(synced).toEqual([fileOf(DOMAIN)])
  })
})

describe('a sync that fails', () => {
  it('answers unknown for good, stops the domain, and stops the system domains', async () => {
    const provider = await start()
    await ready(provider, [TENANT_B, DOMAIN_B], [SYSTEM, SYSTEM_DOMAIN])
    await write(provider, 'a')
    failing = true
    expect(await provider.control.sync()).toEqual({ kind: 'unknown', diagnostic: 'sync_failed' })
    failing = false
    expect(await provider.control.sync()).toEqual({ kind: 'unknown', diagnostic: 'sync_failed' })
    expect(await provider.control.sync({ tenant: 'tenant-a' })).toEqual({
      kind: 'unknown',
      diagnostic: 'sync_failed',
    })
    expect(synced).toEqual([fileOf(DOMAIN)])
    expect(await write(provider, 'b')).toMatchObject({
      kind: 'rejected_before_accept',
      reason: 'domain_quarantined',
      diagnostic: 'domain_quarantined: the storage domain is broken until a restart',
    })
    expect(
      kindOf(await write(provider, 's', { scope: SYSTEM, transactionDomain: SYSTEM_DOMAIN })),
    ).toBe('rejected_before_accept/domain_quarantined')
    expect(provider.control.readings().syncs).toContainEqual({
      domain: DOMAIN,
      synced: 1,
      failed: 1,
    })
  })

  it('refuses to register in a system domain, new or known, until a restart', async () => {
    const provider = await start()
    await ready(provider, [TENANT_B, DOMAIN_B], [SYSTEM, SYSTEM_DOMAIN])
    await write(provider, 'a')
    failing = true
    expect(await provider.control.sync()).toEqual({ kind: 'unknown', diagnostic: 'sync_failed' })
    failing = false
    for (const domain of [SYSTEM_DOMAIN, 'domain-system-new'])
      expect(await register(provider, SYSTEM, domain)).toBe(
        'rejected_before_accept/domain_quarantined',
      )
    expect(await register(provider, TENANT_B, DOMAIN_B)).toBe('registered')
    providers.length = 0
    await provider.control.close({ initiator: 'assembly' }).catch(() => undefined)
    const restarted = await start()
    for (const domain of [SYSTEM_DOMAIN, 'domain-system-new'])
      expect(await register(restarted, SYSTEM, domain)).toBe('registered')
  })

  it('leaves another tenant as it was', async () => {
    const provider = await start()
    await ready(provider, [TENANT_B, DOMAIN_B])
    await write(provider, 'a')
    failing = true
    await provider.control.sync({ tenant: 'tenant-a' })
    failing = false
    expect(
      (await write(provider, 'b', { scope: TENANT_B, transactionDomain: DOMAIN_B })).kind,
    ).toBe('committed')
    expect(await provider.control.sync({ tenant: 'tenant-b' })).toEqual({ kind: 'synced' })
  })
})

describe('close', () => {
  it('syncs what no sync covered before it answers closed', async () => {
    const provider = await start()
    await ready(provider)
    await write(provider, 'a')
    expect(await provider.control.close({ initiator: 'assembly' })).toEqual({ kind: 'closed' })
    expect(synced).toEqual([fileOf(DOMAIN)])
    expect(await provider.control.sync()).toEqual({ kind: 'synced' })
    expect(synced).toHaveLength(1)
  })

  it('throws when what took effect could not be synced', async () => {
    const provider = await start()
    await ready(provider)
    await write(provider, 'a')
    failing = true
    await expect(provider.control.close({ initiator: 'assembly' })).rejects.toThrow(/sync_failed/)
  })
})
