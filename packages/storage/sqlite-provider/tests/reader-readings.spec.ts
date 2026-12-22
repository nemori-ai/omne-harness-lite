// The readings tell how often a read Worker of each domain was started and how often one stayed across a migration.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  DOMAIN,
  TENANT_A,
  makeWorkspace,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace, {}, { journal: 'ok', declaredVersion: 'v1' })
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

const readersOf = (provider: Provider) => provider.control.readings().readers

const migrate = (provider: Provider) =>
  provider.storage.registerCombination({
    scope: TENANT_A,
    transactionDomain: DOMAIN,
    combinationVersion: 'v2',
    manifestDigest: built.digest(['auditor', 'journal', 'ledger']),
    participants: ['auditor', 'journal', 'ledger'],
  })

describe('the read Workers a provider started', () => {
  it('has no row for a domain nothing has read', async () => {
    const provider = await readyProvider(workspace, built, { maxReadWorkersPerDomain: 1 }, 0)
    expect(readersOf(provider)).toEqual([])
  })

  it('counts a read Worker once when it starts, and nothing while it serves', async () => {
    const provider = await readyProvider(workspace, built, { maxReadWorkersPerDomain: 1 }, 0)
    for (let index = 0; index < 3; index += 1)
      expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    expect(readersOf(provider)).toEqual([{ domain: DOMAIN, opened: 1, stayed: 0 }])
  })

  it('counts a read Worker that stays across a migration, and no new start for the read after it', async () => {
    const provider = await readyProvider(workspace, built, { maxReadWorkersPerDomain: 1 }, 0)
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    expect((await migrate(provider)).kind).toBe('registered')
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    expect(readersOf(provider)).toEqual([{ domain: DOMAIN, opened: 1, stayed: 1 }])
  })
})
