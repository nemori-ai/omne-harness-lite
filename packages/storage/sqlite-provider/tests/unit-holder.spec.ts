// The storage plugin of a worker that holds units, as two workers and one storage service assemble it.
import { Context } from '@deepseek-ai/cordis'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DomainRef, StorageControl } from '@omne-harness/sql-contract'
import { StorageHostService, type StorageService } from '@omne-harness/sql-contract/cordis'
import { ALONE, SqliteStoragePlugin, SqliteStorageServicePlugin, unitsOf } from '../src/cordis.ts'
import { noticesOf } from '../src/notices.ts'
import { domainFileOf } from '../src/domain-file.ts'
import { connectStorage, serveStorage } from '../src/service.ts'
import { buildReadMaterials, readRequest } from './read-support.ts'
import {
  TENANT_A,
  command,
  commitRequest,
  createProvider,
  defaultConfig,
  identity,
  leases,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

const UNIT = 'session/tenant-a/one'
const unit: DomainRef = { scope: TENANT_A, transactionDomain: UNIT }

let workspace: Workspace
let built: Built
let shared: Awaited<ReturnType<typeof createProvider>>
let server: Awaited<ReturnType<typeof serveStorage>>
let socket: string
let attached: StorageControl[]
let contexts: Context[]

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace, {})
  shared = await createProvider(workspace, built)
  socket = join(workspace.root, 's.sock')
  server = await serveStorage({
    socket,
    storage: shared.storage,
    unlink: path => rmSync(path, { force: true }),
  })
  attached = []
  contexts = []
})

afterEach(async () => {
  for (const control of attached.splice(0))
    await control.close({ initiator: 'disposal' }).catch(() => undefined)
  await server.close()
  await shared.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

const portOf = (holder: string): string => join(workspace.root, `u-${holder}.sock`)

async function worker(holder: string, workerLimit?: number): Promise<StorageService> {
  class Host extends StorageHostService {
    readonly materials = built.catalog
    readonly closeLeases = leases
    readonly attachControl = (control: StorageControl): void => {
      attached.push(control)
    }
  }
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Host)
  await ctx.plugin(SqliteStorageServicePlugin, {
    socket,
    holder,
    local: { ...defaultConfig(workspace.storageRoot), writeSetLingerMs: 60_000 },
    unitPort: { prefix: join(workspace.root, 'u-'), suffix: '.sock' },
    ...(workerLimit === undefined ? {} : { workerLimit }),
  })
  return ctx.get('storage') as StorageService
}

const note = (key: string) =>
  commitRequest(built, {
    identity: identity({ operationKey: key, transactionDomain: UNIT }),
    commands: [command('ledger', { note: key })],
  })

function probe(): 'open' | 'locked' {
  const other = new DatabaseSync(domainFileOf(workspace.storageRoot, UNIT), {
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

async function held(holder: string): Promise<StorageService> {
  const storage = await worker(holder)
  const registered = await storage.registerCombination(
    registration(built, { transactionDomain: UNIT }),
  )
  expect(registered.kind).toBe('registered')
  expect((await storage.commit(note('a'))).kind).toBe('committed')
  return storage
}

describe('the storage plugin of a worker that holds units', () => {
  it('lets the plugins of one worker ask those of another by its holder name, on the port its units are read on', async () => {
    const a = unitsOf(await worker('w1')).peers
    const b = unitsOf(await worker('w2')).peers
    b.answer('greet', async asking => ({ heard: asking }))
    expect([a.self, b.self]).toEqual(['w1', 'w2'])
    expect(await a.ask('w2', 'greet', 'hello')).toEqual({
      kind: 'answered',
      answer: { heard: 'hello' },
    })
    expect(() => unitsOf(shared.storage)).toThrow('not made by sqlite-provider')
  })

  it('reads a unit at rest through the worker it belongs to, which opens it only for a read that opens', async () => {
    await held('w1')
    for (const control of attached.splice(0)) await control.close({ initiator: 'disposal' })
    const again = await worker('w1')
    const other = await worker('w2')
    const asked = () => readRequest('rows', { limit: 5 }, UNIT)
    expect(await other.read(asked())).toMatchObject({ diagnostic: 'unit_not_held' })
    expect(unitsOf(again).holding(unit)).toBeUndefined()
    expect(await other.read(asked(), { opensAtRest: true })).toMatchObject({
      kind: 'read',
      output: { count: 1 },
    })
    expect(await unitsOf(other).peers.holderOf(unit)).toEqual({ owner: 'w1', live: true })
  })

  it('gives the standalone plugin the same unit primitives: every unit belongs to it alone, and no other process answers', async () => {
    class Host extends StorageHostService {
      readonly materials = built.catalog
      readonly closeLeases = leases
      readonly attachControl = (control: StorageControl): void => {
        attached.push(control)
      }
    }
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Host)
    await ctx.plugin(SqliteStoragePlugin, defaultConfig(join(workspace.root, 'alone-store')))
    const storage = ctx.get('storage') as StorageService
    const u = unitsOf(storage)
    expect(u.peers.self).toBe(ALONE)
    expect(await u.hold(unit)).toEqual({ kind: 'opened', epoch: 1 })
    expect(u.holding(unit)).toBe(1)
    expect(await u.stand(unit)).toMatchObject({ kind: 'opened', epoch: 1, lastByOthers: 0 })
    expect(await u.position(unit.scope)).toMatchObject({ kind: 'at', position: { seq: 0 } })
    expect(await u.present(unit)).toBe('missing')
    expect(await u.leftBy('worker-2')).toEqual([])
    expect(await u.peers.holderOf(unit)).toEqual({ owner: ALONE, live: true })
    u.peers.answer('ping', async v => ({ echo: v }))
    expect(await u.peers.ask(ALONE, 'ping', 7)).toEqual({ kind: 'answered', answer: { echo: 7 } })
    expect(await u.peers.ask('worker-2', 'ping', 7)).toEqual({
      kind: 'unknown',
      diagnostic: 'unit_holder_unreachable',
    })
    expect(u.heldFile(unit)).toBeUndefined()
    expect(u.letGo({ may: async () => true, gone: () => undefined })()).toBeUndefined()
    const heard: unknown[] = []
    const stop = u.notices.subscribe(notice => heard.push(notice))
    await storage.registerCombination(registration(built, { transactionDomain: UNIT }))
    expect((await storage.commit(note('alone'))).kind).toBe('committed')
    expect(heard).toEqual([expect.objectContaining({ domain: unit, own: true, seq: 1 })])
    expect(await u.present(unit)).toBe('present')
    expect(u.heldFile(unit)).toBeUndefined()
    stop()
  })

  it('hands the Worker slots of the storage it keeps to the plugins of its tree, starting at the limit it was given', async () => {
    const most = defaultConfig(workspace.storageRoot).maxWorkers
    expect(unitsOf(await worker('w1')).workers.state()).toEqual({
      limit: most,
      used: 0,
      waiting: 0,
    })
    const limited = unitsOf(await worker('w2', 7)).workers
    expect(limited.state()).toEqual({ limit: 7, used: 0, waiting: 0 })
    await limited.limit(9)
    expect(limited.state().limit).toBe(9)
  })

  it('tells any worker who holds a unit now, as the storage service has it, and that nobody does when none holds it', async () => {
    const a = await held('w1')
    const b = await worker('w2')
    const other: DomainRef = { scope: TENANT_A, transactionDomain: 'session/tenant-a/two' }
    for (const peers of [unitsOf(a).peers, unitsOf(b).peers]) {
      expect(await peers?.holderOf(unit)).toEqual({ owner: 'w1', live: true })
      expect(await peers?.holderOf(other)).toBeNull()
    }
  })

  it('holds the unit under the lock, and says so through the storage service of the tree', async () => {
    const a = await held('w1')
    expect(probe()).toBe('locked')
    expect(a.holding?.(unit)).toBe(1)
    const b = await worker('w2')
    expect(await b.hold?.(unit)).toEqual({ kind: 'held', epoch: 1, owner: 'w1' })
    expect(b.holding?.(unit)).toBeUndefined()
  })

  it('stands on a domain the storage service keeps, through the storage service of the tree', async () => {
    const a = await worker('w1')
    const b = await worker('w2')
    const kept = { scope: unit.scope, transactionDomain: 'unit/tenant' }
    expect(await unitsOf(a).stand(kept)).toMatchObject({ kind: 'opened', epoch: 1 })
    expect(await unitsOf(b).stand(kept)).toMatchObject({ kind: 'held', epoch: 1, owner: 'w1' })
  })

  it('hears through the storage of its tree its own commit of a unit it holds', async () => {
    const storage = await worker('w1')
    const told: unknown[] = []
    const stop = noticesOf(storage)?.subscribe(notice => told.push(notice))
    expect(stop).toBeTypeOf('function')
    await storage.registerCombination(registration(built, { transactionDomain: UNIT }))
    expect((await storage.commit(note('a'))).kind).toBe('committed')
    expect(told.some(notice => 'seq' in (notice as object))).toBe(true)
    stop?.()
  })

  it('answers another worker’s read of its unit on its unit port', async () => {
    await held('w1')
    const b = await worker('w2')
    const read = await b.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(read).toMatchObject({ kind: 'read', output: { count: 1 } })
  })

  it('answers only reads on its unit port, and only of the units it holds the lock of', async () => {
    await held('w1')
    const port = await connectStorage(portOf('w1'))
    try {
      await expect(port.commit(note('b'))).rejects.toThrow('the unit port answers reads only')
      const other = await port.read(readRequest('rows', { limit: 5 }, 'session/tenant-a/two'))
      expect(other).toMatchObject({ kind: 'unavailable', diagnostic: 'unit_not_held' })
      expect((await port.read(readRequest('rows', { limit: 5 }, UNIT))).kind).toBe('read')
    } finally {
      port.close()
    }
  })

  it('lets the lock and the port go with its fiber: the unit is then nobody’s to read', async () => {
    await held('w1')
    const b = await worker('w2')
    await contexts[0]?.fiber.dispose()
    expect(probe()).toBe('open')
    const read = await b.read(readRequest('rows', { limit: 5 }, UNIT))
    expect(read).toMatchObject({ kind: 'unavailable', diagnostic: 'unit_not_held' })
    await expect(connectStorage(portOf('w1'))).rejects.toThrow()
  })
})
