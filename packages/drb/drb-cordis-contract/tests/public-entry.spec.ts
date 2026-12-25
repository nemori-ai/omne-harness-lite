import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/drb-cordis-contract')

it('the root entry exports nothing: the services are on the cordis entry', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
