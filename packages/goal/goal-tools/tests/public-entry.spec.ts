import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-tools')

it('the public entry exports the tool module, its port, the propose executor and the protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EXAMINING_CONDITIONS',
    'GOAL_GATES',
    'PROPOSE_CLOSED_RESULT',
    'PROPOSE_CONDITIONS',
    'answerGoal',
    'attachGoal',
    'bindGoal',
    'cardOf',
    'createGoalAuthor',
    'goalAdoption',
    'goalCommandNames',
    'goalContract',
    'goalExecutor',
    'goalOf',
    'goalParameterCodec',
    'goalSummaries',
    'goalToolModule',
    'proposeExecutor',
    'replyOf',
    'shown',
  ])
})
