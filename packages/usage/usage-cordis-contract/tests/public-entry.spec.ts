import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/usage-cordis-contract')

it('has types only at its root: the sources there now', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
