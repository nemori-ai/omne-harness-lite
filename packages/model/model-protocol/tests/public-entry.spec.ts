import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-protocol')

it('the root entry exports only the model/v1 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['modelProtocol'])
})
