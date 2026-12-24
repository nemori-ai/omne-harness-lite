import { expect, it } from 'vitest'

it('the public entry exports the maker of the copies and nothing beside it', async () => {
  const root = (await import('@omne-harness/workspace-copies-git')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createGitCopies'])
})
