import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-cordis-contract')

it('the root entry exports no value: the contract types are erased and Cordis values live in ./cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
