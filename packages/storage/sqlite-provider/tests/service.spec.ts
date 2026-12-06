import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  StorageServiceGone,
  connectStorage,
  dispatchStorage,
  serveStorage,
} from '../src/service.ts'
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

  it('says unknown to a call in flight when the service stops answering', async () => {
    const storage = await served()
    const [server] = servers.splice(0)
    await server?.close()
    await expect(storage.registerCombination(registration(built))).rejects.toBeInstanceOf(
      StorageServiceGone,
    )
  })

  it('refuses an operation it does not know instead of crashing', async () => {
    expect(() => dispatchStorage(provider.storage, { op: 'vacuum' } as never)).toThrow(
      'unknown storage operation',
    )
  })
})
