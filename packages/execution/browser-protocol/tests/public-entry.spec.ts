import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/browser-protocol')

it('the root entry gives the protocol and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['browserProtocol'])
})
