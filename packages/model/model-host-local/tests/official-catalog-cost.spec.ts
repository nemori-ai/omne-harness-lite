import { decodeProviderName } from '@omne-harness/model-contract'
import { expect, it, vi } from 'vitest'
import { officialCatalog, officialSupplierProviders } from '../src/official-catalog.ts'
import { officialProfiles } from '../src/official-profiles.ts'

vi.mock(import('../src/official-profiles.ts'), async original => {
  const own = await original()
  return { ...own, officialProfiles: vi.fn(own.officialProfiles) }
})

// Every model request reads the catalog of each provider: what the read costs may not grow with either.
it('forms the official profiles once, however many providers are read and however often', () => {
  const providers = officialSupplierProviders()
  expect(providers.length).toBeGreaterThan(2)
  for (let round = 0; round < 3; round += 1)
    for (const provider of providers)
      expect(officialCatalog(provider, () => true).length).toBeGreaterThan(0)
  expect(vi.mocked(officialProfiles)).toHaveBeenCalledTimes(1)
  const [first] = providers
  const none = officialCatalog(first!, () => false)
  expect(none.every(({ enabled }) => !enabled)).toBe(true)
  const stranger = decodeProviderName('nobody')
  if (!('ok' in stranger)) throw new Error('nobody is a provider name')
  expect(officialCatalog(stranger.ok, () => true)).toEqual([])
})
