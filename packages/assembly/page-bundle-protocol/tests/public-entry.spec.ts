import { expect, it } from 'vitest'

it('the root entry gives the protocol page-bundles/v1 and nothing else', async () => {
  const root = (await import('@omne-harness/page-bundle-protocol')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['pageBundlesProtocol'])
})
