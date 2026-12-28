// Several domains of one owner each, on fewer threads than domains, with real Workers.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateConfig } from '../src/config.ts'
import {
  buildMaterials,
  command,
  commitRequest,
  createProvider,
  defaultConfig,
  identity,
  kindOf,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'
import { gate } from './gate.ts'

let workspace: Workspace
let built: Built
const made: Provider[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
})

afterEach(async () => {
  for (const provider of made.splice(0)) await provider.control.close({ initiator: 'disposal' })
  await workspace.remove()
})

const shared = {
  maxWorkers: 8,
  ownerWriterThreads: 2,
  maxOwnerWriters: 64,
  writeSetLingerMs: 25,
  writerMinStayMs: 60_000,
  slotWaitMs: 120_000,
}
async function sharing(over: Partial<typeof shared> = {}): Promise<Provider> {
  const provider = await createProvider(workspace, built, { ...shared, ...over })
  made.push(provider)
  return provider
}

const domainOf = (index: number): string => `session/tenant-a/s${String(index)}`

const commit = (domain: string, key: string, facts: Record<string, string> = {}) =>
  commitRequest(built, {
    identity: identity({ transactionDomain: domain, operationKey: key }),
    commands: [command('ledger', { note: key, ...facts }), command('auditor')],
  })

async function withDomains(provider: Provider, count: number): Promise<readonly string[]> {
  const domains = Array.from({ length: count }, (_, index) => domainOf(index))
  for (const transactionDomain of domains)
    expect(
      kindOf(
        await provider.storage.registerCombination(registration(built, { transactionDomain })),
      ),
    ).toBe('registered')
  return domains
}

const writersOf = (provider: Provider) => provider.control.readings().writers ?? []
const total = (provider: Provider, of: 'opened' | 'yielded' | 'marked'): number =>
  writersOf(provider).reduce((sum, item) => sum + item[of], 0)

describe('writers of single-owner domains on shared threads', () => {
  it('twelve domains take turns on two threads, and none gives its place away', async () => {
    const provider = await sharing()
    const domains = await withDomains(provider, 12)
    for (const round of [1, 2, 3]) {
      const results = await Promise.all(
        domains.map(domain => provider.storage.commit(commit(domain, `round-${String(round)}`))),
      )
      expect(new Set(results.map(kindOf))).toEqual(new Set(['committed']))
    }
    expect(total(provider, 'opened')).toBe(12)
    expect(total(provider, 'yielded') + total(provider, 'marked')).toBe(0)
  })

  it('a thread that falls takes its own domains along and no other; each is opened again at its next touch', async () => {
    const provider = await sharing({ writeSetLingerMs: 0 })
    const domains = await withDomains(provider, 4)
    const died = await provider.storage.commit(commit(domains[0]!, 'die', { mode: 'die' }))
    expect(died).toMatchObject({ kind: 'unknown', diagnostic: 'worker_exited' })
    for (const domain of domains)
      expect(kindOf(await provider.storage.commit(commit(domain, 'after')))).toBe('committed')
    const opened = Object.fromEntries(writersOf(provider).map(item => [item.domain, item.opened]))
    expect(domains.map(domain => opened[domain])).toEqual([2, 1, 2, 1])
  })

  it('work held in one domain does not hold a domain on another thread', async () => {
    const provider = await sharing()
    const domains = await withDomains(provider, 2)
    const held = gate(workspace.root)
    const slow = provider.storage.commit(
      commit(domains[0]!, 'held', { mode: 'hold', gate: held.path }),
    )
    await held.entered()
    expect(kindOf(await provider.storage.commit(commit(domains[1]!, 'free')))).toBe('committed')
    held.open()
    expect(kindOf(await slow)).toBe('committed')
  })
})

describe('the configuration of shared threads', () => {
  const judged = (given: object) =>
    validateConfig({ ...defaultConfig(workspace.storageRoot), ...given })

  it.each([
    [{ ownerWriterThreads: 2 }, 'maxOwnerWriters'],
    [{ maxOwnerWriters: 2 }, 'ownerWriterThreads'],
    [{ ownerWriterThreads: 0, maxOwnerWriters: 2 }, 'ownerWriterThreads'],
    [{ ownerWriterThreads: 4, maxOwnerWriters: 3 }, 'maxOwnerWriters'],
    [{ ownerWriterThreads: 11, maxOwnerWriters: 64 }, 'ownerWriterThreads'],
    [{ ownerWriterThreads: 2, maxOwnerWriters: 64, reservedWriterSlots: 1 }, 'ownerWriterThreads'],
  ])('%j is refused at %s', (given, field) => {
    expect(judged(given)).toMatchObject({ kind: 'invalid', problems: [{ field }] })
  })

  it('takes threads that leave the readers and the shared domains their slots', () => {
    expect(judged({ ownerWriterThreads: 10, maxOwnerWriters: 64 }).kind).toBe('valid')
  })
})
