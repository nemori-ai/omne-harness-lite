import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-filesystem')

it('the public entry exports the directory type, its basis, the source files and what a copy is given beside its checkpoint', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DirectoryType',
    'UNPINNED',
    'localCopyDirectories',
    'localSourceFiles',
  ])
})
