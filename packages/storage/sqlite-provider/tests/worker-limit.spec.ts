/**
 * @module-tag slow
 * Heavy CPU: starts and retires real Workers while the limit of a provider changes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateConfig } from '../src/config.ts'
import type { WorkerSlots } from '../src/index.ts'
import { advance, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  commitRequest,
  defaultConfig,
  identity,
  kindOf,
  leases,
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
  leases.admitted.length = 0
  leases.released = 0
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

type Limited = Provider & Readonly<{ workers: WorkerSlots }>
const roomy = { maxWorkers: 6, reservedWriterSlots: 1, maxReadWorkersPerDomain: 1 }
const domainOf = (index: number): string => `domain-${String(index)}`
const liveWorkers = (): number => leases.admitted.length - leases.released

const limited = async (config: Parameters<typeof readyProvider>[2]): Promise<Limited> =>
  (await readyProvider(workspace, built, config)) as Limited

const commit = (domain: string, key: string) =>
  commitRequest(built, { identity: identity({ transactionDomain: domain, operationKey: key }) })

async function register(provider: Provider, index: number): Promise<string> {
  const domain = domainOf(index)
  const registered = await provider.storage.registerCombination(
    registration(built, { transactionDomain: domain }),
  )
  expect(kindOf(registered)).toBe('registered')
  return domain
}

describe('the Worker slots of a provider, changed while it runs', () => {
  it('tells its limit and the Workers it has, and that nothing waited for a slot', async () => {
    const provider = await limited(roomy)
    await register(provider, 0)
    expect(provider.workers.state()).toEqual({ limit: 6, used: liveWorkers(), waiting: 0 })
    expect(liveWorkers()).toBeGreaterThan(1)
  })

  it('keeps to a limit lowered while it runs: Workers at rest leave until it fits, and later work stays within it', async () => {
    const provider = await limited(roomy)
    const domains = [0, 1, 2, 3].map(index => register(provider, index))
    const named = await Promise.all(domains)
    expect(liveWorkers()).toBeGreaterThan(3)
    provider.workers.limit(3)
    await until(() => liveWorkers() <= 3)
    expect(provider.workers.state()).toMatchObject({ limit: 3, used: liveWorkers() })
    let most = 0
    for (const domain of named) {
      expect(kindOf(await provider.storage.commit(commit(domain, 'lowered')))).toBe('committed')
      most = Math.max(most, liveWorkers())
    }
    expect(most).toBeLessThanOrEqual(3)
  })

  it('uses a limit raised again', async () => {
    const provider = await limited(roomy)
    const named = await Promise.all([0, 1, 2, 3].map(index => register(provider, index)))
    provider.workers.limit(2)
    await until(() => liveWorkers() <= 2)
    provider.workers.limit(6)
    for (const domain of named)
      expect(kindOf(await provider.storage.commit(commit(domain, 'raised')))).toBe('committed')
    expect(liveWorkers()).toBeGreaterThan(2)
    expect(provider.workers.state().limit).toBe(6)
  })

  it('counts readers against a lowered limit: a read makes room before its reader starts, and so does a writer', async () => {
    const provider = await limited(roomy)
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    const [first] = await Promise.all([register(provider, 0), register(provider, 1)])
    expect(liveWorkers()).toBe(4)
    provider.workers.limit(3)
    await until(() => liveWorkers() <= 3)
    expect(provider.workers.state().waiting).toBe(0)
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    expect(liveWorkers()).toBeLessThanOrEqual(3)
    expect(provider.workers.state().waiting).toBe(1)
    expect(kindOf(await provider.storage.commit(commit(first!, 'beside a reader')))).toBe(
      'committed',
    )
    expect(liveWorkers()).toBeLessThanOrEqual(3)
  })

  it('tells once of a writer that found no free slot, though room was made for it', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 2 })
    await register(provider, 0)
    expect(provider.workers.state().waiting).toBe(0)
    await register(provider, 1)
    expect(provider.workers.state()).toEqual({ limit: 2, used: 2, waiting: 1 })
    expect(provider.workers.state().waiting).toBe(0)
  })

  it('takes no limit below the slots kept for writers and one more, and none above its own most', async () => {
    const provider = await limited(roomy)
    provider.workers.limit(0)
    expect(provider.workers.state().limit).toBe(2)
    provider.workers.limit(99)
    expect(provider.workers.state().limit).toBe(6)
  })
})

describe('slots kept for readers', () => {
  it('leave writers the limit less those slots', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 4, reservedReaderSlots: 2 })
    let most = liveWorkers()
    for (const index of [0, 1, 2, 3]) {
      const domain = await register(provider, index)
      expect(kindOf(await provider.storage.commit(commit(domain, 'kept')))).toBe('committed')
      most = Math.max(most, liveWorkers())
    }
    expect(most).toBeLessThanOrEqual(2)
  })

  it.each([
    ['as many as leave writers none', { reservedReaderSlots: 3 }, 'reservedReaderSlots'],
    ['a count below none', { reservedReaderSlots: -1 }, 'reservedReaderSlots'],
    ['a pin that is no whole number', { writerPinMs: 1.5 }, 'writerPinMs'],
  ])('are refused in a config that states %s', (_name, stated, field) => {
    const judged = validateConfig({
      ...defaultConfig(workspace.storageRoot),
      maxWorkers: 4,
      reservedWriterSlots: 1,
      maxReadWorkersPerDomain: 1,
      ...stated,
    })
    expect(judged.kind).toBe('invalid')
    expect(JSON.stringify(judged)).toContain(field)
  })
})

describe('a writer held a moment ago', () => {
  it('is not given away for a slot while it is pinned; what asked for the slot is counted as waiting once; the slot is given once the pin has passed', async () => {
    const pinned = { ...roomy, maxWorkers: 2, writerPinMs: 600 }
    const provider = await limited(pinned)
    advance(650)
    const first = await register(provider, 0)
    advance(650)
    const second = await register(provider, 1)
    expect(kindOf(await provider.storage.commit(commit(first, 'pins')))).toBe('committed')
    expect(kindOf(await provider.storage.commit(commit(second, 'pins')))).toBe('committed')
    expect(provider.workers.state().waiting).toBe(1)
    const refused = await provider.storage.registerCombination(
      registration(built, { transactionDomain: domainOf(2) }),
    )
    expect(refused).toEqual({
      kind: 'rejected_before_accept',
      reason: 'domain_unavailable',
      diagnostic: 'domain_unavailable',
    })
    expect(provider.workers.state().waiting).toBe(1)
    expect(provider.workers.state().waiting).toBe(0)
    advance(650)
    await register(provider, 2)
  })
})
