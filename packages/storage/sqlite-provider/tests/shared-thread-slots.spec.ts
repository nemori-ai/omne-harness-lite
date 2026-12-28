// What the threads that session writers share leave of the Worker slots to readers and to the other writers.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkerSlots } from '../src/index.ts'
import { gate } from './gate.ts'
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
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace)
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
    const read = tenants(5)
    for (const domain of read) expect(await opened(provider, domain)).toBe('registered')
    await (
      await readersAtWork(provider, read)
    )()
    const [busy, free] = sessions(2) as [string, string]
    expect(await opened(provider, busy)).toBe('registered')
    expect(await opened(provider, free)).toBe('registered')
    const held = gate(workspace.root)
    const slow = provider.storage.commit(
      commitRequest(built, {
        identity: identity({ transactionDomain: busy, operationKey: 'held' }),
        commands: [command('ledger', { mode: 'hold', gate: held.path, note: 'held' })],
      }),
    )
    await held.entered()
    expect(await committed(provider, free, 'free')).toBe('committed')
    held.open()
    expect(kindOf(await slow)).toBe('committed')
  })
})
