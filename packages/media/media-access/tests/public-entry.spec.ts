import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-access')

it('the root entry exports the contribution factory only', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createMediaContribution'])
})
