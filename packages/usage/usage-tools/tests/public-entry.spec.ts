import { expect, it } from 'vitest'

it('exposes the tool module, its author, the read port and the command contracts', async () => {
  const root = (await import('@omne-harness/usage-tools')) as Record<string, unknown>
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
