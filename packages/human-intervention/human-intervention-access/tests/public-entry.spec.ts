import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/human-intervention-access')

it('the root entry exports only the handler factory and the reply identity', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['createHitlContribution', 'hitlReplyIdentity'])
})
