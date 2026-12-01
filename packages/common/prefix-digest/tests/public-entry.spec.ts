import { expect, it } from 'vitest'

it('exports the prefix digest and nothing else', async () => {
  const root = (await import('@omne-harness/prefix-digest')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['digestText'])
})
