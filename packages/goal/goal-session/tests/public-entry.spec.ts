import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-session')

it('the public entry exports the sources, the reminder texts and the adapter', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CITED_PAGE_LIMIT',
    'CLOSE_LOOKS',
    'CLOSE_WAIT_MS',
    'EXAMINER_REUSE_MS',
    'GOAL_SOURCES',
    'HISTORY_PAGE_LIMIT',
    'OPENED',
    'answeredCalls',
    'continueText',
    'createGoalCalls',
    'createGoalHistory',
    'createGoalSessions',
    'createSessionExamining',
    'decodePosition',
    'encodePosition',
    'examinerStanding',
    'goalInputSources',
    'lastSaid',
    'madeCalls',
    'plainOf',
    'resumeText',
    'startText',
  ])
})
