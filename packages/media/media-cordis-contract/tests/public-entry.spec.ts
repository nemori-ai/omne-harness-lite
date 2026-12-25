import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-cordis-contract')

it('the root entry carries no value: the services are in the cordis entry', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
