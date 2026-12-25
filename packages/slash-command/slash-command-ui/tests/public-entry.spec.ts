import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/slash-command-ui')

it('the public entry opens a helper on a session; the shapes of a composer are types only', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['openHelper'])
})
