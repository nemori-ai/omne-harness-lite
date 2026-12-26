import { expect, it } from 'vitest'

it('exports the source and its name', async () => {
  const root = (await import('@omne-harness/workspace-mention-source')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['WORKSPACE_MENTION_SOURCE', 'workspaceMentionSource'])
})
