import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-ui')

it('根入口只给出模型与两个视图', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ConversationPage',
    'SessionListPanel',
    'SessionWorkspaces',
  ])
})
