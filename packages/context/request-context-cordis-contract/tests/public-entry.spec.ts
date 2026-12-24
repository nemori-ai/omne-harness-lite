import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/request-context-cordis-contract')

it('root exposes no runtime values', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
