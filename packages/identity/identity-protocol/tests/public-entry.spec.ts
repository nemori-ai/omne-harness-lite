import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/identity-protocol')

it('the root entry exports the identity/v1 contract and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['identityProtocol'])
})
