import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DomainRef, StandDomain, StorageControl } from '@omne-harness/sql-contract'
import { StorageHostService, type StorageService } from '@omne-harness/sql-contract/cordis'
import { SqliteStorageServicePlugin, unitsOf } from '../src/cordis.ts'
import { noticesOf } from '../src/notices.ts'
import { connectStorage, serveStorage } from '../src/service.ts'
import {
  buildMaterials,
  commitRequest,
  createProvider,
  defaultConfig,
  identity,
  leases,
  makeWorkspace,
  registration,
  TENANT_A,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

const OWNED = 'session/tenant-a/one'
const owned: DomainRef = { scope: TENANT_A, transactionDomain: OWNED }

let workspace: Workspace
let built: Built
let provider: Provider
let socket: string
let server: Awaited<ReturnType<typeof serveStorage>>
let attached: StorageControl[]
let contexts: Context[]

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
  provider = await createProvider(workspace, built)
  socket = join(workspace.root, 'storage.sock')
  server = await serveStorage({
    socket,
    storage: provider.storage,
    sync: scope => provider.control.sync(scope),
    unlink: path => rmSync(path, { force: true }),
  })
  attached = []
  contexts = []
})

afterEach(async () => {
  for (const control of attached) await control.close({ initiator: 'disposal' })
  await server.close()
  await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

class TestHost extends StorageHostService {
  readonly materials = built.catalog
  readonly closeLeases = leases
  readonly attachControl = (control: StorageControl): void => {
    attached.push(control)
  }
}

let seq = 0
async function worker(config: Readonly<{ holder?: string }> = {}): Promise<StorageService> {
  const holder = config.holder ?? `worker-${String(++seq)}`
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(TestHost)
  await ctx.plugin(SqliteStorageServicePlugin, {
    socket,
    holder,
    local: defaultConfig(workspace.storageRoot),
    unitPort: { prefix: join(workspace.root, 'u-'), suffix: '.sock' },
  })
  return ctx.get('storage') as StorageService
}

const standOf = (storage: StorageService): StandDomain => unitsOf(storage).stand

describe('the storage a worker assembles from the storage service', () => {
  it('sends shared-domain registration and commits to the service, while exposing unit primitives', async () => {
    const storage = await worker({ holder: 'worker-0' })
    expect((await storage.registerCombination(registration(built))).kind).toBe('registered')
    expect((await storage.commit(commitRequest(built))).kind).toBe('committed')
    expect((await provider.storage.query(identity())).kind).toBe('committed')
    expect(unitsOf(storage).peers.self).toBe('worker-0')
  })

  it('stands on a domain through the storage of its tree, under the name of this process', async () => {
    const storage = await worker({ holder: 'worker-1' })
    const unit = {
      scope: { kind: 'tenant', tenant: 'tenant-a' },
      transactionDomain: 'unit/tenant',
    } as const
    expect(await standOf(storage)?.(unit)).toMatchObject({
      kind: 'opened',
      epoch: 1,
      lastByOthers: 0,
    })
    expect(storage.holding?.(unit)).toBe(1)
    const other = await worker({ holder: 'worker-2' })
    expect(await standOf(other)?.(unit)).toMatchObject({ kind: 'held', owner: 'worker-1' })
  })

  it('hears through the storage of its tree a commit another worker sent to the service', async () => {
    const here = await worker()
    const other = await worker()
    const told: unknown[] = []
    const stop = noticesOf(here)?.subscribe(notice => told.push(notice))
    expect(stop).toBeTypeOf('function')
    await other.registerCombination(registration(built))
    expect((await here.registerCombination(registration(built))).kind).toBe('registered')
    expect((await other.commit(commitRequest(built))).kind).toBe('committed')
    await vi.waitFor(() => expect(told.some(notice => 'seq' in (notice as object))).toBe(true))
    stop?.()
  })

  it('gives the host a control that reaches the service, with no readings of its own', async () => {
    await worker()
    const [control] = attached
    if (control === undefined) throw new Error('the host was given no control')
    expect(control.readings()).toMatchObject({
      reads: [],
      commits: [],
      participants: [],
      queries: [],
      syncs: [],
    })
    expect(control.assemblyReportSettled()).toBeUndefined()
    expect((await control.sync()).kind).toBe('synced')
    expect(await control.close({ initiator: 'disposal' })).toEqual({ kind: 'closed' })
  })

  it('holds a domain of one owner under the name of this process, at the epoch the service gave', async () => {
    const storage = await worker({ holder: 'worker-1' })
    expect(storage.holding?.(owned)).toBeUndefined()
    expect(
      (await storage.registerCombination(registration(built, { transactionDomain: OWNED }))).kind,
    ).toBe('registered')
    expect(await storage.hold?.(owned)).toEqual({ kind: 'opened', epoch: 1 })
    expect(storage.holding?.(owned)).toBe(1)
    const other = await connectStorage(socket)
    try {
      expect(await other.open(`tenant-a/${OWNED}`, 'worker-2')).toEqual({
        kind: 'held',
        epoch: 1,
        owner: 'worker-1',
      })
    } finally {
      other.close()
    }
  })
})
