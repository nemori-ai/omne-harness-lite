import { expect, it } from 'vitest'

it('the root entry gives the contribution of page-bundles/v1', async () => {
  const root = (await import('@omne-harness/page-bundle-access')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createPageBundleContribution'])
})
