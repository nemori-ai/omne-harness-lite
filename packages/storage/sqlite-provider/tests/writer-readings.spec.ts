// The readings tell how often the write Worker of each domain was started, gave its slot away, and left idle.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advance, until } from './gate.ts'
import { buildReadMaterials, closeProviders, readyProvider } from './read-support.ts'
import {
  TENANT_A,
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
  built = await buildReadMaterials(workspace, {})
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

const writersOf = (provider: Provider) => provider.control.readings().writers

const commit = (provider: Provider, domain: string, key: string) =>
  provider.storage.commit(
    commitRequest(built, {
      identity: identity({ scope: TENANT_A, transactionDomain: domain, operationKey: key }),
    }),
  )

describe('the write Workers a provider started and let go', () => {
  it('counts a domain once when it is opened, and nothing else while it stays', async () => {
    const provider = await readyProvider(workspace, built, {}, 0, 'domain-0')
    expect(kindOf(await commit(provider, 'domain-0', 'a'))).toBe('committed')
    expect(writersOf(provider)).toEqual([
      { domain: 'domain-0', opened: 1, yielded: 0, idled: 0, marked: 0 },
    ])
  })

  it('counts a Worker that gave its slot to another domain, and the start that brought it back', async () => {
    const tight = { maxWorkers: 2, reservedWriterSlots: 1, maxReadWorkersPerDomain: 1 }
    const provider = await readyProvider(workspace, built, tight, 0, 'domain-0')
    for (const transactionDomain of ['domain-1', 'domain-2'])
      await provider.storage.registerCombination(registration(built, { transactionDomain }))
    expect(writersOf(provider)).toEqual([
      { domain: 'domain-0', opened: 1, yielded: 1, idled: 0, marked: 0 },
      { domain: 'domain-1', opened: 1, yielded: 0, idled: 0, marked: 0 },
      { domain: 'domain-2', opened: 1, yielded: 0, idled: 0, marked: 0 },
    ])
    expect(kindOf(await commit(provider, 'domain-0', 'back'))).toBe('committed')
    expect(writersOf(provider)).toEqual([
      { domain: 'domain-0', opened: 2, yielded: 1, idled: 0, marked: 0 },
      { domain: 'domain-1', opened: 1, yielded: 1, idled: 0, marked: 0 },
      { domain: 'domain-2', opened: 1, yielded: 0, idled: 0, marked: 0 },
    ])
  })

  it('counts a Worker that left after the idle time apart from one that gave way', async () => {
    const owned = 'session/tenant-a/one'
    const provider = await readyProvider(
      workspace,
      built,
      { exclusiveOwnerDomains: true, writerIdleMs: 200 },
      0,
      owned,
    )
    expect(kindOf(await commit(provider, owned, 'a'))).toBe('committed')
    advance(200)
    await until(() => writersOf(provider)?.[0]?.idled === 1)
    expect(writersOf(provider)).toEqual([
      { domain: owned, opened: 1, yielded: 0, idled: 1, marked: 0 },
    ])
  })
})
