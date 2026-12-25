import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/browser-access')

it('the root entry gives the contribution and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['createBrowserContribution'])
})
