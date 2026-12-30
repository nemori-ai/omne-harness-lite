import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-copies-git')

it('the public entry exports the two makers and nothing beside it', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createGitCheckpoints', 'createGitCopies'])
})
