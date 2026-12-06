import { readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommitNotice } from '@omne-harness/sql-contract'
import { connectStorage, dispatchStorage, serveStorage } from '../src/service.ts'
import { domainFileOf } from '../src/domain-file.ts'
import { noticesOf } from '../src/notices.ts'
import {
  buildMaterials,
  commitRequest,
  createProvider,
  identity,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built
let provider: Provider
let sockets: string[]
let servers: Awaited<ReturnType<typeof serveStorage>>[]

/** Yields to the sockets until `done`; the timers of this suite are fake, so it does not sleep. */
async function waitFor(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 2000; tries += 1) {
    if (done()) return
    await new Promise(resolve => setImmediate(resolve))
  }
  throw new Error('the notice never came')
}

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
  provider = await createProvider(workspace, built)
  sockets = []
  servers = []
})

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const socket of sockets.splice(0)) rmSync(socket, { force: true })
  await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

async function served(): Promise<
  ReturnType<typeof connectStorage> extends Promise<infer T> ? T : never
> {
  const socket = join(workspace.root, `storage-${String(sockets.length)}.sock`)
  sockets.push(socket)
  const server = await serveStorage({
    socket,
    storage: provider.storage,
    unlink: path => rmSync(path, { force: true }),
  })
  servers.push(server)
  return connectStorage(socket)
}

describe('the storage service', () => {
  it('answers the registration and the commit a worker asks for', async () => {
    const storage = await served()
    const registered = await storage.registerCombination(registration(built))
    expect(registered.kind).toBe('registered')
    const committed = await storage.commit(commitRequest(built))
    expect(committed.kind).toBe('committed')
    const queried = await storage.query(identity())
    expect(queried.kind).toBe('committed')
    expect(queried.kind === 'committed' && queried.identity).toEqual(
      committed.kind === 'committed' && committed.identity,
    )
  })

  it('answers a second commit with the same operation key as the first', async () => {
    const storage = await served()
    await storage.registerCombination(registration(built))
    const first = await storage.commit(commitRequest(built))
    const again = await storage.commit(commitRequest(built))
    expect(first.kind === 'committed' && first.recalled).toBe(false)
    expect(again.kind === 'committed' && again.recalled).toBe(true)
    expect(again.kind === 'committed' && again.identity).toEqual(identity())
  })

  it('answers unknown, under the identity it was given, to a call whose service went away', async () => {
    const storage = await served()
    const [server] = servers.splice(0)
    await server?.close()
    const committed = await storage.commit(commitRequest(built))
    expect(committed).toMatchObject({ kind: 'unknown', identity: identity() })
    const queried = await storage.query(identity())
    expect(queried).toMatchObject({ kind: 'unknown', identity: identity() })
  })

  it('says unknown to a commit in flight when the service drops the connection', async () => {
    const socket = join(workspace.root, 'dropping.sock')
    sockets.push(socket)
    const dropping = createServer(connection => {
      connection.once('data', () => connection.destroy())
    })
    await new Promise<void>(resolve => dropping.listen(socket, resolve))
    const storage = await connectStorage(socket)
    const committed = await storage.commit(commitRequest(built))
    expect(committed).toMatchObject({ kind: 'unknown', identity: identity() })
    await new Promise<void>(resolve => dropping.close(() => resolve()))
  })

  it('tells a subscriber over the socket what a commit changed, numbered per domain', async () => {
    const storage = await served()
    const seen: CommitNotice[] = []
    const stop = noticesOf(storage)?.subscribe(notice => seen.push(notice))
    await storage.registerCombination(registration(built))
    await storage.commit(commitRequest(built))
    await waitFor(() => seen.some(notice => !('kind' in notice)))
    expect(seen[0]).toEqual({ kind: 'resubscribed' })
    const changed = seen.find(notice => !('kind' in notice))
    expect(changed).toMatchObject({
      domain: { scope: { kind: 'tenant', tenant: 'tenant-a' }, transactionDomain: 'domain-a' },
      seq: 1,
    })
    stop?.()
  })

  it('registers a new tenant once when two processes ask at the same moment', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    const both = await Promise.all([
      first.registerCombination(registration(built)),
      second.registerCombination(registration(built)),
    ])
    expect(both.map(result => result.kind)).toEqual(['registered', 'registered'])
    const domains = readdirSync(join(workspace.storageRoot, 'domains')).filter(name =>
      name.endsWith('.sqlite'),
    )
    expect(domains).toEqual([`${Buffer.from('domain-a', 'utf8').toString('hex')}.sqlite`])
    expect(domainFileOf(workspace.storageRoot, 'domain-a')).toContain(domains[0] ?? '')
    second.close()
  })

  it('passes the sync a worker asks before an effect leaves, with its scope, to the service', async () => {
    const socket = join(workspace.root, 'syncing.sock')
    sockets.push(socket)
    const asked: unknown[] = []
    servers.push(
      await serveStorage({
        socket,
        storage: provider.storage,
        sync: input => {
          asked.push(input ?? null)
          return provider.control.sync(input)
        },
        unlink: path => rmSync(path, { force: true }),
      }),
    )
    const storage = await connectStorage(socket)
    await storage.registerCombination(registration(built))
    await storage.commit(commitRequest(built))
    expect(await storage.sync({ tenant: 'tenant-a' })).toEqual({ kind: 'synced' })
    expect(await storage.sync()).toEqual({ kind: 'synced' })
    expect(asked).toEqual([{ tenant: 'tenant-a' }, null])
  })

  it('says unknown to a sync when the service is gone, or serves no sync: nothing may leave on it', async () => {
    const without = await served()
    expect(await without.sync()).toMatchObject({ kind: 'unknown' })
    const [server] = servers.splice(0)
    await server?.close()
    expect(await without.sync({ tenant: 'tenant-a' })).toEqual({
      kind: 'unknown',
      diagnostic: 'storage_service_gone',
    })
  })

  it('reaches the service again once it is back on the same socket, and says the domains may have changed', async () => {
    const storage = await served()
    await storage.registerCombination(registration(built))
    const seen: CommitNotice[] = []
    const stop = noticesOf(storage)?.subscribe(notice => seen.push(notice))
    await waitFor(() => seen.length === 1)
    const [server] = servers.splice(0)
    await server?.close()
    expect(await storage.commit(commitRequest(built))).toMatchObject({ kind: 'unknown' })
    servers.push(
      await serveStorage({
        socket: sockets[0] ?? '',
        storage: provider.storage,
        unlink: path => rmSync(path, { force: true }),
      }),
    )
    const committed = await storage.commit(commitRequest(built))
    expect(committed.kind).toBe('committed')
    // What was asked while the service was away is recalled under the identity it was given.
    expect(await storage.query(identity())).toMatchObject({
      kind: 'committed',
      identity: identity(),
    })
    await waitFor(() => seen.filter(notice => 'kind' in notice).length === 2)
    expect(seen.filter(notice => 'kind' in notice)).toEqual([
      { kind: 'resubscribed' },
      { kind: 'resubscribed' },
    ])
    stop?.()
  })

  it('hands what a worker asks on a topic to what the service process keeps for it', async () => {
    const socket = join(workspace.root, 'asking.sock')
    sockets.push(socket)
    const asked: unknown[] = []
    servers.push(
      await serveStorage({
        socket,
        storage: provider.storage,
        asks: {
          ledger: asking => {
            asked.push(asking)
            if (asking === 'break') throw new Error('the ledger broke')
            return Promise.resolve({ kept: asked.length })
          },
        },
        unlink: path => rmSync(path, { force: true }),
      }),
    )
    const storage = await connectStorage(socket)
    expect(await storage.ask('ledger', { add: 'one' })).toEqual({
      kind: 'answered',
      answer: { kept: 1 },
    })
    expect(await storage.ask('ledger', 'break')).toEqual({
      kind: 'failed',
      diagnostic: 'the ledger broke',
    })
    expect(await storage.ask('toString', null)).toEqual({
      kind: 'failed',
      diagnostic: 'storage_service_serves_no_such_ask',
    })
    expect(asked).toEqual([{ add: 'one' }, 'break'])
    const [server] = servers.splice(0)
    await server?.close()
    expect(await storage.ask('ledger', { add: 'two' })).toEqual({
      kind: 'unknown',
      diagnostic: 'storage_service_gone',
    })
    storage.close()
  })

  it('refuses an operation it does not know instead of crashing', async () => {
    expect(() => dispatchStorage(provider.storage, { op: 'vacuum' } as never)).toThrow(
      'unknown storage operation',
    )
  })
})
