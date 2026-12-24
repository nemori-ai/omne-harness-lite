import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-filesystem')

it('the public entry exports the directory type, its basis and the source files', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['DirectoryType', 'UNPINNED', 'localSourceFiles'])
})
