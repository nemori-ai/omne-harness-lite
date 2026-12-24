import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/human-intervention-protocol')

it('the root entry exports only the human-intervention/v3 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['humanInterventionProtocol'])
})
