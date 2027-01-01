import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/human-intervention-tool')

it('exports the decision wait and its byte limits', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DECISION_REQUEST_MAX_BYTES',
    'DECISION_RESPONSE_MAX_BYTES',
    'decisionWaitOf',
    'hitlBackgroundWait',
    'hitlDecisionWait',
  ])
})

it('knows a wait registered under the revision before, by what was published then', () => {
  const { decisionWaitOf, hitlBackgroundWait, hitlDecisionWait } = rootEntry
  const published = [
    ['e2f694783f6cd20f5c6811b15ffe77d83cb821ae5167998e728d5bda2e98ade5', 'decision'],
    ['f58ef0b1fb2fd1c8886c849b2339ab4412da62e651b339878e767eb1c8a02e61', 'background'],
  ] as const
  for (const [digest, kind] of published)
    expect(decisionWaitOf({ digest: `sha256:${digest}` })).toBe(kind)
  expect(decisionWaitOf(hitlDecisionWait.adoption)).toBe('decision')
  expect(decisionWaitOf(hitlBackgroundWait.adoption)).toBe('background')
  expect(decisionWaitOf({ digest: 'sha256:0' })).toBeUndefined()
})
