import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/usage-tools')

it('exposes the tool module, its author, the read port and the command contracts', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'attachUsage',
      'createUsageAuthor',
      'usageAdoption',
      'usageCommandNames',
      'usageContract',
      'usageOf',
      'usageParameterCodec',
      'usageToolModule',
    ].sort(),
  )
})
