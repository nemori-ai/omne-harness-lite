import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/request-context-cordis')

it('the root entry exports nothing', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
