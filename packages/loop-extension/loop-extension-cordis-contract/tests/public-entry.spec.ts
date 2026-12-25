import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/loop-extension-cordis-contract')

it('the root entry exports nothing at run time: the service definitions are on the cordis entry', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
