import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-protocol')

it('the root entry exports the model/v1 contract and the efforts it names', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['REASONING_EFFORTS', 'modelProtocol'])
})
