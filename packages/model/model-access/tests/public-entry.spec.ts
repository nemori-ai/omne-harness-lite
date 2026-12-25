import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-access')

it('the root entry exports the contribution factory and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createModelAccessContribution'])
})
