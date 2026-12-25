import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-git')

it('the public entry exports the Git type and the one function that reads a working copy', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['GitType', 'readWorkingCopy'])
})
