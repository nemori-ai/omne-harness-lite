import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-protocol')

it('the public entry exports the protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['workspaceProtocol'])
})
