import { expect, it } from 'vitest'

it('the root entry exports the model/v1 contract and the efforts it names', async () => {
  const root = (await import('@omne-harness/model-protocol')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['REASONING_EFFORTS', 'modelProtocol'])
})
