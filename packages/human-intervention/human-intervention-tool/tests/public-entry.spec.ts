import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/human-intervention-tool')

it('exports the decision wait and its byte limits', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DECISION_REQUEST_MAX_BYTES',
    'DECISION_RESPONSE_MAX_BYTES',
    'hitlBackgroundWait',
    'hitlDecisionWait',
  ])
})
