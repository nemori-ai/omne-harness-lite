import type { Context } from '@deepseek-ai/cordis'
import {
  createSettingsRegistry,
  type SecretBindingKey,
  type SecretCustodyManagement,
} from '@omne-harness/settings'
import { describe, expect, it } from 'vitest'
import { holdingKey } from '../../../src/assets/official-holdings.ts'
import { heldKey } from '../../../src/rows/settings/bound-keys.ts'
import { tenantSecretPorts } from '../../../src/rows/settings/index.ts'
import { tenantSecretItems } from '../../../src/rows/settings/tenant-secrets.ts'
import { tenantAssetSettingsKey } from '../../../src/rows/governance/tenant-settings-service.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const ENDPOINT = { category: 'mcp', name: 'docs' }
const SEARCH = { category: 'web-search', name: 'Mine' }
const CUSTODY = { custody: 'plain' } as unknown as SecretCustodyManagement
const HOLDING = { providerId: 'mcp.endpoint-gates', definitionId: 'mcp.docs' }
const KEY = holdingKey({ layer: 'tenant', tenant: TENANT }, HOLDING, 'credential')

function settingsWorld(holdingRef?: string) {
  const asked: string[] = []
  const described: SecretBindingKey[] = []
  const settings = {
    items: async (query: object) => {
      asked.push(`items ${JSON.stringify(Object.keys(query).filter(key => key !== 'tenant'))}`)
      return []
    },
    declared: async () => {
      asked.push('declared')
      return []
    },
    declaredHolding: async () => {
      asked.push('declaredHolding')
      if (holdingRef === undefined) return undefined
      return { ref: { asset: ENDPOINT, holding: HOLDING }, definition: {}, holdingRef }
    },
  }
  const ctx = {
    settingsSecretCustody: {
      ...CUSTODY,
      describe: (key: SecretBindingKey) => (described.push(key), { kind: 'unbound' }),
    },
    get: (key: string) => (key === tenantAssetSettingsKey ? settings : undefined),
  } as unknown as Context
  return { ports: tenantSecretPorts(ctx), asked, described }
}

describe('the secrets of one asset read that asset alone', () => {
  it('an asset the release does not know is declared by its own holding, not by the whole tenant', async () => {
    const asked: string[] = []
    const items = tenantSecretItems({
      release: {
        snapshot: () => createSettingsRegistry({ capacity: 1 }).snapshot(),
        holdings: () => [],
      },
      custody: CUSTODY,
      custodyOf: async (_tenant, asset) => {
        asked.push(`custody ${JSON.stringify(asset)}`)
        return CUSTODY
      },
      declared: async () => {
        asked.push('declared')
        return []
      },
      declaredAsset: async (_tenant, asset) => {
        asked.push(`declaredAsset ${JSON.stringify(asset)}`)
        return undefined
      },
    })
    expect(await items(TENANT, ENDPOINT)).not.toBe('unavailable')
    expect(asked).toEqual([
      `custody ${JSON.stringify(ENDPOINT)}`,
      `declaredAsset ${JSON.stringify(ENDPOINT)}`,
    ])
  })

  it('a secret bound to its holding alone reads that holding and none of its settings', async () => {
    const w = settingsWorld()
    expect(await w.ports.custodyOf!(TENANT, ENDPOINT)).toBeDefined()
    expect(w.asked).toEqual(['declaredHolding'])
  })

  it('is kept under the holding, so the same name held again has another key; what the release installs keeps the plain one', async () => {
    const keyUnder = async (holdingRef: string) => {
      const w = settingsWorld(holdingRef)
      const custody = await w.ports.custodyOf!(TENANT, ENDPOINT)
      custody?.describe(KEY)
      return w.described.at(-1)
    }
    const first = await keyUnder('held-1')
    expect(first).toEqual(heldKey(KEY, 'held-1'))
    expect(await keyUnder('held-2')).not.toEqual(first)
    expect(await keyUnder('harness.preinstalled.mcp.docs')).toEqual(KEY)
  })

  it('a secret of one search configuration reads that configuration, not every one the tenant holds', async () => {
    const w = settingsWorld()
    expect(await w.ports.custodyOf!(TENANT, SEARCH)).toBeDefined()
    expect(w.asked).toEqual(['items ["asset"]', 'declaredHolding'])
  })

  it('an asset the tenant does not hold is declared as nothing, not as unknown', async () => {
    const w = settingsWorld()
    expect(await w.ports.declaredAsset(TENANT, ENDPOINT)).toBeUndefined()
    expect(w.asked).toEqual(['declaredHolding'])
  })

  it('a list of every secret still reads what the tenant holds', async () => {
    const w = settingsWorld()
    await w.ports.custodyOf!(TENANT, undefined)
    expect(w.asked).toEqual(['declared', 'items ["category"]'])
  })
})
