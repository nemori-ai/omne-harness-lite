import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/prefix-digest')

it('exports the prefix digest and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['digestText'])
})
