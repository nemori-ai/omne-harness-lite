import { expect, it } from 'vitest'

it('the public entry exports the calls, who makes them and the proof of a handoff', async () => {
  expect(Object.keys(await import('@omne-harness/model-decisions')).sort()).toEqual([
    'createDecisionCalls',
    'decisionCompletion',
    'decisionConsumer',
    'verifyDecisionHandoff',
  ])
})
