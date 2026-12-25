import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/page-bundle-access')

it('the root entry gives the contribution of page-bundles/v1', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createPageBundleContribution'])
})
