import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-mention-source')

it('exports the source and its name', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['WORKSPACE_MENTION_SOURCE', 'workspaceMentionSource'])
})
