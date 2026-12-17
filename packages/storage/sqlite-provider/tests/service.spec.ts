import { readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommitNotice } from '@omne-harness/sql-contract'
import { connectStorage, dispatchStorage, serveStorage } from '../src/service.ts'
import { domainFileOf } from '../src/domain-file.ts'
import { noticesOf } from '../src/notices.ts'
import { readRequest } from './read-support.ts'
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

  it('tells a subscriber of one connection what another connection committed, in seq order', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    const seen: CommitNotice[] = []
    const stop = noticesOf(first)?.subscribe(notice => seen.push(notice))
    await waitFor(() => seen.length === 1)
    await second.registerCombination(registration(built))
    await second.commit(
      commitRequest(built, { identity: identity({ operation: 'op-1', operationKey: 'key-1' }) }),
    )
    await second.commit(
      commitRequest(built, { identity: identity({ operation: 'op-2', operationKey: 'key-2' }) }),
    )
    await waitFor(() => seen.filter(notice => !('kind' in notice)).length === 2)
    expect(
      seen.filter(notice => !('kind' in notice)).map(notice => (notice as { seq: number }).seq),
    ).toEqual([1, 2])
    stop?.()
    second.close()
  })

  it('tells the connection that asked for a commit that it was its own, and the others only what changed', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    const heard = (storage: typeof first) => {
      const seen: CommitNotice[] = []
      const stop = noticesOf(storage)?.subscribe(notice => seen.push(notice))
      return { changes: () => seen.filter(notice => !('kind' in notice)), stop }
    }
    const asker = heard(first)
    const other = heard(second)
    await first.registerCombination(registration(built))
    await first.commit(commitRequest(built))
    await waitFor(() => asker.changes().length === 1 && other.changes().length === 1)
    expect(asker.changes()).toMatchObject([{ seq: 1, own: true }])
    expect(other.changes()).toEqual([expect.not.objectContaining({ own: expect.anything() })])
    expect(JSON.stringify([...asker.changes(), ...other.changes()])).not.toContain('origin')
    asker.stop?.()
    other.stop?.()
    second.close()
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

  it('answers every operation as unknown once the service is gone, and claims nothing for its leases', async () => {
    const storage = await served()
    const [server] = servers.splice(0)
    await server?.close()
    const asked = registration(built)
    expect(await storage.registerCombination(asked)).toEqual({
      kind: 'unknown',
      key: {
        scope: asked.scope,
        transactionDomain: asked.transactionDomain,
        combinationVersion: asked.combinationVersion,
      },
      diagnostic: 'storage_service_gone',
    })
    expect(await storage.query(identity())).toEqual({
      kind: 'unknown',
      identity: identity(),
      diagnostic: 'storage_service_gone',
    })
    const reading = { ...readRequest('rows'), requestKey: 'read-1' }
    expect(await storage.read(reading)).toEqual({
      kind: 'unavailable',
      requestKey: 'read-1',
      reason: 'worker_exited',
      diagnostic: 'storage_service_gone',
    })
    expect(await storage.ownerOf('tenant-a/domain-a')).toBeUndefined()
    expect(await storage.leftBy('worker-2')).toEqual([])
    expect(await storage.holders('tenant-a/domain-a')).toBeUndefined()
    expect(storage.holding('tenant-a/domain-a')).toBeUndefined()
    storage.close()
  })

  it('answers how far a scope has committed, counting the commits of every connection as soon as each is answered', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    const scope = identity().scope
    const before = await first.position(scope)
    if (before.kind !== 'at') throw new Error(JSON.stringify(before))
    await second.registerCombination(registration(built))
    expect(await second.commit(commitRequest(built))).toMatchObject({ kind: 'committed' })
    expect(await first.position(scope)).toEqual({
      kind: 'at',
      position: { generation: before.position.generation, seq: before.position.seq + 1 },
    })
    expect(await first.position({ kind: 'system' })).toEqual({
      kind: 'at',
      position: { generation: before.position.generation, seq: 0 },
    })
    second.close()
  })

  it('answers a position unavailable when the storage it serves numbers no commits', async () => {
    const socket = join(workspace.root, 'storage-plain.sock')
    sockets.push(socket)
    const plain = { ...provider.storage }
    servers.push(
      await serveStorage({ socket, storage: plain, unlink: path => rmSync(path, { force: true }) }),
    )
    const storage = await connectStorage(socket)
    expect(await storage.position(identity().scope)).toEqual({
      kind: 'unavailable',
      diagnostic: 'storage_service_numbers_no_commits',
    })
    storage.close()
  })

  it('answers a position unavailable once the service is gone, and does not serve one in process', async () => {
    const storage = await served()
    const [server] = servers.splice(0)
    await server?.close()
    expect(await storage.position(identity().scope)).toEqual({
      kind: 'unavailable',
      diagnostic: 'storage_service_gone',
    })
    storage.close()
    expect(() =>
      dispatchStorage(provider.storage, { op: 'position', args: [identity().scope] }),
    ).toThrow('a position is the service numbering its commits')
  })

  it('refuses an operation it does not know instead of crashing', async () => {
    expect(() => dispatchStorage(provider.storage, { op: 'vacuum' } as never)).toThrow(
      'unknown storage operation',
    )
    for (const op of ['open', 'close', 'owner', 'left', 'holders', 'stand'])
      expect(() => dispatchStorage(provider.storage, { op, args: ['d', 'o'] } as never)).toThrow(
        'a lease needs the connection that asks for it',
      )
  })

  it('gives a domain that moves to another connection once the one that held it is gone, remembers both owners, and takes it back for a name', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '', {
      holder: { owner: 'worker-3', claims: () => false },
    })
    const key = 'tenant-a/session/tenant-a/one'
    expect(await first.open(key, 'worker-2')).toEqual({ kind: 'opened', epoch: 1 })
    expect(await second.hold(key, true)).toEqual({ kind: 'held', epoch: 1, owner: 'worker-2' })
    expect(await second.holders(key)).toEqual(['worker-2'])
    first.close()
    await vi.waitFor(async () => {
      expect(await second.ownerOf(key)).toEqual({ owner: 'worker-2', live: false })
    })
    expect(await second.hold(key, false)).toEqual({ kind: 'held', epoch: 1, owner: 'worker-2' })
    expect(await second.hold(key, true)).toEqual({ kind: 'opened', epoch: 2, took: 'worker-2' })
    expect(second.holding(key)).toBe(2)
    expect(await second.holders(key)).toEqual(['worker-2', 'worker-3'])
    expect(await second.release(key, 'worker-2')).toBe(true)
    expect(second.holding(key)).toBeUndefined()
    expect(await second.ownerOf(key)).toEqual({ owner: 'worker-2', live: false })
    expect(await second.holders('tenant-a/never-held')).toEqual([])
    expect(await second.hold(key, true)).toMatchObject({ kind: 'opened', epoch: 3 })
    expect(await second.release(key, 7 as never)).toBe(true)
    expect(await second.ownerOf(key)).toBeNull()
    second.close()
  })

  it('lets one connection hold a domain and answers held to another, with the epoch and its holder', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    expect(await first.open('tenant-a/domain-a', 'worker-2')).toEqual({ kind: 'opened', epoch: 1 })
    expect(await second.open('tenant-a/domain-a', 'worker-3')).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    expect(await first.open('tenant-a/domain-a', 'worker-2')).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  it('gives the next epoch once the holder released the domain', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    await first.open('tenant-a/domain-a', 'worker-2')
    expect(await first.release('tenant-a/domain-a')).toBe(true)
    expect(await second.open('tenant-a/domain-a', 'worker-3')).toEqual({ kind: 'opened', epoch: 2 })
  })

  it('gives the next epoch to the same owner once the holder went away, and keeps the domain from others', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    await first.open('tenant-a/domain-a', 'worker-2')
    first.close()
    for (let tries = 0; tries < 2000; tries += 1) {
      const answer = await second.open('tenant-a/domain-a', 'worker-2')
      if (answer.kind === 'opened') {
        expect(answer.epoch).toBe(2)
        expect(await second.open('tenant-a/domain-a', 'worker-3')).toEqual({
          kind: 'held',
          epoch: 2,
          owner: 'worker-2',
        })
        return
      }
      await new Promise(resolve => setImmediate(resolve))
    }
    throw new Error('the lease was never released')
  })

  it('answers unknown to a commit that says an epoch no longer current', async () => {
    const first = await served()
    const second = await connectStorage(sockets[0] ?? '')
    await first.open('tenant-a/domain-a', 'worker-2')
    await first.release('tenant-a/domain-a')
    await second.open('tenant-a/domain-a', 'worker-3')
    const stale = await first.commit(commitRequest(built), { epoch: 1 })
    expect(stale).toEqual({
      kind: 'unknown',
      identity: identity(),
      diagnostic: 'epoch_not_current',
    })
    expect((await second.registerCombination(registration(built))).kind).toBe('registered')
    const current = await second.commit(commitRequest(built), { epoch: 2 })
    expect(current.kind).toBe('committed')
  })

  it('answers unknown to a commit from a connection that does not hold the leased domain, epoch or not', async () => {
    const holder = await served()
    const other = await connectStorage(sockets[0] ?? '')
    expect((await holder.registerCombination(registration(built))).kind).toBe('registered')
    await holder.open('tenant-a/domain-a', 'worker-2')
    const refused = { kind: 'unknown', identity: identity(), diagnostic: 'epoch_not_current' }
    expect(await other.commit(commitRequest(built))).toEqual(refused)
    expect(await other.commit(commitRequest(built), { epoch: 1 })).toEqual(refused)
    expect((await holder.query(identity())).kind).toBe('not_committed')
    expect((await holder.commit(commitRequest(built))).kind).toBe('committed')
  })

  it('claims the domain at the first commit of a holder, and sends its epoch by itself', async () => {
    await served()
    const claims = { owner: 'worker-2', claims: () => true }
    const holder = await connectStorage(sockets[0] ?? '', { holder: claims })
    const other = await connectStorage(sockets[0] ?? '')
    expect((await holder.registerCombination(registration(built))).kind).toBe('registered')
    expect((await holder.commit(commitRequest(built))).kind).toBe('committed')
    expect(await other.open('tenant-a/domain-a', 'worker-3')).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    expect(await holder.hold('tenant-a/domain-a')).toEqual({ kind: 'opened', epoch: 1 })
  })

  it('does not write, and answers unknown, when the domain it would claim is held by another holder', async () => {
    await served()
    const holder = await connectStorage(sockets[0] ?? '', {
      holder: { owner: 'worker-2', claims: () => true },
    })
    const late = await connectStorage(sockets[0] ?? '', {
      holder: { owner: 'worker-3', claims: () => true },
    })
    expect((await holder.registerCombination(registration(built))).kind).toBe('registered')
    expect(await holder.hold('tenant-a/domain-a')).toEqual({ kind: 'opened', epoch: 1 })
    expect(await late.hold('tenant-a/domain-a')).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    expect(await late.commit(commitRequest(built))).toEqual({
      kind: 'unknown',
      identity: identity(),
      diagnostic: 'epoch_not_current',
    })
    expect((await holder.query(identity())).kind).toBe('not_committed')
  })

  it('claims only the domains its holder names', async () => {
    await served()
    const holder = await connectStorage(sockets[0] ?? '', {
      holder: { owner: 'worker-2', claims: () => false },
    })
    const other = await connectStorage(sockets[0] ?? '')
    expect((await holder.registerCombination(registration(built))).kind).toBe('registered')
    expect((await holder.commit(commitRequest(built))).kind).toBe('committed')
    expect(await other.open('tenant-a/domain-a', 'worker-3')).toEqual({ kind: 'opened', epoch: 1 })
  })

  it('holds nothing after its connection was lost: the next commit claims again', async () => {
    await served()
    const holder = await connectStorage(sockets[0] ?? '', {
      holder: { owner: 'worker-2', claims: () => true },
    })
    expect((await holder.registerCombination(registration(built))).kind).toBe('registered')
    expect(await holder.hold('tenant-a/domain-a')).toEqual({ kind: 'opened', epoch: 1 })
    const [server] = servers.splice(0)
    await server?.close()
    expect(await holder.commit(commitRequest(built))).toMatchObject({ kind: 'unknown' })
    expect(await holder.hold('tenant-a/domain-a')).toEqual({
      kind: 'unavailable',
      diagnostic: 'storage_service_gone',
    })
    servers.push(
      await serveStorage({
        socket: sockets[0] ?? '',
        storage: provider.storage,
        unlink: path => rmSync(path, { force: true }),
      }),
    )
    const other = await connectStorage(sockets[0] ?? '')
    expect((await holder.commit(commitRequest(built))).kind).toBe('committed')
    expect(await other.open('tenant-a/domain-a', 'worker-3')).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  const UNIT = {
    scope: { kind: 'tenant', tenant: 'tenant-a' },
    transactionDomain: 'unit/tenant',
  } as const
  const UNIT_KEY = 'tenant-a/unit/tenant'
  const as = (owner: string) =>
    connectStorage(sockets[0] ?? '', { holder: { owner, claims: () => false } })

  it('stands at the ledger each time: the first is told it holds, the next who does, with where the scope is committed', async () => {
    await served()
    const first = await as('worker-1')
    const second = await as('worker-2')
    const opened = await first.stand(UNIT)
    expect(opened).toMatchObject({
      kind: 'opened',
      epoch: 1,
      committed: { seq: 0 },
      lastByOthers: 0,
    })
    expect(first.holding(UNIT_KEY)).toBe(1)
    expect(await second.stand(UNIT)).toMatchObject({ kind: 'held', epoch: 1, owner: 'worker-1' })
    expect(second.holding(UNIT_KEY)).toBeUndefined()
    await second.registerCombination(registration(built))
    await second.commit(commitRequest(built))
    expect(await first.stand(UNIT)).toMatchObject({
      kind: 'opened',
      epoch: 1,
      committed: { seq: 1 },
      lastByOthers: 1,
    })
    expect(await second.stand(UNIT)).toMatchObject({
      kind: 'held',
      committed: { seq: 1 },
      lastByOthers: 0,
    })
    await first.commit(commitRequest(built, { identity: identity({ operationKey: 'key-2' }) }))
    expect(await first.stand(UNIT)).toMatchObject({ committed: { seq: 2 }, lastByOthers: 1 })
    expect(await second.stand(UNIT)).toMatchObject({ committed: { seq: 2 }, lastByOthers: 2 })
    first.close()
    second.close()
  })

  it('numbers under the generation of the notices, and tells the others where in the scope a commit is', async () => {
    await served()
    const first = await as('worker-1')
    const second = await as('worker-2')
    const seen: CommitNotice[] = []
    const stop = noticesOf(second)?.subscribe(notice => seen.push(notice))
    await first.registerCombination(registration(built))
    await first.commit(commitRequest(built))
    await waitFor(() => seen.some(notice => !('kind' in notice)))
    const told = seen.find(notice => !('kind' in notice))
    const stood = await second.stand(UNIT)
    expect(told).toMatchObject({ scopeSeq: 1 })
    expect(stood).toMatchObject({
      committed: { generation: (told as { generation: number }).generation, seq: 1 },
    })
    stop?.()
    first.close()
    second.close()
  })

  it('gives the unit of a holder that went away to the next that stands and may take it, and tells the one that comes back', async () => {
    await served()
    const first = await as('worker-1')
    const second = await as('worker-2')
    expect(await first.stand(UNIT, true)).toMatchObject({ kind: 'opened', epoch: 1 })
    first.close()
    await vi.waitFor(async () => {
      expect(await second.ownerOf(UNIT_KEY)).toEqual({ owner: 'worker-1', live: false })
    })
    expect(await second.stand(UNIT)).toMatchObject({ kind: 'held', epoch: 1, owner: 'worker-1' })
    expect(await second.stand(UNIT, true)).toMatchObject({ kind: 'opened', epoch: 2 })
    expect(second.holding(UNIT_KEY)).toBe(2)
    const back = await as('worker-1')
    expect(await back.stand(UNIT, true)).toMatchObject({
      kind: 'held',
      epoch: 2,
      owner: 'worker-2',
    })
    expect(back.holding(UNIT_KEY)).toBeUndefined()
    second.close()
    back.close()
  })

  it('cannot stand as nobody, nor at a service that is gone', async () => {
    const nobody = await served()
    expect(await nobody.stand(UNIT)).toEqual({
      kind: 'unavailable',
      diagnostic: 'this connection holds as nobody',
    })
    const named = await as('worker-1')
    for (const server of servers.splice(0)) await server.close()
    expect(await named.stand(UNIT)).toEqual({
      kind: 'unavailable',
      diagnostic: 'storage_service_gone',
    })
    named.close()
  })

  it('cannot say where a unit stands when the owner cannot be written down, nor over a storage that numbers no commits', async () => {
    const socket = join(workspace.root, 'storage-unwritten.sock')
    sockets.push(socket)
    servers.push(
      await serveStorage({
        socket,
        storage: provider.storage,
        leases: {
          book: {
            read: () => new Map(),
            write: () => {
              throw new Error('disk full')
            },
          },
        },
      }),
    )
    const unwritten = await connectStorage(socket, {
      holder: { owner: 'worker-1', claims: () => false },
    })
    expect(await unwritten.stand(UNIT)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the owner of the domain could not be written down: disk full',
    })
    expect(unwritten.holding(UNIT_KEY)).toBeUndefined()
    unwritten.close()
    const bare = join(workspace.root, 'storage-bare.sock')
    sockets.push(bare)
    servers.push(await serveStorage({ socket: bare, storage: { ...provider.storage } }))
    const unnumbered = await connectStorage(bare, {
      holder: { owner: 'worker-1', claims: () => false },
    })
    expect(await unnumbered.stand(UNIT)).toEqual({
      kind: 'unavailable',
      diagnostic: 'storage_service_numbers_no_commits',
    })
    unnumbered.close()
  })
})
