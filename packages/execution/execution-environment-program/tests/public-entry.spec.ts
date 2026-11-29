import { expect, it } from 'vitest'

it('exports the provider, its name and its default ceilings, and the guest modules with their default limits', async () => {
  const root = (await import('@omne-harness/execution-environment-program')) as Record<
    string,
    unknown
  >
  expect(Object.keys(root).sort()).toEqual([
    'createGuestModules',
    'createProgramProvider',
    'defaultGuestLimits',
    'defaultProgramCeilings',
    'programProviderName',
  ])
})
