import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/page-bundle-protocol')

it('the root entry gives the protocol page-bundles/v1 and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['pageBundlesProtocol'])
})
