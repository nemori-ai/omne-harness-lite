import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/execution-environment-program')

it('exports the provider, its name and its default ceilings, and the guest modules with their default limits', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createGuestModules',
    'createProgramProvider',
    'defaultGuestLimits',
    'defaultProgramCeilings',
    'programProviderName',
  ])
})
