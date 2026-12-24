import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/browser-decisions')

it('the public entry exports the adapter, its consumer name, its source, the ranking and the proof of a handoff', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'BROWSER_DECISIONS_CONSUMER',
    'BROWSER_DECISIONS_SOURCE',
    'createBrowserDecisions',
    'rankedRefs',
    'rerankAsk',
    'rerankCompletion',
    'verifyRerankHandoff',
  ])
})
