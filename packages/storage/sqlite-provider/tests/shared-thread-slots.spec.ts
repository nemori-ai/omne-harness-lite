// What the threads that session writers share leave of the Worker slots to readers and to the other writers.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkerSlots } from '../src/index.ts'
import { advance, chance, gate, stillPending, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  command,
  commitRequest,
  identity,
  kindOf,
  leases,
  makeWorkspace,
  registration,
  TENANT_B,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace)
  leases.admitted.length = 0
  leases.released = 0
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

type Limited = Provider & Readonly<{ workers: WorkerSlots }>
const SLOTS = {
  maxWorkers: 12,
  reservedWriterSlots: 2,
  maxReadWorkersPerDomain: 2,
  ownerWriterThreads: 4,
  maxOwnerWriters: 64,
}
const sharing = async (): Promise<Limited> =>
  (await readyProvider(workspace, built, SLOTS)) as Limited

const IDLE_MS = 200

const sessions = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `session/tenant-a/s${String(index)}`)
const tenants = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `domain-${String(index)}`)

const opened = async (provider: Provider, transactionDomain: string): Promise<string> =>
  kindOf(await provider.storage.registerCombination(registration(built, { transactionDomain })))

const committed = async (provider: Provider, domain: string, key: string): Promise<string> =>
  kindOf(
    await provider.storage.commit(
      commitRequest(built, {
        identity: identity({ transactionDomain: domain, operationKey: key }),
      }),
    ),
  )

const heldCommit = (transactionDomain: string, at: string) =>
  commitRequest(built, {
    identity: identity({ transactionDomain, operationKey: 'held' }),
    commands: [command('ledger', { mode: 'hold', gate: at, note: 'held' })],
  })

/** Two reads of each domain that do not end until their gates open. */
async function readersAtWork(provider: Provider, domains: readonly string[]) {
  const held: { at: ReturnType<typeof gate>; result: ReturnType<Provider['storage']['read']> }[] =
    []
  for (const domain of domains)
    for (const _ of [1, 2]) {
      const at = gate(workspace.root)
      const result = provider.storage.read(readRequest('held', { gate: at.path }, domain))
      await at.entered()
      held.push({ at, result })
    }
  return async () => {
    for (const { at } of held) at.open()
    for (const { result } of held) expect(summary(await result)).toBe('read')
  }
}

describe('the slots beside the threads that session writers share', () => {
  it('a process with no session open keeps a slot for the other writers while its readers are all at work', async () => {
    const provider = await sharing()
    const read = tenants(4)
    for (const domain of read) expect(await opened(provider, domain)).toBe('registered')
    const end = await readersAtWork(provider, read)
    expect(await opened(provider, 'domain-late')).toBe('registered')
    expect(await committed(provider, 'domain-late', 'late')).toBe('committed')
    await end()
  })

  it('takes no slot while no session is open', async () => {
    const provider = await sharing()
    for (const domain of tenants(3)) expect(await opened(provider, domain)).toBe('registered')
    expect(provider.workers.state().used).toBe(leases.admitted.length - leases.released)
  })

  it('a session that finds every slot at work gets the one of the first reader to come to rest', async () => {
    const provider = await sharing()
    const busy = ['domain-a', ...tenants(3)]
    for (const domain of tenants(3)) expect(await opened(provider, domain)).toBe('registered')
    const end = await readersAtWork(provider, busy)
    const at = busy.map(() => gate(workspace.root))
    const writing = busy.map((domain, index) =>
      provider.storage.commit(heldCommit(domain, at[index]!.path)),
    )
    for (const { entered } of at) await entered()
    expect(provider.workers.state().used).toBe(SLOTS.maxWorkers)
    // Of another tenant: a registration answers once the writes of its own tenant are on disk, and those are held here.
    const session = provider.storage
      .registerCombination(
        registration(built, {
          scope: TENANT_B,
          transactionDomain: 'session/tenant-b/s0',
        }),
      )
      .then(kindOf)
    await stillPending(session)
    await end()
    expect(await session).toBe('registered')
    for (const { open } of at) open()
    for (const written of writing) expect(kindOf(await written)).toBe('committed')
  })

  it('at the least limit there is, sessions and the other domains both go on, and no more Workers are used', async () => {
    const provider = await sharing()
    await provider.workers.limit(1)
    const { limit } = provider.workers.state()
    expect(limit).toBe(SLOTS.reservedWriterSlots + 1)
    for (const domain of [...sessions(4), ...tenants(3)]) {
      expect(await opened(provider, domain)).toBe('registered')
      expect(await committed(provider, domain, 'low')).toBe('committed')
      expect(provider.workers.state().used).toBeLessThanOrEqual(limit)
    }
  })

  it('a session gets a thread of its own from a reader at rest, so that work held in another does not hold it', async () => {
    const provider = await sharing()
    const read = tenants(4)
    for (const domain of read) expect(await opened(provider, domain)).toBe('registered')
    await (
      await readersAtWork(provider, read)
    )()
    expect(provider.workers.state().used).toBe(SLOTS.maxWorkers)
    const [busy, free] = sessions(2) as [string, string]
    expect(await opened(provider, busy)).toBe('registered')
    expect(await opened(provider, free)).toBe('registered')
    const held = gate(workspace.root)
    const slow = provider.storage.commit(heldCommit(busy, held.path))
    await held.entered()
    expect(await committed(provider, free, 'free')).toBe('committed')
    held.open()
    expect(kindOf(await slow)).toBe('committed')
  })

  it('a thread nobody lives on ends and gives its slot back; the next session starts another', async () => {
    const provider = (await readyProvider(workspace, built, {
      ...SLOTS,
      writerIdleMs: IDLE_MS,
    })) as Limited
    const [first, second] = sessions(2) as [string, string]
    const rests = async () => {
      // The writers leave at their idle time, and the thread they left at its own.
      for (let time = 0; time < 2; time += 1) {
        advance(IDLE_MS)
        await chance()
      }
      await until(() => provider.workers.state().used === 0)
    }
    for (const domain of [first, second]) {
      expect(await opened(provider, domain)).toBe('registered')
      expect(await committed(provider, domain, 'once')).toBe('committed')
    }
    expect(await committed(provider, 'domain-a', 'once')).toBe('committed')
    await rests()
    expect(await committed(provider, first, 'again')).toBe('committed')
    await rests()
  })

  it('lets seats that keep coming back go early for one round of the sessions that may be open, not of the Workers', async () => {
    const minStay = 1_000
    const provider = (await readyProvider(workspace, built, {
      ...SLOTS,
      ownerWriterThreads: 2,
      maxOwnerWriters: 2,
      writerMinStayMs: minStay,
    })) as Limited
    const taking = sessions(3)
    const turn = (index: number): Promise<string> =>
      committed(provider, taking[index % 3]!, `turn-${String(index)}`)
    for (const domain of taking) expect(await opened(provider, domain)).toBe('registered')
    // Each comes back twice unprotected; then two seats go early, one for each session that may be open.
    for (let index = 0; index < 7; index += 1) expect(await turn(index)).toBe('committed')
    const spent = turn(7)
    await stillPending(spent)
    advance(minStay / 2)
    expect(await spent).toBe('committed')
  })

  it('takes no more than half of what the reserved slots leave, however many sessions are open, and all end at the close', async () => {
    const provider = (await readyProvider(workspace, built, {
      ...SLOTS,
      ownerWriterThreads: 8,
    })) as Limited
    const others = provider.workers.state().used
    for (const domain of sessions(9)) expect(await opened(provider, domain)).toBe('registered')
    const half = (SLOTS.maxWorkers - SLOTS.reservedWriterSlots) / 2
    expect(provider.workers.state().used).toBe(others + half)
    await provider.control.close({ initiator: 'disposal' })
    await until(() => provider.workers.state().used === 0)
  })
})
