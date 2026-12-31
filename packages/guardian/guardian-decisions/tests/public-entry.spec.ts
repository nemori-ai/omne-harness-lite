import { expect, it } from 'vitest'

it('the public entry exports the adapter, its consumer name and the proof of a handoff', async () => {
  const root = (await import('@omne-harness/guardian-decisions')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'GUARDIAN_DECISIONS_CONSUMER',
    'createReviewDecisions',
    'verifyReviewHandoff',
  ])
})
