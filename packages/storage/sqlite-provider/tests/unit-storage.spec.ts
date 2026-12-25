// The storage of a worker that holds units: an owner's domain is kept in the worker, the rest in the service.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  sessionDomainOf,
  type CommitNotice,
  type DomainRef,
  type StorageReadings,
} from '@omne-harness/sql-contract'
import { domainFileOf } from '../src/domain-file.ts'
import { leaseKeyOf } from '../src/leases.ts'
import { noticesOf } from '../src/notices.ts'
import type { OwnerDomains } from '../src/provider.ts'
import { connectStorage, serveStorage, type ServiceStorage } from '../src/service.ts'
import { unitStorage, type UnitStorage } from '../src/unit-storage.ts'
import { buildReadMaterials, readRequest, summary } from './read-support.ts'
import {
  TENANT_A,
  command,
  commitRequest,
  createProvider,
  identity,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

const UNIT = 'session/tenant-a/one'
const SHARED = 'tenant/tenant-a'
const unit: DomainRef = { scope: TENANT_A, transactionDomain: UNIT }
const KEY = leaseKeyOf(TENANT_A, UNIT)

type Created = Awaited<ReturnType<typeof createProvider>> & Readonly<{ owned: OwnerDomains }>
type Worker = Readonly<{ storage: UnitStorage; local: Created; service: ServiceStorage }>

let workspace: Workspace
let built: Built
let shared: Created
let server: Awaited<ReturnType<typeof serveStorage>> | null
let socket: string
let workers: Worker[]
/** The holders a worker reads through, as the unit ports of the assembly would give them. */
let peers: Map<string, Worker>

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace, {})
  shared = (await createProvider(workspace, built)) as Created
  socket = join(workspace.root, 'storage.sock')
  server = await serveStorage({
    socket,
    storage: shared.storage,
    sync: scope => shared.control.sync(scope),
    unlink: path => rmSync(path, { force: true }),
  })
  workers = []
  peers = new Map()
})

afterEach(async () => {
  for (const worker of workers.splice(0)) {
    worker.service.close()
    await worker.local.control.close({ initiator: 'disposal' }).catch(() => undefined)
  }
  await server?.close()
  await shared.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

async function worker(owner: string, reach = true): Promise<Worker> {
  const local = (await createProvider(workspace, built, {
    writeSetLingerMs: 60_000,
    exclusiveOwnerDomains: true,
  })) as Created
  const service = await connectStorage(socket, { holder: { owner, claims: () => false } })
  const storage = unitStorage({
    local: { storage: local.storage, sync: local.control.sync, ...local.owned },
    service,
    peer: (name: string) => (reach ? peers.get(name)?.local.storage : undefined),
  })
  const made = { storage, local, service }
  workers.push(made)
  peers.set(owner, made)
  return made
}

const note = (key: string, domain: string) =>
  commitRequest(built, {
    identity: identity({ operationKey: key, transactionDomain: domain }),
    commands: [command('ledger', { note: key })],
  })

const committedIn = (readings: StorageReadings, domain: string): number =>
  readings.commits
    .filter(item => item.domain === domain)
    .reduce((sum, item) => sum + (item.operations ?? 0), 0)

const syncedIn = (readings: StorageReadings, domain: string): number =>
  readings.syncs.filter(item => item.domain === domain).reduce((sum, item) => sum + item.synced, 0)

function filesUnder(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(name => !name.endsWith('-wal') && !name.endsWith('-shm'))
    .sort()
}

function probe(domain: string): 'open' | 'locked' {
  const other = new DatabaseSync(domainFileOf(workspace.storageRoot, domain), {
    timeout: 0,
    readOnly: true,
  })
  try {
    other.prepare('select count(*) from sqlite_master').get()
    return 'open'
  } catch (error) {
    if (((error as { errcode?: number }).errcode ?? 0) % 256 === 5) return 'locked'
    throw error
  } finally {
    other.close()
  }
}

async function holding(owner: string): Promise<Worker> {
  const made = await worker(owner)
  const registered = await made.storage.registerCombination(
    registration(built, { transactionDomain: UNIT }),
  )
  expect(registered.kind).toBe('registered')
  return made
}

describe('the storage of a worker that holds units', () => {
  it('keeps the domain of a unit in the worker, under the lock, and tells the service only whose it is', async () => {
    const a = await holding('worker-1')
    expect((await a.storage.commit(note('a', UNIT))).kind).toBe('committed')
    expect(committedIn(a.local.control.readings(), UNIT)).toBe(1)
    expect(committedIn(shared.control.readings(), UNIT)).toBe(0)
    expect(probe(UNIT)).toBe('locked')
    expect(await a.service.ownerOf(KEY)).toEqual({ owner: 'worker-1', live: true })
  })

  it('sends a domain that others read to the storage service', async () => {
    const a = await worker('worker-1')
    await a.storage.registerCombination(registration(built, { transactionDomain: SHARED }))
    expect((await a.storage.commit(note('a', SHARED))).kind).toBe('committed')
    expect(committedIn(shared.control.readings(), SHARED)).toBe(1)
    expect(committedIn(a.local.control.readings(), SHARED)).toBe(0)
  })

  it('writes nothing to a unit another worker holds, and says the outcome is unknown', async () => {
    const a = await holding('worker-1')
    const b = await worker('worker-2')
    const refused = await b.storage.commit(note('b', UNIT))
    expect(refused).toMatchObject({ kind: 'unknown', diagnostic: 'epoch_not_current' })
    expect(committedIn(a.local.control.readings(), UNIT)).toBe(0)
    expect(committedIn(b.local.control.readings(), UNIT)).toBe(0)
    expect(await b.storage.holdDomain(unit)).toEqual({ kind: 'held', epoch: 1, owner: 'worker-1' })
  })

  it('reads a unit another worker holds through that worker', async () => {
    const a = await holding('worker-1')
    await a.storage.commit(note('a', UNIT))
    const b = await worker('worker-2')
    const read = await b.storage.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(read).toMatchObject({ kind: 'read', output: { count: 1 } })
    expect(b.storage.heldDomain(unit)).toBeUndefined()
  })

  it('says a unit held elsewhere is unavailable to a worker that cannot reach its holder', async () => {
    await holding('worker-1')
    const b = await worker('worker-2', false)
    const read = await b.storage.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(summary(read)).toBe('unavailable/domain_unavailable')
    expect(read).toMatchObject({ diagnostic: 'unit_held_elsewhere' })
  })

  it('claims nothing by reading: a unit nobody holds stays nobody’s', async () => {
    const a = await holding('worker-1')
    expect(await a.local.owned.release(UNIT)).toBe(true)
    expect(await a.service.release(KEY)).toBe(true)
    const b = await worker('worker-2')
    const read = await b.storage.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(read).toMatchObject({ kind: 'unavailable', diagnostic: 'unit_not_held' })
    expect(await b.service.ownerOf(KEY)).toBeNull()
    expect(probe(UNIT)).toBe('open')
  })

  it('opens a unit nobody holds for a read that opens, and holds it from then on', async () => {
    const a = await holding('worker-1')
    await a.storage.commit(note('a', UNIT))
    await a.local.control.sync()
    expect(await a.local.owned.release(UNIT)).toBe(true)
    expect(await a.service.release(KEY)).toBe(true)
    const b = await worker('worker-2')
    const read = await b.storage.read(readRequest('rows', { limit: 5 }, UNIT), {
      opensAtRest: true,
    })
    expect(read).toMatchObject({ kind: 'read', output: { count: 1 } })
    expect(await b.service.ownerOf(KEY)).toEqual({ owner: 'worker-2', live: true })
  })

  it('creates nothing and claims nothing for a read that opens a unit never written', async () => {
    const b = await worker('worker-2')
    const read = await b.storage.read(readRequest('rows', { limit: 5 }, UNIT), {
      opensAtRest: true,
    })
    expect(read).toMatchObject({ kind: 'unavailable', diagnostic: 'unit_not_held' })
    expect(await b.service.ownerOf(KEY)).toBeNull()
    expect(existsSync(domainFileOf(workspace.storageRoot, UNIT))).toBe(false)
  })

  it('says whether a unit was ever written by its file, and opens, holds and creates nothing to say so', async () => {
    const b = await worker('worker-2')
    expect(await b.storage.present(unit)).toBe('missing')
    expect(existsSync(domainFileOf(workspace.storageRoot, UNIT))).toBe(false)
    expect(await b.service.ownerOf(KEY)).toBeNull()
    const a = await holding('worker-1')
    await a.storage.commit(note('a', UNIT))
    expect(await b.storage.present(unit)).toBe('present')
    expect(b.storage.heldDomain(unit)).toBeUndefined()
  })

  it('says missing for any session never written, whatever its name, and leaves the root and the ledger as they were (W3-6)', async () => {
    const b = await worker('worker-2')
    const before = filesUnder(workspace.root)
    const seen = new Set<string>()
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 300, unit: 'grapheme' }),
        async name => {
          const domain = sessionDomainOf('tenant-a', name)
          seen.add(domain)
          const ref = { scope: TENANT_A, transactionDomain: domain }
          expect(await b.storage.present(ref)).toBe('missing')
          expect(await b.service.ownerOf(leaseKeyOf(TENANT_A, domain))).toBeNull()
        },
      ),
      { numRuns: 200 },
    )
    expect(filesUnder(workspace.root)).toEqual(before)
    console.info(`W3-6 session names: ${String(seen.size)} distinct domains`)
  })

  it('holds a unit only while it holds its lock: the lease alone proves nothing', async () => {
    const a = await worker('worker-1')
    expect(await a.storage.holdDomain(unit)).toEqual({ kind: 'opened', epoch: 1 })
    expect(a.storage.heldDomain(unit)).toBeUndefined()
    await a.storage.registerCombination(registration(built, { transactionDomain: UNIT }))
    expect(a.storage.heldDomain(unit)).toBe(1)
    expect(await a.local.owned.release(UNIT)).toBe(true)
    expect(a.storage.heldDomain(unit)).toBeUndefined()
    expect((await a.storage.commit(note('again', UNIT))).kind).toBe('committed')
    expect(a.storage.heldDomain(unit)).toBe(1)
  })

  it('names the file its lock is on for a unit it holds, and nothing for one it does not hold or a shared domain', async () => {
    const a = await holding('worker-1')
    const b = await worker('worker-2')
    const stats = statSync(domainFileOf(workspace.storageRoot, UNIT))
    expect(a.storage.heldFile(unit)).toEqual({ dev: Number(stats.dev), ino: Number(stats.ino) })
    expect(b.storage.heldFile(unit)).toBeUndefined()
    expect(a.storage.heldFile({ scope: TENANT_A, transactionDomain: SHARED })).toBeUndefined()
    expect(await a.local.owned.release(UNIT)).toBe(true)
    expect(a.storage.heldFile(unit)).toBeUndefined()
  })

  it('passes the gate on its own units alone: what the service keeps is on disk when answered', async () => {
    const a = await holding('worker-1')
    await a.storage.commit(note('a', UNIT))
    const before = syncedIn(a.local.control.readings(), UNIT)
    await server?.close()
    server = null
    expect((await a.storage.sync()).kind).toBe('synced')
    expect(syncedIn(a.local.control.readings(), UNIT)).toBe(before + 1)
  })

  it('puts its own units on disk before a write to a system domain leaves for the service', async () => {
    const a = await holding('worker-1')
    const system = { scope: { kind: 'system' }, transactionDomain: 'system.one' } as const
    expect((await a.storage.registerCombination(registration(built, system))).kind).toBe(
      'registered',
    )
    await a.storage.commit(note('a', UNIT))
    const before = syncedIn(a.local.control.readings(), UNIT)
    const written = await a.storage.commit(
      commitRequest(built, { identity: identity({ operationKey: 's', ...system }) }),
    )
    expect(written.kind).toBe('committed')
    expect(syncedIn(a.local.control.readings(), UNIT)).toBe(before + 1)
    expect(committedIn(shared.control.readings(), 'system.one')).toBe(1)
  })

  it('leaves its own units as they are for a write to a domain of the tenant', async () => {
    const a = await holding('worker-1')
    await a.storage.registerCombination(registration(built, { transactionDomain: SHARED }))
    await a.storage.commit(note('a', UNIT))
    const before = syncedIn(a.local.control.readings(), UNIT)
    await a.storage.commit(note('b', SHARED))
    expect(syncedIn(a.local.control.readings(), UNIT)).toBe(before)
  })

  it('tells a subscriber what committed in its own units and in the service', async () => {
    const a = await holding('worker-1')
    await a.storage.registerCombination(registration(built, { transactionDomain: SHARED }))
    const heard: string[] = []
    noticesOf(a.storage)?.subscribe((notice: CommitNotice) => {
      if ('domain' in notice) heard.push(notice.domain.transactionDomain)
    })
    await a.storage.commit(note('a', UNIT))
    await a.storage.commit(note('b', SHARED))
    for (let tries = 0; tries < 2000 && !heard.includes(SHARED); tries += 1)
      await new Promise(resolve => setImmediate(resolve))
    expect([...new Set(heard)].sort()).toEqual([UNIT, SHARED].sort())
  })

  it('answers a query of a unit it holds, and unknown for a unit another worker holds', async () => {
    const a = await holding('worker-1')
    expect((await a.storage.commit(note('a', UNIT))).kind).toBe('committed')
    const asked = identity({ operationKey: 'a', transactionDomain: UNIT })
    expect((await a.storage.query(asked)).kind).toBe('committed')
    const b = await worker('worker-2')
    expect(await b.storage.query(asked)).toEqual({
      kind: 'unknown',
      identity: asked,
      diagnostic: 'epoch_not_current',
    })
  })

  it('registers nothing in a unit another worker holds, and says the outcome is unknown', async () => {
    await holding('worker-1')
    const b = await worker('worker-2')
    const asked = registration(built, { transactionDomain: UNIT })
    expect(await b.storage.registerCombination(asked)).toEqual({
      kind: 'unknown',
      key: {
        scope: asked.scope,
        transactionDomain: UNIT,
        combinationVersion: asked.combinationVersion,
      },
      diagnostic: 'epoch_not_current',
    })
  })

  it('holds a domain that is not a unit through the service alone, and opens nothing for it here', async () => {
    const a = await worker('worker-1')
    const tenant: DomainRef = { scope: TENANT_A, transactionDomain: SHARED }
    expect(await a.storage.holdDomain(tenant)).toEqual({ kind: 'opened', epoch: 1 })
    expect(a.storage.heldDomain(tenant)).toBe(1)
    expect(a.local.owned.opens(SHARED)).toBe(0)
  })

  it('keeps a unit it claimed while another domain was let go: it is written and read, also after its writer idled out', async () => {
    const a = await worker('worker-1')
    const other = leaseKeyOf(TENANT_A, 'session/tenant-a/other')
    await a.service.hold(other)
    const registering = a.storage.registerCombination(
      registration(built, { transactionDomain: UNIT }),
    )
    await a.service.release(other)
    expect((await registering).kind).toBe('registered')
    expect(a.service.holding(KEY)).toBe(1)
    expect((await a.storage.commit(note('first', UNIT))).kind).toBe('committed')
    await a.local.control.sync()
    expect(await a.local.owned.rest(UNIT)).toBe(true)
    expect((await a.storage.read(readRequest('rows', { limit: 5 }, UNIT))).kind).toBe('read')
    expect((await a.storage.commit(note('second', UNIT))).kind).toBe('committed')
  })

  it('reads a unit it never let go after its writer idled out and the service started over', async () => {
    const a = await holding('worker-1')
    await a.storage.commit(note('first', UNIT))
    await a.local.control.sync()
    expect(await a.local.owned.rest(UNIT)).toBe(true)
    await server?.close()
    for (let tries = 0; tries < 2000 && a.service.holding(KEY) !== undefined; tries += 1)
      await new Promise(resolve => setImmediate(resolve))
    expect(a.service.holding(KEY)).toBeUndefined()
    server = await serveStorage({
      socket,
      storage: shared.storage,
      sync: scope => shared.control.sync(scope),
      unlink: path => rmSync(path, { force: true }),
    })
    expect((await a.storage.read(readRequest('rows', { limit: 5 }, UNIT))).kind).toBe('read')
    expect((await a.storage.commit(note('second', UNIT))).kind).toBe('committed')
  })

  it('reads a unit whose claim is on its way once the claim is settled', async () => {
    const a = await worker('worker-1', false)
    await a.storage.registerCombination(registration(built, { transactionDomain: UNIT }))
    await a.storage.commit(note('first', UNIT))
    await a.local.control.sync()
    await a.local.owned.rest(UNIT)
    await a.service.release(KEY)
    const claiming = a.storage.commit(note('second', UNIT))
    const read = await a.storage.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(read.kind).toBe('read')
    expect((await claiming).kind).toBe('committed')
  })

  it('says the service is gone for a unit it holds no longer and cannot ask about', async () => {
    await holding('worker-1')
    const b = await worker('worker-2')
    await server?.close()
    server = null
    const read = await b.storage.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(read).toMatchObject({
      kind: 'unavailable',
      reason: 'domain_unavailable',
      diagnostic: 'storage_service_gone',
    })
  })

  it('stops telling a subscriber that left, about its own units and about the service alike', async () => {
    const a = await holding('worker-1')
    await a.storage.registerCombination(registration(built, { transactionDomain: SHARED }))
    const first: string[] = []
    const last: string[] = []
    const leave = noticesOf(a.storage)?.subscribe((notice: CommitNotice) => {
      if ('domain' in notice) first.push(notice.domain.transactionDomain)
    })
    noticesOf(a.storage)?.subscribe((notice: CommitNotice) => {
      if ('domain' in notice) last.push(notice.domain.transactionDomain)
    })
    leave?.()
    await a.storage.commit(note('a', UNIT))
    await a.storage.commit(note('b', SHARED))
    for (let tries = 0; tries < 2000 && !last.includes(SHARED); tries += 1)
      await new Promise(resolve => setImmediate(resolve))
    expect([...new Set(last)].sort()).toEqual([UNIT, SHARED].sort())
    expect(first).toEqual([])
  })
})
