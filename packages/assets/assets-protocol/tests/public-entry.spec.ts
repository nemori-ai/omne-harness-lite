import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/assets-protocol')

it('the public entry gives the protocol contract and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['assetsProtocol'])
})
