import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/access-cordis-contract')

it('exports the change observation, the feed it reads and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['createChangeFeed', 'createChangeObservation'])
})
