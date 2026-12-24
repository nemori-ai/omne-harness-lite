import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-cordis-contract')

it('draft public entries export nothing until the accepted contract replaces them', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
