import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gate, openGates, stillPending } from './gate.ts'
import {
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
import { buildReadMaterials, heldRead, readRequest, summary } from './read-support.ts'

let workspace: Workspace
let built: Built
const providers: Provider[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace)
})

afterEach(async () => {
  openGates()
  for (const provider of providers.splice(0))
    await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

async function ready(config = {}): Promise<Provider['storage']> {
  const provider = await createProvider(workspace, built, config)
  providers.push(provider)
  const result = await provider.storage.registerCombination(registration(built))
  if (result.kind !== 'registered') throw new Error(`registration is ${result.kind}`)
  return provider.storage
}

const A = { share: 'tenant-a' }
const B = { share: 'tenant-b' }

describe('read: two shares of one domain', () => {
  const LIMITS = { readQueuePerShare: 1, readQueueGlobal: 8, readQueueTimeoutMs: 10_000 }

  it('a share at its quota waits while another share reads at once', async () => {
    const storage = await ready({ ...LIMITS, readQueuePerDomain: 4 })
    const holder = await heldRead(storage, workspace, 'held', A)
    const waiting = storage.read(readRequest('page'), A)
    expect(summary(await storage.read(readRequest('page'), B))).toBe('read')
    await stillPending(waiting)
    holder.gate.open()
    expect([summary(await holder.result), summary(await waiting)]).toEqual(['read', 'read'])
  })

  it('reads without a share count on the domain alone: a second one runs though the quota of a share is one', async () => {
    const storage = await ready({ ...LIMITS, readQueuePerDomain: 4 })
    const holder = await heldRead(storage, workspace)
    expect(summary(await storage.read(readRequest('page')))).toBe('read')
    holder.gate.open()
    expect(summary(await holder.result)).toBe('read')
  })

  it('a waiting list one share has filled makes room for another: its newest waiter leaves with queue_full', async () => {
    const storage = await ready({ ...LIMITS, readQueuePerDomain: 2 })
    const holder = await heldRead(storage, workspace, 'held', A)
    const older = storage.read(readRequest('page'), A)
    const newest = storage.read(readRequest('page'), A)
    const other = storage.read(readRequest('page'), B)
    expect(summary(await newest)).toBe('unavailable/queue_full')
    expect(summary(await other)).toBe('read')
    await stillPending(older)
    holder.gate.open()
    expect([summary(await holder.result), summary(await older)]).toEqual(['read', 'read'])
  })

  it.each([[''], ['x'.repeat(121)], [7]])(
    'a share that is not a name of at most 120 bytes is answered invalid: %j',
    async share => {
      const storage = await ready()
      const answered = await storage.read(readRequest('page'), { share } as never)
      expect(summary(answered)).toBe('unavailable/invalid')
    },
  )
})

describe('commit: two shares of one domain', () => {
  const LIMITS = {
    admissionQueueLimit: 2,
    admissionPerShare: 1,
    globalAdmissionLimit: 8,
    groupMaxOperations: 1,
    admissionWaitMs: 10_000,
  }
  const plain = (key: string) =>
    commitRequest(built, {
      identity: identity({ operationKey: key }),
      commands: [command('ledger', { note: key })],
    })
  const held = async (storage: Provider['storage'], options?: Readonly<{ share: string }>) => {
    const entered = gate(workspace.root)
    const result = storage.commit(
      commitRequest(built, {
        identity: identity({ operationKey: 'hold' }),
        commands: [command('ledger', { mode: 'hold', gate: entered.path, note: 'hold' })],
      }),
      options,
    )
    await entered.entered()
    return { gate: entered, result }
  }

  it('a waiting list one share has filled makes room for another: its newest waiter is refused, nothing of it was sent', async () => {
    const storage = await ready(LIMITS)
    const holder = await held(storage, A)
    const older = storage.commit(plain('older'), A)
    const newest = storage.commit(plain('newest'), A)
    const other = storage.commit(plain('other'), B)
    expect(kindOf(await newest)).toBe('rejected_before_accept/queue_full')
    await stillPending(other)
    holder.gate.open()
    const done = await Promise.all([holder.result, other, older])
    expect(done.map(kindOf)).toEqual(['committed', 'committed', 'committed'])
    expect((await storage.query(identity({ operationKey: 'newest' }))).kind).toBe('not_committed')
  })

  it.each([[''], ['x'.repeat(121)], [7]])(
    'a share that is not a name of at most 120 bytes is refused field_missing: %j',
    async share => {
      const storage = await ready(LIMITS)
      const answered = await storage.commit(plain('named'), { share } as never)
      expect(kindOf(answered)).toBe('rejected_before_accept/field_missing')
    },
  )
})
