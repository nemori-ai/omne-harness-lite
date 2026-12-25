import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/tool-protocol')

it('exports the protocol contract alone', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['toolProtocol'])
})
